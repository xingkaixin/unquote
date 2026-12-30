import { DEFAULT_MAX_DEPTH, hasJsonNodeChildren, stringifyJsonNodeWithLimits } from "@unquote/core";
import type { JsonNode, JsonlRecord } from "@unquote/core";
import {
  tryExpandCanonicalStringLayer,
  tryParseCanonicalJson,
  type NativeJsonValue,
} from "@unquote/core/ingestion";
import { utf8ByteLength } from "./copy-limits";
import { addFieldObservation, createFieldProfile } from "./field-profile";
import type { FieldProfile } from "./field-profile";
import { SourceReadLimitError, streamJsonlSelectedLines } from "./local-file-reader";
import { parseTreePath } from "./path-codec";

export const tableRowLimit = 100_000;

export const tableBytesLimit = 20 * 1024 * 1024;

export const tableCellBytesLimit = 64 * 1024;

export const tableRecordBytesLimit = 4 * 1024 * 1024;

const tableCellNodeLimit = 20_000;

// Worst-case JSON escape expands each UTF-16 code unit to 6 ASCII bytes plus 2 quotes.
const safeCellStringLength = Math.floor((tableCellBytesLimit - 2) / 6);

// oxlint-disable-next-line eslint/no-control-regex -- RFC 8259 requires escaping U+0000..U+001F in JSON strings.
const nonPlainAsciiJsonPattern = /["\\\x00-\x1f\u0080-\uffff]/;

export type TableOperator =
  | "any"
  | "equals"
  | "contains"
  | "greater"
  | "less"
  | "missing"
  | "kind"
  | "empty";

export interface TableColumn {
  path: string;
  operator: TableOperator;
  value: string;
}

export interface TableCell {
  kind: JsonNode["kind"] | "missing";
  text: string;
}

export interface TableRow {
  recordId: string;
  lineNumber: number;
  cells: TableCell[];
}

export interface TableResult {
  columns: TableColumn[];
  rows: TableRow[];
  profiles: FieldProfile[];
  scanned: number;
  failed: number;
}

export interface CompiledPathSegment {
  readonly isIndex: boolean;
  readonly key: string;
  readonly index: number;
}

export interface DecimalParts {
  readonly sign: number;
  readonly digits: string;
  readonly magnitude: bigint;
}

export interface CompiledTableColumn {
  readonly column: TableColumn;
  readonly segments: readonly CompiledPathSegment[];
  readonly targetDecimal: DecimalParts | null;
  readonly targetSafeInt: number | null;
}

const numberPattern = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/;

const validKinds = new Set(["null", "string", "number", "boolean", "object", "array", "missing"]);

const parseShortInteger = (text: string): number | null => {
  const length = text.length;
  if (length === 0 || length > 16) {
    return null;
  }
  let index = text.charCodeAt(0) === 45 ? 1 : 0;
  if (index >= length) {
    return null;
  }
  const digitCount = length - index;
  if (digitCount > 15) {
    return null;
  }
  const first = text.charCodeAt(index);
  if (first === 48) {
    return digitCount === 1 ? 0 : null;
  }
  if (first < 49 || first > 57) {
    return null;
  }
  for (index += 1; index < length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 48 || code > 57) {
      return null;
    }
  }
  return Number(text);
};

export const parseDecimalParts = (text: string): DecimalParts => {
  const match = numberPattern.exec(text);
  if (!match) throw new Error("invalid-number");
  const digits = (match[2]! + (match[3] ?? "")).replace(/^0+/, "");
  return {
    sign: digits ? (match[1] ? -1 : 1) : 0,
    digits,
    magnitude: BigInt(digits.length) + BigInt(match[4] ?? 0) - BigInt(match[3]?.length ?? 0),
  };
};

const compareDecimalParts = (a: DecimalParts, b: DecimalParts) => {
  if (a.sign !== b.sign) return Math.sign(a.sign - b.sign);
  if (!a.sign) return 0;
  if (a.magnitude !== b.magnitude) return (a.magnitude > b.magnitude ? 1 : -1) * a.sign;
  const width = Math.max(a.digits.length, b.digits.length);
  const first = a.digits.padEnd(width, "0");
  const second = b.digits.padEnd(width, "0");
  return (first === second ? 0 : first > second ? 1 : -1) * a.sign;
};

