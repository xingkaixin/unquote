import { parseJsonlRecordLine } from "@unquote/core";
import {
  hasJsonlLineUnicodeEscape,
  readJsonlFileLines,
  readJsonlLinesByNumber,
} from "./local-file-reader";
import { parseTreePath } from "./path-codec";
import { measurePerfAsync } from "./perf";
import { buildSearchPattern, createSearchResultCollector } from "./record-search";
import type { SearchOptions, SearchResultSet } from "./record-search";
import { hasSameSearch, materializeSearchWindow, requestSearchWindow } from "./search-window";
import type { SearchCache } from "./search-window";

// oxlint-disable-next-line no-control-regex -- Control characters, quotes, backslashes, and surrogates may change form under JSON escaping.
const jsonEscapedOrControlPattern = /[\x00-\x1f"\\\ud800-\udfff]/;

const containerBracketPattern = /[[\]{}]/;

const digitsOnlyPattern = /^\d+$/;

const jqSplitPattern = /[$.[\]"\\/{}]+/;

const escapeRegexLiteral = (literal: string) => literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const isBlankLine = (line: string) => {
  if (line.length === 0) {
    return true;
  }
  const first = line.charCodeAt(0);
  return (first <= 32 || first >= 0x80) && line.trim().length === 0;
};

const createLiteralMatcher = (
  literal: string,
  caseSensitive: boolean,
): ((line: string) => boolean) => {
  if (caseSensitive || literal.toLowerCase() === literal.toUpperCase()) {
    return (line) => line.includes(literal);
  }
  const regex = new RegExp(escapeRegexLiteral(literal), "i");
  return (line) => regex.test(line);
};

// Shortest valid JSON container of length N is `[0,0,...,0]` (length 2*N + 1).
const minContainerLineLength = (digits: string) => {
  if (digits === "0") {
    return 0;
  }
  const minCount = Number(digits.startsWith("0") ? `1${digits}` : digits);
  if (!Number.isSafeInteger(minCount) || minCount <= 0) {
    return 0;
  }
  return 2 * minCount + 1;
};

const isSafeRegexLiteralChar = (char: string) => {
  const code = char.charCodeAt(0);
  if (code < 0x20 || (code >= 0xd800 && code <= 0xdfff)) {
    return false;
  }
  return (
    char !== '"' &&
    char !== "\\" &&
    char !== "/" &&
    char !== "[" &&
    char !== "]" &&
    char !== "{" &&
    char !== "}"
  );
};

const safeEscapedPunctuation = new Set([
  ".",
  "-",
  "_",
  ":",
  ";",
  ",",
  "!",
  "?",
  "+",
  "*",
  "^",
  "$",
  "(",
  ")",
  "|",
  "@",
  "#",
  "%",
  "&",
  "=",
  "~",
  "`",
  "'",
  " ",
  "<",
  ">",
]);

const braceQuantifierPattern = /^\{(\d+)(?:,(\d*))?\}/;

const readQuantifier = (
  source: string,
  index: number,
): { optional: boolean; bounded: boolean; nextIndex: number } | null => {
  const char = source[index];
  if (char === "?" || char === "*") {
    const next = source[index + 1] === "?" ? index + 2 : index + 1;
    return { optional: true, bounded: false, nextIndex: next };
  }
  if (char === "+") {
    const next = source[index + 1] === "?" ? index + 2 : index + 1;
    return { optional: false, bounded: false, nextIndex: next };
  }
  if (char === "{") {
    const match = braceQuantifierPattern.exec(source.slice(index));
    if (match) {
      const minRepeat = Number(match[1]);
      let next = index + match[0].length;
      if (source[next] === "?") {
        next += 1;
      }
      return { optional: minRepeat === 0, bounded: true, nextIndex: next };
    }
  }
  return null;
};

// Conservatively extracts required literal runs for each top-level regex alternation branch.
// Caller has already validated the regex via buildSearchPattern.
const extractRegexBranchAnchors = (source: string): string[][] | null => {
  const parseGroup = (
    startIndex: number,
    isTopLevel: boolean,
  ): { branches: string[][]; nextIndex: number } => {
    const branches: string[][] = [];
    let currentRuns: string[] = [];
    let activeRun = "";
    let index = startIndex;

    const flushRun = () => {
      if (activeRun.length > 0) {
        currentRuns.push(activeRun);
        activeRun = "";
      }
    };

    while (index < source.length) {
      const char = source[index]!;

      if (char === ")" && !isTopLevel) {
        flushRun();
        branches.push(currentRuns);
        return { branches, nextIndex: index + 1 };
      }

      if (char === "|") {
        flushRun();
        branches.push(currentRuns);
        currentRuns = [];
        index += 1;
        continue;
      }

      if (char === "[") {
        flushRun();
        index += 1;
        if (source[index] === "^") index += 1;
        if (source[index] === "]") index += 1;
        while (index < source.length) {
          if (source[index] === "\\") {
            index += 2;
            continue;
          }
          if (source[index] === "]") {
            index += 1;
            break;
          }
          index += 1;
        }
        const quant = readQuantifier(source, index);
        if (quant) index = quant.nextIndex;
        continue;
      }

      if (char === "(") {
        flushRun();
        let groupStart = index + 1;
        let collectGroup = true;
        if (source[groupStart] === "?") {
          const marker = source[groupStart + 1];
          if (marker === ":") {
            groupStart += 2;
          } else if (
            marker === "<" &&
            source[groupStart + 2] !== "=" &&
            source[groupStart + 2] !== "!"
          ) {
            groupStart = source.indexOf(">", groupStart + 2) + 1;
          } else {
            // Lookarounds and inline modifiers are skipped conservatively.
            collectGroup = false;
            groupStart += 2;
          }
        }
        const sub = parseGroup(groupStart, false);
        index = sub.nextIndex;
        const quant = readQuantifier(source, index);
        if (quant) {
          index = quant.nextIndex;
        }
        if (collectGroup && (!quant || !quant.optional) && sub.branches.length === 1) {
          for (const run of sub.branches[0]!) {
            currentRuns.push(run);
          }
        }
        continue;
      }

      if (char === "." || char === "^" || char === "$") {
        flushRun();
        index += 1;
        const quant = readQuantifier(source, index);
        if (quant) index = quant.nextIndex;
        continue;
      }

      let literalChar: string | null = null;
      if (char === "\\") {
        const escaped = source[index + 1]!;
        index += 2;
        if (safeEscapedPunctuation.has(escaped)) {
          literalChar = escaped;
        } else {
          flushRun();
          const quant = readQuantifier(source, index);
          if (quant) index = quant.nextIndex;
          continue;
        }
      } else {
        index += 1;
        if (isSafeRegexLiteralChar(char)) {
          literalChar = char;
        } else {
          flushRun();
          const quant = readQuantifier(source, index);
          if (quant) index = quant.nextIndex;
          continue;
        }
      }

      const quant = readQuantifier(source, index);
      if (quant) {
        index = quant.nextIndex;
        if (quant.optional) {
          flushRun();
        } else {
          activeRun += literalChar;
          flushRun();
        }
      } else {
        activeRun += literalChar;
      }
    }

    flushRun();
    branches.push(currentRuns);
    return { branches, nextIndex: index };
  };

  const parsed = parseGroup(0, true);
  for (const branch of parsed.branches) {
    if (branch.length === 0) {
      return null;
    }
  }
  return parsed.branches;
};

const sortTokensBySelectivity = (tokens: Iterable<string>) =>
  [...new Set(tokens)].filter(Boolean).sort((left, right) => right.length - left.length);

const buildAllMatchers = (
  tokens: readonly string[],
  caseSensitive: boolean,
): ((line: string) => boolean) | null => {
  if (tokens.length === 0) {
    return null;
  }
  const matchers = tokens.map((token) => createLiteralMatcher(token, caseSensitive));
  if (matchers.length === 1) {
    return matchers[0]!;
  }
  return (line) => {
    for (let index = 0; index < matchers.length; index += 1) {
      if (!matchers[index]!(line)) {
        return false;
      }
    }
    return true;
  };
};

const buildRawLineProbe = (
  query: string,
  options: SearchOptions,
  file: File,
): ((line: string, lineNumber: number) => boolean) | null => {
  const lineMayHaveUnicodeEscape = (line: string, lineNumber: number) => {
    const tracked = hasJsonlLineUnicodeEscape(file, lineNumber);
    return tracked === null ? line.includes("\\u") : tracked;
  };

  if (options.syntax === "path") {
    const segments = parseTreePath(query);
    if (!segments || segments.length === 0) {
      return null;
    }
    const tokens: string[] = [];
    let needsArrayBracket = false;
    let minRequiredLen = 0;
    for (const segment of segments) {
      if (segment.kind === "index") {
        needsArrayBracket = true;
        const idx = Number(segment.value);
        if (Number.isSafeInteger(idx) && idx >= 0) {
          minRequiredLen = Math.max(minRequiredLen, 2 * idx + 3);
        }
        continue;
      }
      if (!segment.value || jsonEscapedOrControlPattern.test(segment.value)) {
        continue;
      }
      if (segment.value.includes("/")) {
        tokens.push("/");
        for (const part of segment.value.split("/")) {
          if (part) tokens.push(part);
        }
      } else {
        tokens.push(segment.value);
      }
    }
    if (needsArrayBracket) {
      tokens.push("[");
    }
    const ordered = sortTokensBySelectivity(tokens);
    const matchesAll = buildAllMatchers(ordered, true);
    if (!matchesAll && minRequiredLen === 0) {
      return null;
    }
    return (line, lineNumber) =>
      (line.length >= minRequiredLen && (!matchesAll || matchesAll(line))) ||
      lineMayHaveUnicodeEscape(line, lineNumber);
  }

  if (options.syntax === "regex") {
    const branches = extractRegexBranchAnchors(query);
    if (!branches) {
      return null;
    }
    const branchPredicates: Array<(line: string) => boolean> = [];
    for (const branch of branches) {
      const nonDigitRuns = sortTokensBySelectivity(
        branch.filter((run) => !digitsOnlyPattern.test(run)),
      );
      if (nonDigitRuns.length > 0) {
        const matchesAll = buildAllMatchers(nonDigitRuns, options.caseSensitive);
        if (!matchesAll) return null;
        branchPredicates.push(matchesAll);
      } else {
        const digitRuns = sortTokensBySelectivity(branch);
        const primary = digitRuns[0]!;
        const minLen = minContainerLineLength(primary);
        if (minLen <= 2) {
          return null;
        }
        const matchesAll = buildAllMatchers(digitRuns, true)!;
        branchPredicates.push((line) => line.length >= minLen || matchesAll(line));
      }
    }
    if (branchPredicates.length === 1) {
      const pred = branchPredicates[0]!;
      return (line, lineNumber) => pred(line) || lineMayHaveUnicodeEscape(line, lineNumber);
    }
    return (line, lineNumber) => {
      for (let index = 0; index < branchPredicates.length; index += 1) {
        if (branchPredicates[index]!(line)) {
          return true;
        }
      }
      return lineMayHaveUnicodeEscape(line, lineNumber);
    };
  }

  if (options.syntax === "jq") {
    // oxlint-disable-next-line no-control-regex -- Control characters and surrogates may expand unpredictably in formatted jq paths.
    if (/[\x00-\x1f\ud800-\udfff]/.test(query)) {
      return null;
    }
    const tokens = sortTokensBySelectivity(
      query
        .split(jqSplitPattern)
        .filter((token) => token.length > 0 && !digitsOnlyPattern.test(token)),
    );
    const matchesAll = buildAllMatchers(tokens, options.caseSensitive);
    if (!matchesAll) {
      return null;
    }
    return (line, lineNumber) => matchesAll(line) || lineMayHaveUnicodeEscape(line, lineNumber);
  }

  if (jsonEscapedOrControlPattern.test(query) || containerBracketPattern.test(query)) {
    return null;
  }

  if (query.includes("/")) {
    const parts = sortTokensBySelectivity(query.split("/"));
    const matchesParts = buildAllMatchers(parts, options.caseSensitive);
    return (line, lineNumber) =>
      (line.includes("/") && (!matchesParts || matchesParts(line))) ||
      lineMayHaveUnicodeEscape(line, lineNumber);
  }

  if (digitsOnlyPattern.test(query)) {
    const minLen = minContainerLineLength(query);
    if (minLen <= 2) {
      return null;
    }
    return (line, lineNumber) =>
      line.length >= minLen || line.includes(query) || lineMayHaveUnicodeEscape(line, lineNumber);
  }

  const matchesLiteral = createLiteralMatcher(query, options.caseSensitive);
  return (line, lineNumber) => matchesLiteral(line) || lineMayHaveUnicodeEscape(line, lineNumber);
};

const searchJsonlFile = async (
  file: File,
  query: string,
  options: SearchOptions,
  signal: AbortSignal,
  windowIndexes?: ArrayLike<number>,
): Promise<SearchResultSet | null> =>
  measurePerfAsync("search:file", async () => {
    const pattern = buildSearchPattern(query, options);
    if (!pattern) {
      return null;
    }
    const rawLineMayMatch = buildRawLineProbe(query, options, file);
    const collector = createSearchResultCollector(pattern, options, windowIndexes, query);

    await readJsonlFileLines(
      file,
      (line, lineNumber) => {
        if (signal.aborted) {
          return false;
        }

        if (!isBlankLine(line) && (!rawLineMayMatch || rawLineMayMatch(line, lineNumber))) {
          collector.addRawJsonLine(line, lineNumber);
        }
      },
      signal,
    );

    return signal.aborted ? null : collector.finish();
  });

const readJsonlRecordsByLine = async (
  file: File,
  lineNumbers: ReadonlySet<number>,
  signal?: AbortSignal,
) => {
  const lines = await readJsonlLinesByNumber(file, lineNumbers, signal);
  return new Map(
    [...lines].map(([lineNumber, line]) => [lineNumber, parseJsonlRecordLine(line, lineNumber)]),
  );
};

const readSearchWindow = async (
  file: File,
  cache: SearchCache,
  signal: AbortSignal,
  windowIndexes: ArrayLike<number>,
): Promise<SearchResultSet | null> => {
  if (signal.aborted) {
    return null;
  }
  const requests = requestSearchWindow(cache.result, windowIndexes);
  try {
    const records = await readJsonlRecordsByLine(file, new Set(requests.keys()), signal);
    return signal.aborted
      ? null
      : materializeSearchWindow(cache, requests, (line) => records.get(line));
  } catch (error) {
    if (signal.aborted) {
      return null;
    }
    throw error;
  }
};

export const createLocalFileSearch = (file: File) => {
  let cache: SearchCache | null = null;

  return async (
    query: string,
    options: SearchOptions,
    signal: AbortSignal,
    windowIndexes?: ArrayLike<number>,
  ): Promise<SearchResultSet | null> => {
    const cachedSearch = cache;
    if (cachedSearch && hasSameSearch(cachedSearch, query, options)) {
      return windowIndexes
        ? measurePerfAsync("search:file", () =>
            readSearchWindow(file, cachedSearch, signal, windowIndexes),
          )
        : cachedSearch.result;
    }

    const result = await searchJsonlFile(file, query, options, signal, windowIndexes);
    if (result && !signal.aborted) {
      cache = { query, options: { ...options }, result };
    }
    return result;
  };
};
