import type {
  FormatOptions,
  FailedJsonlRecord,
  FullJsonlRecord,
  JsonNode,
  JsonlRecord,
  LosslessJsonValue,
  ParseOptions,
  ParseResult,
  PreviewJsonlRecord,
} from "./types.js";
import { mightBeJsonRange } from "./json-probe.js";
import {
  hasNonCanonicalJsonNumber,
  materializeLosslessValue,
  parseLosslessJson,
  parseNativeJson,
  type NativeJsonValue,
} from "./lossless-json.js";
import { getErrorMessage, getParseErrorMeta } from "./parse-error.js";
import {
  createFullJsonlRecord,
  createFullJsonlRecordFromNative,
  createPreviewJsonlRecord,
  createPreviewJsonlRecordFromNative,
} from "./record-builder.js";
import { isFailedRecord, isParsed, isPreviewRecord } from "./records.js";
import { stringifyJsonNode } from "./serialization.js";
import { isLikelySse, parseSseRecords } from "./sse.js";
import { probeJsonl, resolveMaxDepth, truncateAtCodePointBoundary } from "./utils.js";

const createParseErrorRecord = (
  line: string,
  lineNumber: number,
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
  error: unknown,
): FailedJsonlRecord => {
  const errorMeta = getParseErrorMeta(line, error, lineNumber - 1);
  return {
    status: "failed",
    id: `record-${lineNumber}`,
    lineNumber,
    node: null,
    error: getErrorMessage(error),
    errorMeta,
    rawLine: line,
    summary: truncateAtCodePointBoundary(line, 72),
  };
};

export type JsonlRecordLineResult<T extends FullJsonlRecord | PreviewJsonlRecord> =
  | { record: T; value: unknown }
  | { record: FailedJsonlRecord };

export type JsonlRecordIngestionLine<T extends FullJsonlRecord | PreviewJsonlRecord> =
  // oxlint-disable-next-line anti-slop/no-unknown-returns -- Materialized JSON has no application schema; callers must narrow its decoded value.
  { record: T; materializeValue: () => unknown } | { record: FailedJsonlRecord };

type JsonlRecordLineSourceResult<T extends FullJsonlRecord | PreviewJsonlRecord> =
  | { record: T; native: true; value: NativeJsonValue }
  | { record: T; native: false; source: LosslessJsonValue }
  | { record: FailedJsonlRecord };

const isBlankLine = (line: string) => {
  if (line.length === 0) {
    return true;
  }
  const first = line.charCodeAt(0);
  return (first <= 32 || first >= 0x80) && line.trim().length === 0;
};

const isBlankRange = (input: string, start: number, end: number) => {
  if (start >= end) {
    return true;
  }
  for (let index = start; index < end; index += 1) {
    const code = input.charCodeAt(index);
    if (code > 32 && code < 0x80) {
      return false;
    }
    if (code >= 0x80) {
      return input.slice(start, end).trim().length === 0;
    }
  }
  return true;
};

interface PhysicalLineSpan {
  readonly start: number;
  readonly end: number;
  readonly lineNumber: number;
  readonly nextOffset: number;
  readonly nextLineNumber: number;
}

const nextNonBlankLine = (
  input: string,
  fromOffset: number,
  fromLineNumber: number,
): PhysicalLineSpan | null => {
  const length = input.length;
  let offset = fromOffset;
  let lineNumber = fromLineNumber;

  while (offset <= length) {
    const newline = input.indexOf("\n", offset);
    const rawEnd = newline === -1 ? length : newline;
    const end = rawEnd > offset && input.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    const nextOffset = newline === -1 ? length + 1 : newline + 1;
    if (!isBlankRange(input, offset, end)) {
      return {
        start: offset,
        end,
        lineNumber,
        nextOffset,
        nextLineNumber: lineNumber + 1,
      };
    }
    if (newline === -1) {
      return null;
    }
    offset = nextOffset;
    lineNumber += 1;
  }

  return null;
};

const needsLosslessNumberScan = (value: NativeJsonValue) =>
  value !== null && typeof value !== "string" && typeof value !== "boolean";

