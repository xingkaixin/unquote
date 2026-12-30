import { SourceReadLimitError } from "./local-file-reader";
import type { JsonlRecord, ParseResult } from "@unquote/core";
import { stringifyJsonNodeWithLimits } from "@unquote/core";
import {
  copyBytesLimit,
  copyRecordLimit,
  isCopyRecordCountAboveThreshold,
  isCopyTextAboveThreshold,
  normalizedByteLimit,
  utf8ByteLengthWithin,
} from "./copy-limits";
import {
  copyNodeFor,
  exportBytesLimit,
  ExportSizeLimitError,
  formatExportRecordBody,
  type ExportOutputFormat,
} from "./record-export-core";
import { yieldToMain } from "./yield-controller";

export {
  copyBytesLimit,
  copyRecordLimit,
  exportBytesLimit,
  ExportSizeLimitError,
  isCopyRecordCountAboveThreshold,
  isCopyTextAboveThreshold,
  yieldToMain,
};

const copySliceMs = 8;

const maxCopyBatchSize = 64;

const copyBatchRecoveryThreshold = 8;

class CopyPayloadWriter {
  private readonly chunks: string[] = [];
  private byteLength = 0;
  private exceeded = false;
  readonly byteLimit: number;

  constructor(byteLimit: number) {
    this.byteLimit = normalizedByteLimit(byteLimit);
  }

  get remainingBytes() {
    return Math.max(0, this.byteLimit - this.byteLength);
  }

  append(value: string) {
    if (this.exceeded) {
      return false;
    }
    const addedBytes = utf8ByteLengthWithin(value, this.remainingBytes);
    if (addedBytes === null) {
      this.exceeded = true;
      return false;
    }
    this.chunks.push(value);
    this.byteLength += addedBytes;
    return true;
  }

  finish() {
    return this.exceeded ? null : this.chunks.join("");
  }
}

const boundedRecordText = (record: JsonlRecord, indent: number, maxBytes: number) =>
  stringifyJsonNodeWithLimits(copyNodeFor(record), { maxBytes }, { indent });

const appendRecord = (writer: CopyPayloadWriter, record: JsonlRecord, indent: number) => {
  const serialized = boundedRecordText(record, indent, writer.remainingBytes);
  return serialized.complete && writer.append(serialized.text);
};

const appendIndentedRecord = (writer: CopyPayloadWriter, record: JsonlRecord) => {
  const serialized = boundedRecordText(record, 2, writer.remainingBytes);
  if (!serialized.complete || !writer.append("  ")) {
    return false;
  }

  let start = 0;
  while (start < serialized.text.length) {
    const newline = serialized.text.indexOf("\n", start);
    if (newline < 0) {
      return writer.append(serialized.text.slice(start));
    }
    if (!writer.append(serialized.text.slice(start, newline)) || !writer.append("\n  ")) {
      return false;
    }
    start = newline + 1;
  }
  return true;
};