export const compareTableNumbers = (left: string, right: string) => {
  const leftInt = parseShortInteger(left);
  if (leftInt !== null) {
    const rightInt = parseShortInteger(right);
    if (rightInt !== null) {
      return leftInt === rightInt ? 0 : leftInt > rightInt ? 1 : -1;
    }
  }
  return compareDecimalParts(parseDecimalParts(left), parseDecimalParts(right));
};

const compareNumberWithCompiled = (raw: string, compiled: CompiledTableColumn) => {
  if (compiled.targetSafeInt !== null) {
    const valueInt = parseShortInteger(raw);
    if (valueInt !== null) {
      return valueInt === compiled.targetSafeInt ? 0 : valueInt > compiled.targetSafeInt ? 1 : -1;
    }
  }
  return compareDecimalParts(parseDecimalParts(raw), compiled.targetDecimal!);
};

export const compileTableColumns = (columns: readonly TableColumn[]): CompiledTableColumn[] => {
  if (!columns.length || columns.length > 12) throw new RangeError("table-column-limit");
  return columns.map((column) => {
    const path = parseTreePath(column.path);
    if (!path) throw new Error("invalid-path");
    if (column.operator === "kind" && !validKinds.has(column.value)) {
      throw new Error("invalid-kind");
    }
    let targetDecimal: DecimalParts | null = null;
    let targetSafeInt: number | null = null;
    if (column.operator === "greater" || column.operator === "less") {
      targetDecimal = parseDecimalParts(column.value);
      targetSafeInt = parseShortInteger(column.value);
    } else if (column.operator === "equals" && numberPattern.test(column.value)) {
      targetDecimal = parseDecimalParts(column.value);
      targetSafeInt = parseShortInteger(column.value);
    }
    return {
      column,
      segments: path.map((segment) => ({
        isIndex: segment.kind === "index",
        key: segment.value,
        index: segment.kind === "index" ? Number(segment.value) : -1,
      })),
      targetDecimal,
      targetSafeInt,
    };
  });
};

export const resolveCellNode = (
  root: JsonNode,
  segments: readonly CompiledPathSegment[],
): JsonNode | undefined => {
  let node: JsonNode | undefined = root;
  for (let index = 0; index < segments.length; index += 1) {
    if (node.truncated || node.preview) throw new RangeError("table-incomplete");
    if (!hasJsonNodeChildren(node)) return undefined;
    const segment = segments[index]!;
    if ((node.kind === "array") !== segment.isIndex) return undefined;
    if (node.kind === "array") {
      node = node.children[segment.index];
    } else {
      node = Object.hasOwn(node.children, segment.key) ? node.children[segment.key] : undefined;
    }
    if (!node) return undefined;
  }
  return node;
};

export const tableNodeMatchesCompiled = (
  node: JsonNode | undefined,
  compiled: CompiledTableColumn,
): boolean => {
  const { column } = compiled;
  switch (column.operator) {
    case "any":
      return true;
    case "kind":
      return (node?.kind ?? "missing") === column.value;
    case "empty":
      return node?.kind === "string" && node.value === "";
    case "missing":
      return node === undefined;
    case "contains":
      return node?.kind === "string" && node.value.includes(column.value);
    case "equals": {
      if (!node) return false;
      if (node.kind === "number") {
        if (!compiled.targetDecimal) return false;
        return compareNumberWithCompiled(node.rawValue ?? String(node.value), compiled) === 0;
      }
      if (node.kind === "string") return node.value === column.value;
      if (node.kind === "boolean") return (node.value ? "true" : "false") === column.value;
      if (node.kind === "null") return column.value === "null";
      const serialized = stringifyJsonNodeWithLimits(node, {
        maxCharacters: column.value.length + 1,
        maxNodes: tableCellNodeLimit,
      });
      if (serialized.nodeLimitExceeded) throw new RangeError("table-cell-limit");
      return serialized.complete && serialized.text === column.value;
    }
    case "greater":
      return (
        node?.kind === "number" &&
        compareNumberWithCompiled(node.rawValue ?? String(node.value), compiled) > 0
      );
    case "less":
      return (
        node?.kind === "number" &&
        compareNumberWithCompiled(node.rawValue ?? String(node.value), compiled) < 0
      );
  }
};