const parseJsonlRecordLineWith = <T extends FullJsonlRecord | PreviewJsonlRecord>(
  line: string,
  lineNumber: number,
  createFromNative: (value: NativeJsonValue) => T,
  createFromLossless: (value: LosslessJsonValue) => T,
): JsonlRecordLineSourceResult<T> => {
  try {
    const value = parseNativeJson(line);
    if (!needsLosslessNumberScan(value) || !hasNonCanonicalJsonNumber(line)) {
      return { record: createFromNative(value), native: true, value };
    }
    const source = parseLosslessJson(line);
    return { record: createFromLossless(source), native: false, source };
  } catch (error) {
    return { record: createParseErrorRecord(line, lineNumber, error) };
  }
};

const withApproximateValue = <T extends FullJsonlRecord | PreviewJsonlRecord>(
  result: JsonlRecordLineSourceResult<T>,
): JsonlRecordLineResult<T> => {
  if ("native" in result) {
    return result.native
      ? { record: result.record, value: result.value }
      : {
          record: result.record,
          value: materializeLosslessValue(result.source, { numbers: "approximate" }),
        };
  }
  return result;
};

const withLazyApproximateValue = <T extends FullJsonlRecord | PreviewJsonlRecord>(
  result: JsonlRecordLineSourceResult<T>,
): JsonlRecordIngestionLine<T> => {
  if ("native" in result) {
    return result.native
      ? { record: result.record, materializeValue: () => result.value }
      : {
          record: result.record,
          materializeValue: () =>
            materializeLosslessValue(result.source, { numbers: "approximate" }),
        };
  }
  return result;
};

const parseFullJsonlRecordLine = (line: string, lineNumber: number, maxDepth: number) =>
  parseJsonlRecordLineWith(
    line,
    lineNumber,
    (value) => createFullJsonlRecordFromNative(value, lineNumber, maxDepth),
    (value) => createFullJsonlRecord(value, lineNumber, maxDepth),
  );

export const parseJsonlRecordLineWithValue = (
  line: string,
  lineNumber: number,
  options: ParseOptions = {},
): JsonlRecordLineResult<FullJsonlRecord> =>
  withApproximateValue(
    parseFullJsonlRecordLine(line, lineNumber, resolveMaxDepth(options.maxDepth)),
  );

export const parseJsonlRecordLine = (
  line: string,
  lineNumber: number,
  options: ParseOptions = {},
): FullJsonlRecord | FailedJsonlRecord =>
  parseFullJsonlRecordLine(line, lineNumber, resolveMaxDepth(options.maxDepth)).record;

const parsePreviewLine = (line: string, lineNumber: number) => {
  const result = parseJsonlRecordLineWith(
    line,
    lineNumber,
    (value) => createPreviewJsonlRecordFromNative(value, lineNumber),
    (value) => createPreviewJsonlRecord(value, lineNumber),
  );
  if (result.record.status !== "failed" || line.length <= 512) return result;
  const record = result.record;
  const rawLine = `${truncateAtCodePointBoundary(line, 512)}…`;
  return {
    record: {
      ...record,
      error: truncateAtCodePointBoundary(record.error, 512),
      rawLine,
      rawLineTruncated: true as const,
      errorMeta: { ...record.errorMeta, rawLine },
    },
  };
};

export const parsePreviewJsonlRecordLineWithValue = (
  line: string,
  lineNumber: number,
): JsonlRecordLineResult<PreviewJsonlRecord> =>
  withApproximateValue(parsePreviewLine(line, lineNumber));

export const parsePreviewJsonlRecordLine = (
  line: string,
  lineNumber: number,
): PreviewJsonlRecord | FailedJsonlRecord => parsePreviewLine(line, lineNumber).record;

type StrictJsonlAttempt<TLine> =
  | {
      kind: "complete";
      lines: TLine[];
    }
  | {
      kind: "failed";
      lines: TLine[];
      nextOffset: number;
      nextLineNumber: number;
    };

