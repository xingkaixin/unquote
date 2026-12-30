import type { JsonNode, JsonlRecord } from "@unquote/core";
import { DEFAULT_MAX_DEPTH, isPreviewRecord, stringifyJsonNodeWithLimits } from "@unquote/core";
import { tryParseCanonicalExpandedJson } from "@unquote/core/ingestion";
import { utf8ByteLengthWithin } from "./copy-limits";
import { streamJsonlSelectedLines } from "./local-file-reader";

export type ExportOutputFormat = "json" | "jsonl" | "array";

export const exportBytesLimit = 64 * 1024 * 1024;

export class ExportSizeLimitError extends Error {
  constructor() {
    super("Export exceeds the byte limit");
  }
}

export const copyNodeFor = (record: JsonlRecord): JsonNode => {
  if (isPreviewRecord(record) || (record.status === "failed" && record.rawLineTruncated)) {
    throw new TypeError("Cannot export a preview record; load the full record first");
  }
  if (record.status !== "failed") {
    return record.node;
  }

  return {
    kind: "object",
    children: {
      lineNumber: { kind: "number", value: record.lineNumber },
      error: { kind: "string", value: record.error },
      line: { kind: "number", value: record.errorMeta.line },
      column: { kind: "number", value: record.errorMeta.column },
      rawLine: { kind: "string", value: record.rawLine },
      context: { kind: "string", value: record.errorMeta.context },
      summary: { kind: "string", value: record.summary },
    },
  };
};

const formatIndentedBody = (rawText: string, remainingBytes: number) => {
  let indentationBytes = 2;
  for (
    let newline = rawText.indexOf("\n");
    newline >= 0;
    newline = rawText.indexOf("\n", newline + 1)
  ) {
    indentationBytes += 2;
  }
  if (indentationBytes > remainingBytes) {
    throw new ExportSizeLimitError();
  }
  const textBytes = utf8ByteLengthWithin(rawText, remainingBytes - indentationBytes);
  if (textBytes === null) {
    throw new ExportSizeLimitError();
  }
  return {
    text: `  ${rawText.replace(/\n/g, "\n  ")}`,
    byteLength: textBytes + indentationBytes,
  };
};

export const formatExportRecordBody = (
  record: JsonlRecord,
  format: ExportOutputFormat,
  remainingBytes: number,
): { text: string; byteLength: number } => {
  const serialized = stringifyJsonNodeWithLimits(
    copyNodeFor(record),
    { maxBytes: remainingBytes },
    { indent: format === "jsonl" ? 0 : 2 },
  );
  if (!serialized.complete) {
    throw new ExportSizeLimitError();
  }
  if (format !== "array") {
    const byteLength = utf8ByteLengthWithin(serialized.text, remainingBytes);
    if (byteLength === null) {
      throw new ExportSizeLimitError();
    }
    return { text: serialized.text, byteLength };
  }
  return formatIndentedBody(serialized.text, remainingBytes);
};

// Below these thresholds, native JSON.parse + in-place stringified expansion +
// JSON.stringify cannot allocate past the export budget and avoids building
// intermediate JsonNode trees for canonical records.
const fastExportMaxLineChars = 256 * 1024;

const fastExportMinRemainingBytes = 64 * 1024;

const formatExportLineFast = (
  line: string,
  lineNumber: number,
  parseLine: (line: string, lineNumber: number) => JsonlRecord,
  format: ExportOutputFormat,
  remainingBytes: number,
): { text: string; byteLength: number } => {
  if (remainingBytes >= fastExportMinRemainingBytes && line.length <= fastExportMaxLineChars) {
    const canonical = tryParseCanonicalExpandedJson(line, DEFAULT_MAX_DEPTH);
    if (canonical !== null) {
      const rawText =
        format === "jsonl"
          ? JSON.stringify(canonical.value)
          : JSON.stringify(canonical.value, null, 2);
      if (format !== "array") {
        const byteLength = utf8ByteLengthWithin(rawText, remainingBytes);
        if (byteLength === null) {
          throw new ExportSizeLimitError();
        }
        return { text: rawText, byteLength };
      }
      return formatIndentedBody(rawText, remainingBytes);
    }
  }
  return formatExportRecordBody(parseLine(line, lineNumber), format, remainingBytes);
};

const exportChunkFlushChars = 256 * 1024;

export interface ExportFileResult {
  chunks: Uint8Array<ArrayBuffer>[];
  exportedCount: number;
  bytesWritten: number;
}

export const exportSelectedLinesFromFile = async (
  file: File,
  sortedLineNumbers: Int32Array,
  parseLine: (line: string, lineNumber: number) => JsonlRecord,
  format: ExportOutputFormat,
  byteLimit: number,
  expectedLineNumbers: Int32Array | null,
  signal?: AbortSignal,
  onHeartbeat?: () => void,
): Promise<ExportFileResult> => {
  const encoder = new TextEncoder();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let remaining = byteLimit;
  let bytesWritten = 0;
  let exportedCount = 0;
  let first = true;
  let buffer = "";
  let lastHeartbeat = performance.now();

  const flush = () => {
    if (buffer.length > 0) {
      chunks.push(encoder.encode(buffer));
      buffer = "";
    }
  };

  await streamJsonlSelectedLines(
    file,
    sortedLineNumbers,
    (lineNumber, line) => {
      if (expectedLineNumbers) {
        const expectedLine = expectedLineNumbers[exportedCount];
        if (lineNumber !== expectedLine) {
          throw new TypeError(
            `Expected record line ${expectedLine ?? "none"}, received ${lineNumber}`,
          );
        }
      }
      exportedCount += 1;
      if (format === "json" && !first) {
        return;
      }
      const prefix = format === "array" ? (first ? "[\n" : ",\n") : first ? "" : "\n";
      if (prefix.length > remaining) {
        throw new ExportSizeLimitError();
      }
      remaining -= prefix.length;
      bytesWritten += prefix.length;
      const { text, byteLength } = formatExportLineFast(
        line,
        lineNumber,
        parseLine,
        format,
        remaining,
      );
      remaining -= byteLength;
      bytesWritten += byteLength;
      buffer += prefix;
      buffer += text;
      first = false;
      if (buffer.length >= exportChunkFlushChars) {
        flush();
      }
    },
    {
      signal,
      onChunk: onHeartbeat
        ? () => {
            const now = performance.now();
            if (now - lastHeartbeat >= 500) {
              lastHeartbeat = now;
              onHeartbeat();
            }
          }
        : undefined,
    },
  );

  if (expectedLineNumbers && exportedCount < expectedLineNumbers.length) {
    throw new TypeError(`Record line ${expectedLineNumbers[exportedCount]} was not found`);
  }

  const suffix =
    format === "array"
      ? exportedCount === 0
        ? "[]"
        : "\n]"
      : format === "json" && exportedCount === 0
        ? "null"
        : "";
  if (suffix.length > remaining) {
    throw new ExportSizeLimitError();
  }
  if (suffix) {
    buffer += suffix;
    bytesWritten += suffix.length;
  }
  flush();

  return { chunks, exportedCount, bytesWritten };
};