export const cellWithByteSizeForNode = (
  node: JsonNode | undefined,
): { cell: TableCell; textBytes: number } => {
  if (!node) return { cell: { kind: "missing", text: "" }, textBytes: 0 };
  if (node.kind === "null") {
    return { cell: { kind: "null", text: "null" }, textBytes: 4 };
  }
  if (node.kind === "boolean") {
    return node.value
      ? { cell: { kind: "boolean", text: "true" }, textBytes: 4 }
      : { cell: { kind: "boolean", text: "false" }, textBytes: 5 };
  }
  if (node.kind === "number") {
    const text =
      node.rawValue !== undefined
        ? node.rawValue
        : Number.isFinite(node.value)
          ? String(node.value)
          : "null";
    if (text.length > tableCellBytesLimit) {
      throw new RangeError("table-cell-limit");
    }
    return { cell: { kind: "number", text }, textBytes: text.length };
  }
  if (node.kind === "string") {
    if (
      node.stringifiedPreview ||
      (node.valueLength !== undefined && node.valueLength > node.value.length)
    ) {
      throw new TypeError(
        "Cannot serialize an incomplete JSON preview; load the full record first",
      );
    }
    const value = node.value;
    if (value.length > tableCellBytesLimit - 2) {
      throw new RangeError("table-cell-limit");
    }
    if (!nonPlainAsciiJsonPattern.test(value)) {
      return { cell: { kind: "string", text: value }, textBytes: value.length };
    }
    if (value.length <= safeCellStringLength) {
      return { cell: { kind: "string", text: value }, textBytes: utf8ByteLength(value) };
    }
    const serialized = stringifyJsonNodeWithLimits(node, {
      maxBytes: tableCellBytesLimit,
      maxNodes: tableCellNodeLimit,
    });
    if (!serialized.complete) throw new RangeError("table-cell-limit");
    return { cell: { kind: "string", text: value }, textBytes: utf8ByteLength(value) };
  }

  const serialized = stringifyJsonNodeWithLimits(node, {
    maxBytes: tableCellBytesLimit,
    maxNodes: tableCellNodeLimit,
  });
  if (!serialized.complete) throw new RangeError("table-cell-limit");
  return {
    cell: { kind: node.kind, text: serialized.text },
    textBytes: utf8ByteLength(serialized.text),
  };
};

export interface TableBatchProjection {
  rows: TableRow[];
  profiles: FieldProfile[];
  scanned: number;
  failed: number;
  bytesUsed: number;
}

export const projectTableRecordInto = (
  record: JsonlRecord,
  compiledColumns: readonly CompiledTableColumn[],
  profiles: FieldProfile[],
  rows: TableRow[],
  state: { scanned: number; failed: number; bytes: number },
  maxBytes: number,
  maxRows: number,
  resolvedNodesScratch: (JsonNode | undefined)[],
) => {
  state.scanned += 1;
  if (record.status === "failed") {
    state.failed += 1;
    return;
  }
  if (record.status !== "full") throw new Error("table-incomplete");

  const columnCount = compiledColumns.length;
  for (let index = 0; index < columnCount; index += 1) {
    const cellNode = resolveCellNode(record.node, compiledColumns[index]!.segments);
    resolvedNodesScratch[index] = cellNode;
    addFieldObservation(profiles[index]!, cellNode);
  }
  for (let index = 0; index < columnCount; index += 1) {
    if (!tableNodeMatchesCompiled(resolvedNodesScratch[index], compiledColumns[index]!)) {
      return;
    }
  }

  const cells: TableCell[] = [];
  let rowBytes = 64;
  for (let index = 0; index < columnCount; index += 1) {
    const { cell, textBytes } = cellWithByteSizeForNode(resolvedNodesScratch[index]);
    cells.push(cell);
    rowBytes += textBytes + 64;
  }
  state.bytes += rowBytes;
  if (state.bytes > maxBytes || rows.length >= maxRows) {
    throw new RangeError("table-result-limit");
  }
  rows.push({ recordId: record.id, lineNumber: record.lineNumber, cells });
};