// Strict pass: every non-empty line must parse, otherwise the input is not
// clean JSONL. Preserve the parsed prefix so loose fallback can resume without
// rebuilding records.
const parseStrictJsonlLines = <TLine>(
  input: string,
  first: PhysicalLineSpan,
  second: PhysicalLineSpan,
  parseLine: (line: string, lineNumber: number) => TLine,
  getRecord: (line: TLine) => FullJsonlRecord | FailedJsonlRecord,
): StrictJsonlAttempt<TLine> => {
  const parsedLines: TLine[] = [];
  let current: PhysicalLineSpan | null = first;
  let queuedSecond: PhysicalLineSpan | null = second;

  while (current) {
    const parsedLine = parseLine(input.slice(current.start, current.end), current.lineNumber);
    parsedLines.push(parsedLine);

    if (isFailedRecord(getRecord(parsedLine))) {
      return {
        kind: "failed",
        lines: parsedLines,
        nextOffset: current.nextOffset,
        nextLineNumber: current.nextLineNumber,
      };
    }

    if (queuedSecond) {
      current = queuedSecond;
      queuedSecond = null;
    } else {
      current = nextNonBlankLine(input, current.nextOffset, current.nextLineNumber);
    }
  }

  return { kind: "complete", lines: parsedLines };
};

// Loose pass: resume parsing every remaining non-blank line as a JSONL record.
const appendLooseJsonlLines = <TLine>(
  input: string,
  parsedLines: TLine[],
  fromOffset: number,
  fromLineNumber: number,
  parseLine: (line: string, lineNumber: number) => TLine,
): TLine[] => {
  let current = nextNonBlankLine(input, fromOffset, fromLineNumber);
  while (current) {
    parsedLines.push(parseLine(input.slice(current.start, current.end), current.lineNumber));
    current = nextNonBlankLine(input, current.nextOffset, current.nextLineNumber);
  }
  return parsedLines;
};

// Only build loose-JSONL error records after confirming at least one line in
// the document actually parses as JSON; otherwise malformed pretty-printed JSON
// would spend O(lines) allocating and discarding failed records.
const tryParseLooseJsonlAfterFirstFailure = <TLine>(
  input: string,
  first: PhysicalLineSpan,
  second: PhysicalLineSpan,
  firstFailure: TLine | null,
  parseLine: (line: string, lineNumber: number) => TLine,
  getRecord: (line: TLine) => FullJsonlRecord | FailedJsonlRecord,
): TLine[] | null => {
  const testedFailures = new Map<number, TLine>();
  let current: PhysicalLineSpan | null = second;

  while (current) {
    if (mightBeJsonRange(input, current.start, current.end)) {
      const parsed = parseLine(input.slice(current.start, current.end), current.lineNumber);
      if (isParsed(getRecord(parsed))) {
        const lines: TLine[] = [
          firstFailure ?? parseLine(input.slice(first.start, first.end), first.lineNumber),
        ];
        let replay: PhysicalLineSpan | null = second;
        while (replay && replay.lineNumber < current.lineNumber) {
          lines.push(
            testedFailures.get(replay.lineNumber) ??
              parseLine(input.slice(replay.start, replay.end), replay.lineNumber),
          );
          replay = nextNonBlankLine(input, replay.nextOffset, replay.nextLineNumber);
        }
        lines.push(parsed);
        return appendLooseJsonlLines(
          input,
          lines,
          current.nextOffset,
          current.nextLineNumber,
          parseLine,
        );
      }
      testedFailures.set(current.lineNumber, parsed);
    }

    current = nextNonBlankLine(input, current.nextOffset, current.nextLineNumber);
  }

  return null;
};

