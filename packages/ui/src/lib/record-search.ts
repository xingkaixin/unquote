import type { JsonlRecord, JsonNode } from "@unquote/core";
import {
  DEFAULT_MAX_DEPTH,
  hasJsonNodeChildren,
  isParsed,
  isStringifiedNode,
  mightBeStringifiedJson,
  parseJsonlRecordLine,
} from "@unquote/core";
import {
  formatJsonValueLabel,
  getSearchableJsonValueLabelLength,
  maxStringValueLabelLength,
} from "./json-walk";
import { MatchLineIndexBuilder } from "./match-line-index";
import type { MatchLineNumbers } from "./match-line-index";
import { appendJsonPathSegment, formatJsonPath, parseTreePath } from "./path-codec";
import type { TreePathSegment } from "./path-codec";
import { measurePerfFn } from "./perf";

export type { MatchLineIndex, MatchLineNumbers } from "./match-line-index";

export interface TextRange {
  start: number;
  end: number;
}

export interface SearchMatch {
  recordId: string;
  pathText: string;
  keyRanges: TextRange[];
  valueRanges: TextRange[];
  pathRanges: TextRange[];
  stringifiedPathChain: string[];
}

export type SearchSyntax = "text" | "regex" | "jq";

export interface SearchOptions {
  syntax: SearchSyntax | "path";
  caseSensitive: boolean;
}

export interface SearchResultWindow {
  matchIndexes: Float64Array;
  matches: SearchMatch[];
}

export interface SearchResultSet {
  total: number;
  matchLineNumbers: MatchLineNumbers;
  window: SearchResultWindow;
}

export const searchResultWindowSize = 128;

export interface SearchResultCollector {
  addRecord: (record: JsonlRecord) => void;
  addRawJsonLine: (line: string, lineNumber: number) => void;
  finish: () => SearchResultSet;
}

const isSafeIdentifier = (key: string) => {
  const length = key.length;
  if (length === 0) {
    return false;
  }
  const first = key.charCodeAt(0);
  if (!(
    (first >= 65 && first <= 90) ||
    (first >= 97 && first <= 122) ||
    first === 95 ||
    first === 36
  )) {
    return false;
  }
  for (let index = 1; index < length; index += 1) {
    const code = key.charCodeAt(index);
    if (!(
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 95 ||
      code === 36
    )) {
      return false;
    }
  }
  return true;
};

const appendKeyPath = (path: string, key: string) =>
  isSafeIdentifier(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;

/**
 * A materialized hit still scans only the visible label for ranges. Match
 * existence was established separately against the complete value.
 */
const scanRanges = (text: string, pattern: RegExp, visibleLength = text.length): TextRange[] => {
  const ranges: TextRange[] = [];
  const rangePattern = new RegExp(
    pattern.source,
    pattern.global ? pattern.flags : `${pattern.flags}g`,
  );
  let match: RegExpExecArray | null;
  while ((match = rangePattern.exec(text)) !== null) {
    const end = match.index + match[0].length;
    if (end > visibleLength) {
      return ranges;
    }
    ranges.push({ start: match.index, end });
    if (match[0].length === 0) {
      rangePattern.lastIndex++;
    }
  }
  return ranges;
};

export const normalizeSearchWindowIndexes = (indexes?: ArrayLike<number>) => {
  if (!indexes) {
    return null;
  }

  const normalized = new Set<number>();
  for (let index = 0; index < indexes.length; index += 1) {
    const value = indexes[index];
    if (Number.isSafeInteger(value) && value !== undefined && value >= 0) {
      normalized.add(value);
      if (normalized.size === searchResultWindowSize) {
        break;
      }
    }
  }

  return new Set([...normalized].sort((left, right) => left - right));
};

const containerLabelOnlyPattern = /^[\d[\]{}]+$/;

const numberQueryCharsPattern = /^[0-9.\-+eE]+$/;

const isAsciiOnly = (value: string) => {
  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) > 0x7f) {
      return false;
    }
  }
  return true;
};