const nativeResolveBail = Symbol("native-resolve-bail");

const resolveNativeCellValue = (
  root: NativeJsonValue,
  segments: readonly CompiledPathSegment[],
): NativeJsonValue | undefined | typeof nativeResolveBail => {
  let current: NativeJsonValue | undefined = root;
  let parentObj: { [key: string]: NativeJsonValue } | null = null;
  let parentArr: NativeJsonValue[] | null = null;
  let parentKey = "";
  let parentIdx = -1;
  let depth = 0;

  for (let index = 0; index < segments.length; index += 1) {
    if (typeof current === "string") {
      if (depth <= DEFAULT_MAX_DEPTH) {
        const expanded = tryExpandCanonicalStringLayer(current);
        if (expanded.expanded) {
          if (!expanded.native) {
            return nativeResolveBail;
          }
          current = expanded.value;
          if (parentArr !== null) {
            parentArr[parentIdx] = current;
          } else if (parentObj !== null) {
            if (parentKey === "__proto__") {
              Object.defineProperty(parentObj, parentKey, {
                configurable: true,
                enumerable: true,
                writable: true,
                value: current,
              });
            } else {
              parentObj[parentKey] = current;
            }
          }
        }
      }
    }
    if (current === null || typeof current !== "object") {
      return undefined;
    }
    if (depth >= DEFAULT_MAX_DEPTH) {
      return nativeResolveBail;
    }
    const segment = segments[index]!;
    if (Array.isArray(current)) {
      if (!segment.isIndex) return undefined;
      parentArr = current;
      parentObj = null;
      parentIdx = segment.index;
      current = current[segment.index];
    } else {
      if (segment.isIndex) return undefined;
      parentObj = current;
      parentArr = null;
      parentKey = segment.key;
      current = Object.hasOwn(current, segment.key) ? current[segment.key] : undefined;
    }
    depth += 1;
    if (current === undefined) {
      return undefined;
    }
  }

  if (typeof current === "string" && depth <= DEFAULT_MAX_DEPTH) {
    const expanded = tryExpandCanonicalStringLayer(current);
    if (expanded.expanded) {
      if (!expanded.native) {
        return nativeResolveBail;
      }
      current = expanded.value;
    }
  }
  return current;
};

const nativeValueKind = (value: NativeJsonValue | undefined): JsonNode["kind"] | "missing" => {
  if (value === undefined) return "missing";
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "object";
  }
};

const addNativeFieldObservation = (profile: FieldProfile, value: NativeJsonValue | undefined) => {
  profile.total += 1;
  if (value === undefined) {
    profile.counts.missing += 1;
    return;
  }
  profile.present += 1;
  if (value === null) {
    profile.counts.null += 1;
  } else if (typeof value === "string") {
    profile.counts.string += 1;
    if (value === "") {
      profile.counts.empty += 1;
    }
  } else if (typeof value === "number") {
    profile.counts.number += 1;
  } else if (typeof value === "boolean") {
    profile.counts.boolean += 1;
  } else if (Array.isArray(value)) {
    profile.counts.array += 1;
  } else {
    profile.counts.object += 1;
  }
};

const compareCanonicalNumberWithCompiled = (value: number, compiled: CompiledTableColumn) => {
  if (compiled.targetSafeInt !== null && Number.isInteger(value)) {
    return value === compiled.targetSafeInt ? 0 : value > compiled.targetSafeInt ? 1 : -1;
  }
  return compareDecimalParts(parseDecimalParts(String(value)), compiled.targetDecimal!);
};