const parseForcedJsonlText = <TLine>(
  input: string,
  parseLine: (line: string, lineNumber: number) => TLine,
): TLine[] => {
  const parsedLines: TLine[] = [];
  const length = input.length;
  let start = 0;
  let lineNumber = 1;

  while (start <= length) {
    const newline = input.indexOf("\n", start);
    const end =
      newline === -1
        ? length
        : newline > start && input.charCodeAt(newline - 1) === 13
          ? newline - 1
          : newline;
    if (end > start) {
      const line = input.slice(start, end);
      if (!isBlankLine(line)) {
        parsedLines.push(parseLine(line, lineNumber));
      }
    }
    if (newline === -1) {
      break;
    }
    start = newline + 1;
    lineNumber += 1;
  }

  return parsedLines;
};

const buildSseResult = (input: string, maxDepth: number): ParseResult => {
  const records = parseSseRecords(input, { maxDepth });
  return {
    format: "sse",
    records,
    stats: { total: records.length, success: records.length, failed: 0 },
  };
};

const buildJsonlResult = (records: JsonlRecord[]): ParseResult => {
  let success = 0;
  for (let index = 0; index < records.length; index += 1) {
    if (isParsed(records[index]!)) {
      success += 1;
    }
  }
  return {
    format: "jsonl",
    records,
    stats: {
      total: records.length,
      success,
      failed: records.length - success,
    },
  };
};

const parseSingleJsonResult = (input: string, maxDepth: number): ParseResult => {
  try {
    const value = parseNativeJson(input);
    const record =
      !needsLosslessNumberScan(value) || !hasNonCanonicalJsonNumber(input)
        ? createFullJsonlRecordFromNative(value, 1, maxDepth)
        : createFullJsonlRecord(parseLosslessJson(input), 1, maxDepth);
    return {
      format: "json",
      records: [record],
      stats: { total: 1, success: 1, failed: 0 },
    };
  } catch (error) {
    const errorMeta = getParseErrorMeta(input, error);
    return {
      format: "json",
      records: [
        {
          id: "record-1",
          status: "failed",
          lineNumber: 1,
          node: null,
          error: getErrorMessage(error),
          errorMeta,
          rawLine: errorMeta.rawLine,
          summary: "Parse error",
        },
      ],
      stats: { total: 1, success: 0, failed: 1 },
    };
  }
};

const detectFormat = (input: string): "json" | "jsonl" =>
  probeJsonl(input).isLikelyJsonl ? "jsonl" : "json";

export type ParseInputForIngestionResult =
  | { format: "json" | "sse"; result: ParseResult }
  | { format: "jsonl"; lines: JsonlRecordIngestionLine<FullJsonlRecord>[] };

type ParsedInputWithLines<TLine> =
  | { format: "json" | "sse"; result: ParseResult }
  | { format: "jsonl"; lines: TLine[] };