export const formatResolvedRecordsForCopy = async (
  records: JsonlRecord[],
  format: ExportOutputFormat,
  resolve: (records: JsonlRecord[]) => Promise<JsonlRecord[]>,
  signal: AbortSignal,
  byteLimit = copyBytesLimit,
): Promise<string | null> => {
  if (isCopyRecordCountAboveThreshold(records.length)) {
    return null;
  }
  const writer = new CopyPayloadWriter(byteLimit);
  if (format === "array" && !writer.append(records.length ? "[\n" : "[]")) {
    return null;
  }
  let batch: JsonlRecord[] = [];
  let batchStart = 0;
  let batchSize = format === "json" ? 1 : maxCopyBatchSize;
  let cleanStreak = 0;
  let yieldAt = performance.now() + copySliceMs;
  for (let index = 0; index < records.length; index += 1) {
    signal.throwIfAborted();
    if (index >= batchStart + batch.length) {
      batchStart = index;
      let overflowed = false;
      while (true) {
        const candidates = records.slice(index, index + batchSize);
        try {
          const resolved = await resolve(candidates);
          batch = candidates.map((record, offset) => resolved[offset] ?? record);
          if (overflowed) {
            cleanStreak = 0;
          } else if (format !== "json" && batchSize < maxCopyBatchSize) {
            cleanStreak += 1;
            const requiredStreak = batchSize < copyBatchRecoveryThreshold ? 1 : 2;
            if (cleanStreak >= requiredStreak) {
              batchSize = Math.min(maxCopyBatchSize, batchSize * 2);
              cleanStreak = 0;
            }
          }
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (!(error instanceof SourceReadLimitError) || candidates.length === 1) throw error;
          batchSize = Math.max(1, Math.floor(candidates.length / 2));
          overflowed = true;
          cleanStreak = 0;
        }
      }
    }
    signal.throwIfAborted();
    const record = batch[index - batchStart];
    if (!record) {
      return null;
    }
    const separator = format === "array" ? ",\n" : "\n";
    if (index > 0 && !writer.append(separator)) {
      return null;
    }
    const appended =
      format === "array"
        ? appendIndentedRecord(writer, record)
        : appendRecord(writer, record, format === "json" ? 2 : 0);
    if (!appended) {
      return null;
    }
    if (performance.now() >= yieldAt) {
      await yieldToMain();
      signal.throwIfAborted();
      yieldAt = performance.now() + copySliceMs;
    }
    if (format === "json") {
      break;
    }
  }
  if (format === "array" && records.length && !writer.append("\n]")) {
    return null;
  }
  if (format === "json" && !records.length && !writer.append("null")) {
    return null;
  }
  return writer.finish();
};

class CopyLimitExceededSignal extends Error {
  constructor() {
    super("Copy byte limit exceeded");
  }
}

export const formatStreamedRecordsForCopy = async (
  records: JsonlRecord[],
  format: ExportOutputFormat,
  stream: (
    lineNumbers: ReadonlySet<number>,
    onRecord: (record: JsonlRecord) => void | Promise<void>,
    signal: AbortSignal,
    maxBytes?: number,
    maxLineBytes?: number,
  ) => Promise<void>,
  signal: AbortSignal,
  byteLimit = copyBytesLimit,
): Promise<string | null> => {
  if (isCopyRecordCountAboveThreshold(records.length)) {
    return null;
  }
  const writer = new CopyPayloadWriter(byteLimit);
  if (format === "array" && !writer.append(records.length ? "[\n" : "[]")) {
    return null;
  }
  if (records.length === 0) {
    if (format === "json" && !writer.append("null")) {
      return null;
    }
    return writer.finish();
  }

  let index = 0;
  let yieldAt = performance.now() + copySliceMs;
  const targetRecords = format === "json" ? records.slice(0, 1) : records;
  const lineNumbers = new Set(targetRecords.map((record) => record.lineNumber));
  try {
    await stream(
      lineNumbers,
      async (record) => {
        signal.throwIfAborted();
        if (format === "json" && index > 0) {
          return;
        }
        const expected = targetRecords[index];
        if (!expected || record.lineNumber !== expected.lineNumber) {
          throw new TypeError(
            `Expected record line ${expected?.lineNumber ?? "none"}, received ${record.lineNumber}`,
          );
        }
        const separator = format === "array" ? ",\n" : "\n";
        if (index > 0 && !writer.append(separator)) {
          throw new CopyLimitExceededSignal();
        }
        const appended =
          format === "array"
            ? appendIndentedRecord(writer, record)
            : appendRecord(writer, record, format === "json" ? 2 : 0);
        if (!appended) {
          throw new CopyLimitExceededSignal();
        }
        index += 1;
        if (format === "json") {
          return;
        }
        if (performance.now() >= yieldAt) {
          await yieldToMain();
          signal.throwIfAborted();
          yieldAt = performance.now() + copySliceMs;
        }
      },
      signal,
      undefined,
      normalizedByteLimit(byteLimit),
    );
  } catch (error) {
    if (error instanceof CopyLimitExceededSignal) {
      return null;
    }
    throw error;
  }
  signal.throwIfAborted();
  if (format !== "json" && index < records.length) {
    throw new TypeError(`Record line ${records[index]!.lineNumber} was not found`);
  }
  if (format === "array" && records.length && !writer.append("\n]")) {
    return null;
  }
  return writer.finish();
};