const nativeValueMatchesCompiled = (
  value: NativeJsonValue | undefined,
  compiled: CompiledTableColumn,
): boolean | typeof nativeResolveBail => {
  const { column } = compiled;
  switch (column.operator) {
    case "any":
      return true;
    case "kind":
      return nativeValueKind(value) === column.value;
    case "empty":
      return value === "";
    case "missing":
      return value === undefined;
    case "contains":
      return typeof value === "string" && value.includes(column.value);
    case "equals": {
      if (value === undefined) return false;
      if (typeof value === "number") {
        if (!compiled.targetDecimal) return false;
        return compareCanonicalNumberWithCompiled(value, compiled) === 0;
      }
      if (typeof value === "string") return value === column.value;
      if (typeof value === "boolean") return (value ? "true" : "false") === column.value;
      if (value === null) return column.value === "null";
      return nativeResolveBail;
    }
    case "greater":
      return typeof value === "number" && compareCanonicalNumberWithCompiled(value, compiled) > 0;
    case "less":
      return typeof value === "number" && compareCanonicalNumberWithCompiled(value, compiled) < 0;
  }
};

/**
 * Projects a raw JSONL line directly from native JSON.parse without building a
 * full JsonNode AST when the line is canonical and matched cells are scalar.
 * Falls back to full lossless parsing whenever non-canonical numbers, syntax
 * errors, deep truncation, or matched container cells are encountered.
 */
export const projectTableLineFast = (
  line: string,
  lineNumber: number,
  parseLine: (line: string, lineNumber: number) => JsonlRecord,
  compiledColumns: readonly CompiledTableColumn[],
  profiles: FieldProfile[],
  rows: TableRow[],
  state: { scanned: number; failed: number; bytes: number },
  maxBytes: number,
  maxRows: number,
  resolvedNodesScratch: (JsonNode | undefined)[],
  nativeValuesScratch: (NativeJsonValue | undefined)[],
) => {
  const parsed = tryParseCanonicalJson(line);
  if (parsed === null) {
    projectTableRecordInto(
      parseLine(line, lineNumber),
      compiledColumns,
      profiles,
      rows,
      state,
      maxBytes,
      maxRows,
      resolvedNodesScratch,
    );
    return;
  }

  const root = parsed.value;
  const columnCount = compiledColumns.length;
  for (let index = 0; index < columnCount; index += 1) {
    const resolved = resolveNativeCellValue(root, compiledColumns[index]!.segments);
    if (resolved === nativeResolveBail) {
      projectTableRecordInto(
        parseLine(line, lineNumber),
        compiledColumns,
        profiles,
        rows,
        state,
        maxBytes,
        maxRows,
        resolvedNodesScratch,
      );
      return;
    }
    nativeValuesScratch[index] = resolved;
  }

  let matched = true;
  for (let index = 0; index < columnCount; index += 1) {
    const match = nativeValueMatchesCompiled(nativeValuesScratch[index], compiledColumns[index]!);
    if (match === nativeResolveBail) {
      projectTableRecordInto(
        parseLine(line, lineNumber),
        compiledColumns,
        profiles,
        rows,
        state,
        maxBytes,
        maxRows,
        resolvedNodesScratch,
      );
      return;
    }
    if (!match) {
      matched = false;
      break;
    }
  }

  if (matched) {
    for (let index = 0; index < columnCount; index += 1) {
      const value = nativeValuesScratch[index];
      if (value !== null && value !== undefined && typeof value === "object") {
        projectTableRecordInto(
          parseLine(line, lineNumber),
          compiledColumns,
          profiles,
          rows,
          state,
          maxBytes,
          maxRows,
          resolvedNodesScratch,
        );
        return;
      }
      if (
        typeof value === "string" &&
        value.length > safeCellStringLength &&
        value.length <= tableCellBytesLimit - 2 &&
        nonPlainAsciiJsonPattern.test(value)
      ) {
        projectTableRecordInto(
          parseLine(line, lineNumber),
          compiledColumns,
          profiles,
          rows,
          state,
          maxBytes,
          maxRows,
          resolvedNodesScratch,
        );
        return;
      }
    }
  }

  state.scanned += 1;
  for (let index = 0; index < columnCount; index += 1) {
    addNativeFieldObservation(profiles[index]!, nativeValuesScratch[index]);
  }
  if (!matched) {
    return;
  }

  const cells: TableCell[] = [];
  let rowBytes = 64;
  for (let index = 0; index < columnCount; index += 1) {
    const value = nativeValuesScratch[index];
    if (value === undefined) {
      cells.push({ kind: "missing", text: "" });
      rowBytes += 64;
    } else if (value === null) {
      cells.push({ kind: "null", text: "null" });
      rowBytes += 68;
    } else if (typeof value === "boolean") {
      cells.push({ kind: "boolean", text: value ? "true" : "false" });
      rowBytes += value ? 68 : 69;
    } else if (typeof value === "number") {
      const text = String(value);
      cells.push({ kind: "number", text });
      rowBytes += text.length + 64;
    } else if (typeof value === "string") {
      if (value.length > tableCellBytesLimit - 2) {
        throw new RangeError("table-cell-limit");
      }
      const textBytes = nonPlainAsciiJsonPattern.test(value) ? utf8ByteLength(value) : value.length;
      cells.push({ kind: "string", text: value });
      rowBytes += textBytes + 64;
    }
  }
  state.bytes += rowBytes;
  if (state.bytes > maxBytes || rows.length >= maxRows) {
    throw new RangeError("table-result-limit");
  }
  rows.push({ recordId: `record-${lineNumber}`, lineNumber, cells });
};