const parseInputWithJsonlLines = <TLine>(
  input: string,
  options: ParseOptions,
  parseLine: (line: string, lineNumber: number, maxDepth: number) => TLine,
  getRecord: (line: TLine) => FullJsonlRecord | FailedJsonlRecord,
): ParsedInputWithLines<TLine> => {
  const maxDepth = resolveMaxDepth(options.maxDepth);

  if (isBlankLine(input)) {
    const format = options.forcedFormat ?? detectFormat(input);
    return format === "jsonl"
      ? { format, lines: [] }
      : {
          format,
          result: { format, records: [], stats: { total: 0, success: 0, failed: 0 } },
        };
  }

  if (options.forcedFormat === "json") {
    return { format: "json", result: parseSingleJsonResult(input, maxDepth) };
  }

  if (options.forcedFormat === "sse" || (!options.forcedFormat && isLikelySse(input))) {
    return { format: "sse", result: buildSseResult(input, maxDepth) };
  }

  if (options.forcedFormat === "jsonl") {
    return {
      format: "jsonl",
      lines: parseForcedJsonlText(input, (line, lineNumber) =>
        parseLine(line, lineNumber, maxDepth),
      ),
    };
  }

  // Auto: single-line JSON fast path → strict JSONL → single JSON → loose JSONL → JSON error.
  const first = nextNonBlankLine(input, 0, 1);
  if (!first) {
    return {
      format: "json",
      result: { format: "json", records: [], stats: { total: 0, success: 0, failed: 0 } },
    };
  }
  const second = nextNonBlankLine(input, first.nextOffset, first.nextLineNumber);
  if (!second) {
    return { format: "json", result: parseSingleJsonResult(input, maxDepth) };
  }

  let firstFailure: TLine | null = null;
  if (mightBeJsonRange(input, first.start, first.end)) {
    const strict = parseStrictJsonlLines(
      input,
      first,
      second,
      (line, lineNumber) => parseLine(line, lineNumber, maxDepth),
      getRecord,
    );
    if (strict.kind === "complete") {
      return { format: "jsonl", lines: strict.lines };
    }
    // Once line 1 parsed as a complete JSON value and another non-blank line
    // follows, the full input cannot be valid single JSON and loose JSONL
    // already has at least one parsed record.
    if (strict.lines.length > 1) {
      return {
        format: "jsonl",
        lines: appendLooseJsonlLines(
          input,
          strict.lines,
          strict.nextOffset,
          strict.nextLineNumber,
          (line, lineNumber) => parseLine(line, lineNumber, maxDepth),
        ),
      };
    }
    firstFailure = strict.lines[0] ?? null;
  }

  const single = parseSingleJsonResult(input, maxDepth);
  if (single.stats.success > 0) {
    return { format: "json", result: single };
  }

  const loose = tryParseLooseJsonlAfterFirstFailure(
    input,
    first,
    second,
    firstFailure,
    (line, lineNumber) => parseLine(line, lineNumber, maxDepth),
    getRecord,
  );
  if (loose) {
    return { format: "jsonl", lines: loose };
  }

  return { format: "json", result: single };
};

export const parseInputForIngestion = (
  input: string,
  options: ParseOptions = {},
): ParseInputForIngestionResult => {
  const parsed = parseInputWithJsonlLines(
    input,
    options,
    (line, lineNumber, maxDepth) => parseFullJsonlRecordLine(line, lineNumber, maxDepth),
    (line) => line.record,
  );
  return parsed.format === "jsonl"
    ? { format: "jsonl", lines: parsed.lines.map(withLazyApproximateValue) }
    : parsed;
};

export const parseInput = (input: string, options: ParseOptions = {}): ParseResult => {
  const parsed = parseInputWithJsonlLines(
    input,
    options,
    (line, lineNumber, maxDepth) => parseFullJsonlRecordLine(line, lineNumber, maxDepth).record,
    (record) => record,
  );
  return parsed.format === "jsonl" ? buildJsonlResult(parsed.lines) : parsed.result;
};

interface RestorePathTrie {
  restore: boolean;
  children?: Map<string, RestorePathTrie>;
}

const setOwnChild = (target: Record<string, JsonNode>, key: string, value: JsonNode) => {
  if (key === "__proto__") {
    Object.defineProperty(target, key, {
      configurable: true,
      enumerable: true,
      writable: true,
      value,
    });
  } else {
    target[key] = value;
  }
};

const cloneObjectChildren = (children: Record<string, JsonNode>) => {
  const cloned: Record<string, JsonNode> = {};
  for (const key in children) {
    if (Object.hasOwn(children, key)) {
      setOwnChild(cloned, key, children[key]!);
    }
  }
  return cloned;
};

const parseArrayIndex = (segment: string, length: number) => {
  if (segment.length === 0) {
    return -1;
  }
  const first = segment.charCodeAt(0);
  if (first === 48) {
    return segment.length === 1 && length > 0 ? 0 : -1;
  }
  if (first < 49 || first > 57) {
    return -1;
  }
  let index = first - 48;
  for (let position = 1; position < segment.length; position += 1) {
    const code = segment.charCodeAt(position);
    if (code < 48 || code > 57) {
      return -1;
    }
    index = index * 10 + (code - 48);
  }
  return index < length ? index : -1;
};