const unsafeRawProbePattern = /[^\x20-\x7e]|["\\/]/;

// oxlint-disable-next-line no-control-regex -- Matches JSON-escapable control characters, quotes, backslashes, and surrogates.
const jsonEscapablePattern = /[\x00-\x1f"\\\ud800-\udfff]/;

// oxlint-disable-next-line no-control-regex -- Matches control characters and surrogates whose JSON.stringify form introduces letters or hex digits.
const controlOrSurrogatePattern = /[\x00-\x1f\ud800-\udfff]/;

const hasJsonEscapableChar = (value: string) => jsonEscapablePattern.test(value);

// JSON.stringify only inserts `"`, `\`, or `\b`/`\f`/`\n`/`\r`/`\t`/`\uXXXX` (lowercase hex).
// A query without `"` or `\` cannot cross `\` so JSON.stringify can only introduce a new match
// when the query starts with one of those escape-suffix characters.
const buildStringEscapeChecker = (
  query: string,
  caseSensitive: boolean,
): ((value: string) => boolean) | null => {
  const queryLength = query.length;
  if (queryLength === 0) {
    return null;
  }
  const first = caseSensitive ? query[0]! : query[0]!.toLowerCase();
  if (first === "n") {
    return (value) => value.length >= queryLength && value.includes("\n");
  }
  if (first === "r") {
    return (value) => value.length >= queryLength && value.includes("\r");
  }
  if (first === "t") {
    return (value) => value.length >= queryLength && value.includes("\t");
  }
  if (
    first === "b" ||
    first === "f" ||
    first === "u" ||
    (first >= "0" && first <= "9") ||
    (first >= "a" && first <= "f")
  ) {
    return (value) => controlOrSurrogatePattern.test(value);
  }
  return null;
};

type RawJsonValue =
  | string
  | number
  | boolean
  | null
  | RawJsonValue[]
  | { [key: string]: RawJsonValue };

const parseRawJsonValue = (input: string): RawJsonValue =>
  // SAFETY: JSON.parse returns only primitives, arrays, and plain objects matching RawJsonValue.
  JSON.parse(input) as RawJsonValue;

const fastTrim = (value: string) => {
  const length = value.length;
  if (length === 0) {
    return "";
  }
  const first = value.charCodeAt(0);
  const last = value.charCodeAt(length - 1);
  if (first > 32 && first < 127 && last > 32 && last < 127) {
    return value;
  }
  return value.trim();
};

const unwrapRawStringified = (
  value: string,
  depth: number,
): { value: RawJsonValue; expanded: boolean } => {
  if (depth > DEFAULT_MAX_DEPTH) {
    return { value, expanded: false };
  }
  let current = value;
  let hasParsedLayer = false;
  while (true) {
    const trimmed = fastTrim(current);
    if (!trimmed || !mightBeStringifiedJson(trimmed)) {
      return { value: current, expanded: hasParsedLayer };
    }
    try {
      const parsed = parseRawJsonValue(trimmed);
      hasParsedLayer = true;
      if (typeof parsed !== "string" || parsed === current) {
        return { value: parsed, expanded: true };
      }
      current = parsed;
    } catch {
      return { value: current, expanded: hasParsedLayer };
    }
  }
};

const matchExactPath = (root: JsonNode, segments: readonly TreePathSegment[]) => {
  let node: JsonNode = root;
  let path = "$";
  const chain: string[] = [];
  if (isStringifiedNode(node)) chain.push(path);

  for (const segment of segments) {
    if (!hasJsonNodeChildren(node)) return null;
    if (segment.kind === "index") {
      const next = node.kind === "array" ? node.children[Number(segment.value)] : undefined;
      if (!next) return null;
      node = next;
    } else {
      if (node.kind !== "object" || !Object.hasOwn(node.children, segment.value)) return null;
      node = node.children[segment.value]!;
    }
    path = appendJsonPathSegment(path, segment);
    if (isStringifiedNode(node)) chain.push(path);
  }

  return { pathText: path, stringifiedPathChain: chain };
};

const matchExactPathRaw = (
  root: RawJsonValue,
  segments: readonly TreePathSegment[],
  collectChain: boolean,
): { stringifiedPathChain: string[] } | null => {
  let value: RawJsonValue = root;
  let depth = 0;
  let path = "$";
  const chain: string[] = [];

  if (typeof value === "string") {
    const unwrapped = unwrapRawStringified(value, depth);
    if (unwrapped.expanded) {
      if (collectChain) chain.push(path);
      value = unwrapped.value;
    }
  }

  for (let index = 0; index < segments.length; index += 1) {
    if (depth >= DEFAULT_MAX_DEPTH || value === null || typeof value !== "object") {
      return null;
    }
    const segment = segments[index]!;
    if (segment.kind === "index") {
      if (!Array.isArray(value)) return null;
      const itemIndex = Number(segment.value);
      if (itemIndex < 0 || itemIndex >= value.length) return null;
      value = value[itemIndex]!;
    } else {
      if (Array.isArray(value) || !Object.hasOwn(value, segment.value)) return null;
      value = value[segment.value]!;
    }
    depth += 1;
    if (collectChain) {
      path = appendJsonPathSegment(path, segment);
    }

    if (typeof value === "string") {
      const isLast = index === segments.length - 1;
      if (!isLast || collectChain) {
        const unwrapped = unwrapRawStringified(value, depth);
        if (unwrapped.expanded) {
          if (collectChain) chain.push(path);
          value = unwrapped.value;
        }
      }
    }
  }

  return { stringifiedPathChain: chain };
};

const nodeChildCount = (node: JsonNode): number => {
  if (hasJsonNodeChildren(node)) {
    return Array.isArray(node.children) ? node.children.length : Object.keys(node.children).length;
  }
  if (node.kind === "object" || node.kind === "array") {
    return node.preview
      ? node.childCount
      : node.kind === "array"
        ? node.value.items.length
        : Object.keys(node.value.entries).length;
  }
  return 0;
};

const createCollector = (
  pattern: RegExp,
  options: SearchOptions,
  windowIndexes?: ArrayLike<number>,
  query?: string,
): SearchResultCollector => {
  const testPattern = new RegExp(pattern.source, pattern.flags.replace("g", ""));
  const usePlainSubstring = (options.syntax === "text" || options.syntax === "jq") && !!query;
  const minAsciiQueryLength =
    usePlainSubstring && !options.caseSensitive && isAsciiOnly(query) ? query.length : 0;
  const matchesPattern =
    usePlainSubstring && (options.caseSensitive || query.toLowerCase() === query.toUpperCase())
      ? (text: string) => text.includes(query)
      : minAsciiQueryLength > 0
        ? (text: string) => text.length >= minAsciiQueryLength && testPattern.test(text)
        : testPattern.sticky
          ? (text: string) => {
              testPattern.lastIndex = 0;
              return testPattern.test(text);
            }
          : (text: string) => testPattern.test(text);
  const plainStringQuerySafe = usePlainSubstring && !hasJsonEscapableChar(query);
  const stringEscapeChecker = plainStringQuerySafe
    ? buildStringEscapeChecker(query, options.caseSensitive)
    : null;
  const canMatchContainerLabel = !usePlainSubstring || containerLabelOnlyPattern.test(query);
  const canMatchNumber = !usePlainSubstring || numberQueryCharsPattern.test(query);
  const plainAsciiProbeSafe =
    options.syntax === "text" &&
    !!query &&
    !unsafeRawProbePattern.test(query) &&
    !canMatchContainerLabel;
  const matchesNull = options.syntax !== "path" && matchesPattern("null");
  const matchesTrue = options.syntax !== "path" && matchesPattern("true");
  const matchesFalse = options.syntax !== "path" && matchesPattern("false");
  const canCountRawLines = options.syntax === "text" && !!query && !canMatchNumber;
  const isJqSyntax = options.syntax === "jq";
  const exactPathSegments =
    options.syntax === "path" && query !== undefined ? parseTreePath(query) : null;
  const exactPathText = exactPathSegments ? formatJsonPath(exactPathSegments) : "";
  const requestedIndexes = normalizeSearchWindowIndexes(windowIndexes);
  const requestedList = requestedIndexes ? [...requestedIndexes] : null;
  let nextRequestedPos = 0;

  const matchLineNumbers = new MatchLineIndexBuilder();
  const materializedIndexes: number[] = [];
  const matches: SearchMatch[] = [];

  const matchesRawString = (value: string) => {
    if (plainStringQuerySafe) {
      if (matchesPattern(value)) {
        return true;
      }
      if (stringEscapeChecker && stringEscapeChecker(value)) {
        return matchesPattern(JSON.stringify(value));
      }
      return false;
    }
    return matchesPattern(JSON.stringify(value));
  };

  const matchesKey = (keyText: string | null) => Boolean(keyText && matchesPattern(keyText));

  const countRawValueMatches = (
    value: RawJsonValue,
    keyText: string | null,
    depth: number,
    pendingCounts: { count: number },
  ): void => {
    if (typeof value === "string") {
      if (
        plainAsciiProbeSafe &&
        !matchesPattern(value) &&
        !value.includes("\\u") &&
        (!stringEscapeChecker || !stringEscapeChecker(value))
      ) {
        if (matchesKey(keyText)) {
          pendingCounts.count += 1;
        }
        return;
      }

      if (depth <= DEFAULT_MAX_DEPTH) {
        let current = value;
        let hasParsedLayer = false;
        while (true) {
          const trimmed = fastTrim(current);
          if (!trimmed || !mightBeStringifiedJson(trimmed)) {
            break;
          }
          try {
            const parsed = parseRawJsonValue(trimmed);
            hasParsedLayer = true;
            if (typeof parsed !== "string" || parsed === current) {
              countRawValueMatches(parsed, keyText, depth, pendingCounts);
              return;
            }
            current = parsed;
          } catch {
            break;
          }
        }
        if (hasParsedLayer) {
          if (matchesKey(keyText) || matchesRawString(current)) {
            pendingCounts.count += 1;
          }
          return;
        }
      }

      if (matchesKey(keyText) || matchesRawString(value)) {
        pendingCounts.count += 1;
      }
      return;
    }

    if (value === null) {
      if (matchesKey(keyText) || matchesNull) {
        pendingCounts.count += 1;
      }
      return;
    }

    if (typeof value === "boolean") {
      if (matchesKey(keyText) || (value ? matchesTrue : matchesFalse)) {
        pendingCounts.count += 1;
      }
      return;
    }

    if (typeof value === "number") {
      if (matchesKey(keyText)) {
        pendingCounts.count += 1;
      }
      return;
    }

    if (Array.isArray(value)) {
      if (matchesKey(keyText) || (canMatchContainerLabel && matchesPattern(`[${value.length}]`))) {
        pendingCounts.count += 1;
      }
      if (depth < DEFAULT_MAX_DEPTH) {
        for (let index = 0; index < value.length; index += 1) {
          countRawValueMatches(value[index]!, null, depth + 1, pendingCounts);
        }
      }
      return;
    }

    if (canMatchContainerLabel) {
      const keys = Object.keys(value);
      if (matchesKey(keyText) || matchesPattern(`{${keys.length}}`)) {
        pendingCounts.count += 1;
      }
      if (depth < DEFAULT_MAX_DEPTH) {
        for (let index = 0; index < keys.length; index += 1) {
          const childKey = keys[index]!;
          countRawValueMatches(value[childKey]!, childKey, depth + 1, pendingCounts);
        }
      }
      return;
    }

    if (matchesKey(keyText)) {
      pendingCounts.count += 1;
    }
    if (depth < DEFAULT_MAX_DEPTH) {
      for (const childKey in value) {
        if (Object.hasOwn(value, childKey)) {
          countRawValueMatches(value[childKey]!, childKey, depth + 1, pendingCounts);
        }
      }
    }
  };

  const shouldMaterializeIndex = (matchIndex: number) => {
    if (!requestedList) {
      return matchIndex < searchResultWindowSize;
    }
    while (
      nextRequestedPos < requestedList.length &&
      requestedList[nextRequestedPos]! < matchIndex
    ) {
      nextRequestedPos += 1;
    }
    if (nextRequestedPos < requestedList.length && requestedList[nextRequestedPos] === matchIndex) {
      nextRequestedPos += 1;
      return true;
    }
    return false;
  };

  const needsMaterializeForLine = (startMatchIndex: number, lineMatchCount: number) => {
    if (lineMatchCount === 0) {
      return false;
    }
    if (!requestedList) {
      return startMatchIndex < searchResultWindowSize;
    }
    while (
      nextRequestedPos < requestedList.length &&
      requestedList[nextRequestedPos]! < startMatchIndex
    ) {
      nextRequestedPos += 1;
    }
    return (
      nextRequestedPos < requestedList.length &&
      requestedList[nextRequestedPos]! < startMatchIndex + lineMatchCount
    );
  };

  const hasRemainingMaterializations = () =>
    requestedList
      ? nextRequestedPos < requestedList.length
      : matchLineNumbers.count < searchResultWindowSize;

  const recordMatch = (lineNumber: number, createMatch: () => SearchMatch) => {
    const matchIndex = matchLineNumbers.count;
    matchLineNumbers.add(lineNumber, 1);
    if (!shouldMaterializeIndex(matchIndex)) {
      return;
    }

    materializedIndexes.push(matchIndex);
    matches.push(createMatch());
  };

  const buildNodeLabelInput = (node: JsonNode, childCount: number) => {
    switch (node.kind) {
      case "object":
      case "array":
        return { kind: node.kind, value: null, childCount } as const;
      case "string":
        return node.valueLength !== undefined
          ? ({
              kind: "string",
              value: node.value,
              valueLength: node.valueLength,
              childCount: 0,
            } as const)
          : ({ kind: "string", value: node.value, childCount: 0 } as const);
      case "number":
        return { kind: "number", value: node.rawValue ?? node.value, childCount: 0 } as const;
      case "boolean":
        return { kind: "boolean", value: node.value, childCount: 0 } as const;
      default:
        return { kind: "null", value: null, childCount: 0 } as const;
    }
  };

  // Hoisted path stacks and record cursors avoid per-record closures and
  // per-node object allocations during memory search traversal.
  const segmentIsIndex: number[] = [];
  const segmentValues: Array<string | number> = [];
  const stringifiedDepths: number[] = [];
  const jqStringifiedChain: string[] = [];
  let activeRecordId = "";
  let activeLineNumber = 0;
  let plainMatchCount = 0;

  const formatLazyPathAtDepth = (depth: number) => {
    let path = "$";
    for (let index = 0; index < depth; index += 1) {
      if (segmentIsIndex[index] === 1) {
        path = `${path}[${segmentValues[index]}]`;
      } else {
        path = appendKeyPath(path, String(segmentValues[index]));
      }
    }
    return path;
  };

  const nodeMatchesValue = (node: JsonNode): boolean => {
    if (node.kind === "string") {
      if (
        plainStringQuerySafe &&
        (node.valueLength === undefined || node.valueLength === node.value.length)
      ) {
        if (matchesPattern(node.value)) {
          return true;
        }
        return Boolean(
          stringEscapeChecker &&
          stringEscapeChecker(node.value) &&
          matchesPattern(JSON.stringify(node.value)),
        );
      }
      if (node.valueLength === undefined || node.valueLength === node.value.length) {
        return matchesPattern(JSON.stringify(node.value));
      }
      return matchesPattern(
        formatJsonValueLabel({
          kind: "string",
          value: node.value,
          valueLength: node.valueLength,
          childCount: 0,
        }),
      );
    }
    if (node.kind === "number") {
      if (!canMatchNumber) {
        return false;
      }
      return matchesPattern(typeof node.rawValue === "string" ? node.rawValue : String(node.value));
    }
    if (node.kind === "boolean") {
      return node.value ? matchesTrue : matchesFalse;
    }
    if (node.kind === "null") {
      return matchesNull;
    }
    if (canMatchContainerLabel) {
      const childCount = nodeChildCount(node);
      return matchesPattern(node.kind === "object" ? `{${childCount}}` : `[${childCount}]`);
    }
    return false;
  };

  // Zero-stack count pass for text/regex memory search: skips path tracking
  // completely on non-matching records and records outside the materialized window.
  const countPlainNodeMatches = (node: JsonNode, keyText: string | null) => {
    if ((keyText !== null && matchesPattern(keyText)) || nodeMatchesValue(node)) {
      plainMatchCount += 1;
    }
    if (hasJsonNodeChildren(node)) {
      const children = node.children;
      if (Array.isArray(children)) {
        for (let index = 0; index < children.length; index += 1) {
          countPlainNodeMatches(children[index]!, null);
        }
      } else {
        for (const childKey in children) {
          if (Object.hasOwn(children, childKey)) {
            countPlainNodeMatches(children[childKey]!, childKey);
          }
        }
      }
    }
  };

  const materializePlainNodeMatches = (node: JsonNode, keyText: string | null, depth: number) => {
    const wasStringified = isStringifiedNode(node);
    if (wasStringified) {
      stringifiedDepths.push(depth);
    }

    const keyMatched = keyText !== null && matchesPattern(keyText);
    const valueMatched = nodeMatchesValue(node);
    if (keyMatched || valueMatched) {
      recordMatch(activeLineNumber, () => {
        const pathText = formatLazyPathAtDepth(depth);
        const stringifiedPathChain = stringifiedDepths.map(formatLazyPathAtDepth);
        let valueRanges: TextRange[] = [];
        if (valueMatched) {
          const labelInput = buildNodeLabelInput(node, nodeChildCount(node));
          const formatted = formatJsonValueLabel(labelInput);
          valueRanges = scanRanges(
            formatted,
            pattern,
            getSearchableJsonValueLabelLength(labelInput, maxStringValueLabelLength),
          );
        }
        return {
          recordId: activeRecordId,
          pathText,
          keyRanges: keyMatched && keyText ? scanRanges(keyText, pattern) : [],
          valueRanges,
          pathRanges: [],
          stringifiedPathChain,
        };
      });
    }

    if (hasJsonNodeChildren(node)) {
      const children = node.children;
      if (Array.isArray(children)) {
        segmentIsIndex[depth] = 1;
        for (let index = 0; index < children.length; index += 1) {
          segmentValues[depth] = index;
          materializePlainNodeMatches(children[index]!, null, depth + 1);
        }
      } else {
        segmentIsIndex[depth] = 0;
        for (const childKey in children) {
          if (Object.hasOwn(children, childKey)) {
            segmentValues[depth] = childKey;
            materializePlainNodeMatches(children[childKey]!, childKey, depth + 1);
          }
        }
      }
    }

    if (wasStringified) {
      stringifiedDepths.pop();
    }
  };

  const countJqNodeMatches = (node: JsonNode, keyText: string | null, jqPath: string) => {
    if (
      (keyText !== null && matchesPattern(keyText)) ||
      matchesPattern(jqPath) ||
      nodeMatchesValue(node)
    ) {
      plainMatchCount += 1;
    }
    if (hasJsonNodeChildren(node)) {
      const children = node.children;
      if (Array.isArray(children)) {
        for (let index = 0; index < children.length; index += 1) {
          countJqNodeMatches(children[index]!, null, `${jqPath}[${index}]`);
        }
      } else {
        for (const childKey in children) {
          if (Object.hasOwn(children, childKey)) {
            countJqNodeMatches(children[childKey]!, childKey, appendKeyPath(jqPath, childKey));
          }
        }
      }
    }
  };

  const materializeJqNodeMatches = (node: JsonNode, keyText: string | null, jqPath: string) => {
    const wasStringified = isStringifiedNode(node);
    if (wasStringified) {
      jqStringifiedChain.push(jqPath);
    }

    const keyMatched = keyText !== null && matchesPattern(keyText);
    const valueMatched = nodeMatchesValue(node);
    const pathMatched = matchesPattern(jqPath);
    if (keyMatched || valueMatched || pathMatched) {
      recordMatch(activeLineNumber, () => {
        let valueRanges: TextRange[] = [];
        if (valueMatched) {
          const labelInput = buildNodeLabelInput(node, nodeChildCount(node));
          const formatted = formatJsonValueLabel(labelInput);
          valueRanges = scanRanges(
            formatted,
            pattern,
            getSearchableJsonValueLabelLength(labelInput, maxStringValueLabelLength),
          );
        }
        return {
          recordId: activeRecordId,
          pathText: jqPath,
          keyRanges: keyMatched && keyText ? scanRanges(keyText, pattern) : [],
          valueRanges,
          pathRanges: scanRanges(jqPath, pattern),
          stringifiedPathChain: [...jqStringifiedChain],
        };
      });
    }

    if (hasJsonNodeChildren(node)) {
      const children = node.children;
      if (Array.isArray(children)) {
        for (let index = 0; index < children.length; index += 1) {
          materializeJqNodeMatches(children[index]!, null, `${jqPath}[${index}]`);
        }
      } else {
        for (const childKey in children) {
          if (Object.hasOwn(children, childKey)) {
            materializeJqNodeMatches(
              children[childKey]!,
              childKey,
              appendKeyPath(jqPath, childKey),
            );
          }
        }
      }
    }

    if (wasStringified) {
      jqStringifiedChain.pop();
    }
  };

  const addRecord = (record: JsonlRecord) => {
    if (!isParsed(record)) {
      return;
    }

    const root = record.node;
    if (exactPathSegments) {
      const hit = matchExactPath(root, exactPathSegments);
      if (hit) {
        recordMatch(record.lineNumber, () => ({
          recordId: record.id,
          pathText: hit.pathText,
          keyRanges: [],
          valueRanges: [],
          pathRanges: [],
          stringifiedPathChain: hit.stringifiedPathChain,
        }));
      }
      return;
    }

    plainMatchCount = 0;
    if (isJqSyntax) {
      if (!hasRemainingMaterializations()) {
        countJqNodeMatches(root, null, "$");
        matchLineNumbers.add(record.lineNumber, plainMatchCount);
        return;
      }
      activeRecordId = record.id;
      activeLineNumber = record.lineNumber;
      jqStringifiedChain.length = 0;
      materializeJqNodeMatches(root, null, "$");
      return;
    }

    countPlainNodeMatches(root, null);
    if (!needsMaterializeForLine(matchLineNumbers.count, plainMatchCount)) {
      matchLineNumbers.add(record.lineNumber, plainMatchCount);
      return;
    }

    activeRecordId = record.id;
    activeLineNumber = record.lineNumber;
    stringifiedDepths.length = 0;
    materializePlainNodeMatches(root, null, 0);
  };

  return {
    addRecord,
    addRawJsonLine(line, lineNumber) {
      if (exactPathSegments) {
        let parsed: RawJsonValue;
        try {
          parsed = parseRawJsonValue(line);
        } catch {
          return;
        }
        const willMaterialize = needsMaterializeForLine(matchLineNumbers.count, 1);
        const hit = matchExactPathRaw(parsed, exactPathSegments, willMaterialize);
        if (hit) {
          recordMatch(lineNumber, () => ({
            recordId: `record-${lineNumber}`,
            pathText: exactPathText,
            keyRanges: [],
            valueRanges: [],
            pathRanges: [],
            stringifiedPathChain: hit.stringifiedPathChain,
          }));
        }
        return;
      }

      if (
        canCountRawLines &&
        (requestedList !== null || matchLineNumbers.count >= searchResultWindowSize)
      ) {
        let parsed: RawJsonValue;
        try {
          parsed = parseRawJsonValue(line);
        } catch {
          return;
        }
        const pendingCounts = { count: 0 };
        countRawValueMatches(parsed, null, 0, pendingCounts);
        if (!needsMaterializeForLine(matchLineNumbers.count, pendingCounts.count)) {
          matchLineNumbers.add(lineNumber, pendingCounts.count);
          return;
        }
      }

      try {
        addRecord(parseJsonlRecordLine(line, lineNumber));
      } catch {
        // Invalid lines have no record tree and therefore cannot produce a search match.
      }
    },
    finish: () => ({
      total: matchLineNumbers.count,
      matchLineNumbers: matchLineNumbers.build(),
      window: {
        matchIndexes: Float64Array.from(materializedIndexes),
        matches,
      },
    }),
  };
};

export const createSearchResultCollector = (
  pattern: RegExp,
  options: SearchOptions,
  windowIndexes?: ArrayLike<number>,
  query?: string,
): SearchResultCollector => createCollector(pattern, options, windowIndexes, query);

export const buildSearchPattern = (query: string, options: SearchOptions): RegExp | null => {
  if (!query) {
    return null;
  }

  if (options.syntax === "path") {
    const segments = parseTreePath(query);
    if (!segments) {
      return null;
    }
    const path = formatJsonPath(segments).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`^${path}$`, "g");
  }

  const flags = options.caseSensitive ? "g" : "gi";

  if (options.syntax === "regex") {
    try {
      return new RegExp(query, flags);
    } catch {
      return null;
    }
  }

  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escaped, flags);
};

export const searchRecords = (
  records: JsonlRecord[],
  query: string,
  options: SearchOptions,
  windowIndexes?: ArrayLike<number>,
): SearchResultSet | null =>
  measurePerfFn("search:memory", () => {
    const pattern = buildSearchPattern(query, options);
    if (!pattern) {
      return null;
    }

    const collector = createCollector(pattern, options, windowIndexes, query);
    for (const record of records) {
      collector.addRecord(record);
    }
    return collector.finish();
  });