export const createEmptyTableProfiles = (columnCount: number): FieldProfile[] =>
  Array.from({ length: columnCount }, createFieldProfile);

export const mergeFieldProfiles = (target: FieldProfile[], addition: readonly FieldProfile[]) => {
  for (let index = 0; index < target.length; index += 1) {
    const dst = target[index]!;
    const src = addition[index]!;
    dst.total += src.total;
    dst.present += src.present;
    dst.counts.missing += src.counts.missing;
    dst.counts.empty += src.counts.empty;
    dst.counts.null += src.counts.null;
    dst.counts.string += src.counts.string;
    dst.counts.number += src.counts.number;
    dst.counts.boolean += src.counts.boolean;
    dst.counts.object += src.counts.object;
    dst.counts.array += src.counts.array;
  }
};

export const scanTableLinesFromFile = async (
  file: File,
  sortedLineNumbers: Int32Array,
  parseLine: (line: string, lineNumber: number) => JsonlRecord,
  columns: readonly TableColumn[],
  maxBytes: number,
  maxRows: number,
  onProgress?: (scanned: number) => void,
  signal?: AbortSignal,
): Promise<TableBatchProjection> => {
  const compiledColumns = compileTableColumns(columns);
  const profiles = createEmptyTableProfiles(compiledColumns.length);
  const rows: TableRow[] = [];
  const state = { scanned: 0, failed: 0, bytes: 0 };
  const scratch: (JsonNode | undefined)[] = [];
  const nativeScratch: (NativeJsonValue | undefined)[] = [];
  let lastProgressAt = performance.now();

  try {
    await streamJsonlSelectedLines(
      file,
      sortedLineNumbers,
      (lineNumber, line) => {
        projectTableLineFast(
          line,
          lineNumber,
          parseLine,
          compiledColumns,
          profiles,
          rows,
          state,
          maxBytes,
          maxRows,
          scratch,
          nativeScratch,
        );
      },
      {
        signal,
        maxLineBytes: tableRecordBytesLimit,
        onChunk: onProgress
          ? () => {
              const now = performance.now();
              if (now - lastProgressAt >= 80) {
                lastProgressAt = now;
                onProgress(state.scanned);
              }
            }
          : undefined,
      },
    );
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof SourceReadLimitError) {
      throw new RangeError("table-record-limit");
    }
    throw error;
  }

  return {
    rows,
    profiles,
    scanned: state.scanned,
    failed: state.failed,
    bytesUsed: state.bytes,
  };
};