const buildRestorePathTrie = (paths: string[][]): RestorePathTrie => {
  const root: RestorePathTrie = { restore: false };
  for (let pathIndex = 0; pathIndex < paths.length; pathIndex += 1) {
    const candidate = paths[pathIndex];
    if (!candidate || candidate.length === 0 || candidate[0] !== "$") {
      continue;
    }
    let cursor = root;
    for (let segmentIndex = 1; segmentIndex < candidate.length; segmentIndex += 1) {
      const segment = candidate[segmentIndex]!;
      cursor.children ??= new Map();
      let next = cursor.children.get(segment);
      if (!next) {
        next = { restore: false };
        cursor.children.set(segment, next);
      }
      cursor = next;
    }
    cursor.restore = true;
  }
  return root;
};

const restoreAllNodes = (node: JsonNode): JsonNode => {
  if (node.rawString !== undefined) {
    return { kind: "string", value: node.rawString };
  }

  if (node.kind === "object" && node.children) {
    let nextChildren: Record<string, JsonNode> | null = null;
    for (const key in node.children) {
      if (!Object.hasOwn(node.children, key)) {
        continue;
      }
      const currentChild = node.children[key]!;
      const restoredChild = restoreAllNodes(currentChild);
      if (restoredChild !== currentChild) {
        nextChildren ??= cloneObjectChildren(node.children);
        setOwnChild(nextChildren, key, restoredChild);
      }
    }
    return nextChildren ? { ...node, children: nextChildren } : node;
  }

  if (node.kind === "array" && node.children) {
    let nextChildren: JsonNode[] | null = null;
    for (let index = 0; index < node.children.length; index += 1) {
      const currentChild = node.children[index]!;
      const restoredChild = restoreAllNodes(currentChild);
      if (restoredChild !== currentChild) {
        nextChildren ??= node.children.slice();
        nextChildren[index] = restoredChild;
      }
    }
    return nextChildren ? { ...node, children: nextChildren } : node;
  }

  return node;
};

const restoreNodeWithTrie = (node: JsonNode, trie: RestorePathTrie): JsonNode => {
  if (trie.restore && node.rawString !== undefined) {
    return { kind: "string", value: node.rawString };
  }

  if (!trie.children) {
    return node;
  }

  if (node.kind === "object" && node.children) {
    let nextChildren: Record<string, JsonNode> | null = null;
    for (const [key, childTrie] of trie.children) {
      if (!Object.hasOwn(node.children, key)) {
        continue;
      }
      const currentChild = node.children[key]!;
      const restoredChild = restoreNodeWithTrie(currentChild, childTrie);
      if (restoredChild !== currentChild) {
        nextChildren ??= cloneObjectChildren(node.children);
        setOwnChild(nextChildren, key, restoredChild);
      }
    }
    return nextChildren ? { ...node, children: nextChildren } : node;
  }

  if (node.kind === "array" && node.children) {
    let nextChildren: JsonNode[] | null = null;
    for (const [segment, childTrie] of trie.children) {
      const index = parseArrayIndex(segment, node.children.length);
      if (index === -1) {
        continue;
      }
      const currentChild = node.children[index]!;
      const restoredChild = restoreNodeWithTrie(currentChild, childTrie);
      if (restoredChild !== currentChild) {
        nextChildren ??= node.children.slice();
        nextChildren[index] = restoredChild;
      }
    }
    return nextChildren ? { ...node, children: nextChildren } : node;
  }

  return node;
};

export const restoreNode = (node: JsonNode, paths?: string[][]): JsonNode => {
  if (!paths) {
    return restoreAllNodes(node);
  }
  const trie = buildRestorePathTrie(paths);
  return trie.restore || trie.children ? restoreNodeWithTrie(node, trie) : node;
};

export const formatResult = (result: ParseResult, options: FormatOptions = {}) => {
  if (result.records.some(isPreviewRecord)) {
    throw new TypeError("Cannot format preview records; load the full records first");
  }
  const indent = options.indent ?? 2;
  if (result.format === "json") {
    const record = result.records[0];
    return record && isParsed(record) ? stringifyJsonNode(record.node, { indent }) : "null";
  }

  return result.records
    .map((record) => (isParsed(record) ? stringifyJsonNode(record.node) : "null"))
    .join("\n");
};