export const exportChunkSize = 200;

/**
 * Serializes records one at a time so a caller can release each Full Record as
 * soon as its text exists. `bodyFor` is separate from `addBody` because the
 * streaming export reads the file in line order but writes in the caller's
 * record order.
 */
export interface ExportPartsBuilder {
  bodyFor: (record: JsonlRecord) => string;
  addBody: (body: string) => void;
  finish: () => BlobPart[];
}

const createExportPartsBuilder = (
  format: ExportOutputFormat,
  byteLimit: number,
): ExportPartsBuilder => {
  const parts: BlobPart[] = [];
  let remainingBytes = normalizedByteLimit(byteLimit);
  let count = 0;
  let lastBodyText: string | null = null;
  let lastBodyBytes = 0;

  const requireBytes = (value: string) => {
    const bytes = utf8ByteLengthWithin(value, remainingBytes);
    if (bytes === null) {
      throw new ExportSizeLimitError();
    }
    return bytes;
  };
  const append = (value: string, knownBytes?: number) => {
    const bytes =
      knownBytes !== undefined
        ? knownBytes <= remainingBytes
          ? knownBytes
          : (() => {
              throw new ExportSizeLimitError();
            })()
        : requireBytes(value);
    remainingBytes -= bytes;
    if (value) {
      parts.push(value);
    }
  };
  return {
    bodyFor(record) {
      const result = formatExportRecordBody(record, format, remainingBytes);
      lastBodyText = result.text;
      lastBodyBytes = result.byteLength;
      return result.text;
    },
    addBody(body) {
      if (format === "json" && count > 0) {
        lastBodyText = null;
        return;
      }
      const prefix = format === "array" ? (count === 0 ? "[\n" : ",\n") : count > 0 ? "\n" : "";
      append(prefix, prefix.length);
      if (body === lastBodyText) {
        const knownBytes = lastBodyBytes;
        lastBodyText = null;
        append(body, knownBytes);
      } else {
        lastBodyText = null;
        append(body);
      }
      count += 1;
    },
    finish() {
      const suffix =
        format === "array"
          ? count === 0
            ? "[]"
            : "\n]"
          : format === "json" && count === 0
            ? "null"
            : "";
      requireBytes(suffix);
      return suffix ? [...parts, suffix] : parts;
    },
  };
};

export const createJsonlPartsBuilder = (byteLimit = exportBytesLimit): ExportPartsBuilder =>
  createExportPartsBuilder("jsonl", byteLimit);

export const createJsonPartsBuilder = (
  format: ParseResult["format"],
  byteLimit = exportBytesLimit,
): ExportPartsBuilder => createExportPartsBuilder(format === "json" ? "json" : "array", byteLimit);

// Chunked with main-thread yields so an "Exporting…" toast stays responsive.
export const addRecordBodiesToBuilder = async (
  builder: ExportPartsBuilder,
  records: JsonlRecord[],
  bodyFor: (record: JsonlRecord) => string,
  signal?: AbortSignal,
): Promise<BlobPart[]> => {
  signal?.throwIfAborted();
  for (let index = 0; index < records.length; index += 1) {
    builder.addBody(bodyFor(records[index]!));
    if (index > 0 && index % exportChunkSize === 0) {
      await yieldToMain();
      signal?.throwIfAborted();
    }
  }
  signal?.throwIfAborted();
  return builder.finish();
};

export const addRecordsToBuilder = (
  builder: ExportPartsBuilder,
  records: JsonlRecord[],
  signal?: AbortSignal,
): Promise<BlobPart[]> => addRecordBodiesToBuilder(builder, records, builder.bodyFor, signal);

export const downloadBlob = (parts: BlobPart[], filename: string, type: string) => {
  const blob = new Blob(parts, { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  // Firefox and WebKit acquire Blob downloads asynchronously after the click.
  setTimeout(() => {
    anchor.remove();
    URL.revokeObjectURL(url);
  }, 0);
};

export const createExportFilename = (extension: "json" | "jsonl") => {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `unquote-visible-${timestamp}.${extension}`;
};
