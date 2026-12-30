import { parseJsonlRecordLine, stringifyJsonNode } from "@unquote/core";
import type { JsonNode, JsonlRecord } from "@unquote/core";
import { normalizedByteLimit } from "./copy-limits";
import { readFileText, readJsonlLinesByNumber, streamJsonlLineBatches } from "./local-file-reader";
import { createLocalFileSearch } from "./local-file-search";
import {
  exportSelectedLinesFromFile,
  ExportSizeLimitError,
  type ExportOutputFormat,
} from "./record-export-core";
import { createRecordParser } from "./record-parser";
import type { SearchOptions, SearchResultSet } from "./record-search";
import {
  compileTableColumns,
  createEmptyTableProfiles,
  mergeFieldProfiles,
  projectTableRecordInto,
  scanTableLinesFromFile,
  tableBytesLimit,
  tableRowLimit,
  type TableColumn,
  type TableResult,
  type TableRow,
} from "./record-table-core";

export { readFileHead } from "./local-file-reader";

export type { SearchMatch, SearchOptions } from "./record-search";

export interface LocalFileAccess {
  readonly name: string;
  readonly size: number;
  dispose: () => void;
  getFile: () => File;
  readText: (onProgress: (progress: number) => void, signal?: AbortSignal) => Promise<string>;
  readRecords: (
    lineNumbers: ReadonlySet<number>,
    signal?: AbortSignal,
  ) => Promise<Map<number, JsonlRecord>>;
  resolveRecords: (
    records: JsonlRecord[],
    signal?: AbortSignal,
    maxBytes?: number,
  ) => Promise<JsonlRecord[]>;
  streamRecords: (
    lineNumbers: ReadonlySet<number>,
    onRecord: (record: JsonlRecord) => void | Promise<void>,
    signal?: AbortSignal,
    maxBytes?: number,
    maxLineBytes?: number,
  ) => Promise<void>;
  exportRecords?: (
    lineNumbers: ReadonlySet<number>,
    format: ExportOutputFormat,
    byteLimit: number,
    signal: AbortSignal,
    expectedLineNumbers?: readonly number[],
  ) => Promise<BlobPart[]>;
  scanTable?: (
    records: readonly JsonlRecord[],
    columns: readonly TableColumn[],
    signal: AbortSignal,
    onProgress: (count: number) => void,
  ) => Promise<TableResult>;
  readRecordText: (record: JsonlRecord, signal?: AbortSignal) => Promise<string>;
  readRecordTextByLine: (lineNumber: number, signal?: AbortSignal) => Promise<string>;
  search: (
    query: string,
    options: SearchOptions,
    signal: AbortSignal,
    windowIndexes?: ArrayLike<number>,
  ) => Promise<SearchResultSet | null>;
}

const streamBatchMaxLines = 256;

const streamBatchMaxBytes = 256 * 1024;

const formatRecordText = (record: JsonlRecord) =>
  record.status === "failed" ? record.rawLine : stringifyJsonNode(record.node);

const toSortedInt32Array = (lineNumbers: ReadonlySet<number>): Int32Array => {
  const result = new Int32Array(lineNumbers.size);
  let index = 0;
  let sorted = true;
  let prev = -1;
  for (const lineNumber of lineNumbers) {
    result[index] = lineNumber;
    if (lineNumber < prev) {
      sorted = false;
    }
    prev = lineNumber;
    index += 1;
  }
  if (!sorted) {
    result.sort();
  }
  return result;
};

export const createLocalFileAccess = (file: File): LocalFileAccess => {
  const recordParser = createRecordParser();
  const readRecords: LocalFileAccess["readRecords"] = async (lineNumbers, signal) => {
    signal?.throwIfAborted();
    const lines = await readJsonlLinesByNumber(file, new Set(lineNumbers), signal);
    return recordParser.parse(lines, signal);
  };
  return {
    name: file.name,
    size: file.size,
    dispose: () => recordParser.dispose(),
    getFile: () => file,
    readText: (onProgress, signal) => readFileText(file, onProgress, signal),
    readRecords,
    resolveRecords: async (records, signal, maxBytes) => {
      signal?.throwIfAborted();
      const incomplete = records.filter(
        (record) =>
          record.status === "preview" || (record.status === "failed" && record.rawLineTruncated),
      );
      if (!incomplete.length) return records;
      const lines = await readJsonlLinesByNumber(
        file,
        new Set(incomplete.map((record) => record.lineNumber)),
        signal,
        maxBytes,
      );
      const resolved = await recordParser.parse(lines, signal);
      return records.map((record) => {
        if (record.status !== "preview" && !(record.status === "failed" && record.rawLineTruncated))
          return record;
        const full = resolved.get(record.lineNumber);
        if (!full) {
          throw new Error(`Record line ${record.lineNumber} was not found`);
        }
        return full;
      });
    },
    streamRecords: async (lineNumbers, onRecord, signal, maxBytes, maxLineBytes) => {
      signal?.throwIfAborted();
      if (lineNumbers.size === 0) return;
      await streamJsonlLineBatches(
        file,
        lineNumbers,
        async (batch) => {
          signal?.throwIfAborted();
          const records = await recordParser.parse(batch, signal);
          signal?.throwIfAborted();
          for (const lineNumber of batch.keys()) {
            const record = records.get(lineNumber);
            if (!record) throw new Error(`Record line ${lineNumber} was not found`);
            await onRecord(record);
            signal?.throwIfAborted();
          }
        },
        {
          signal,
          maxBytes,
          maxLineBytes,
          batchMaxLines: streamBatchMaxLines,
          batchMaxBytes: streamBatchMaxBytes,
        },
      );
      signal?.throwIfAborted();
    },
    exportRecords: async (lineNumbers, format, byteLimit, signal, expectedLineNumbers) => {
      signal.throwIfAborted();
      const limit = normalizedByteLimit(byteLimit);

      if (lineNumbers.size === 0) {
        const empty = format === "array" ? "[]" : format === "json" ? "null" : "";
        if (empty.length > limit) {
          throw new ExportSizeLimitError();
        }
        return empty ? [empty] : [];
      }

      const sortedLines = toSortedInt32Array(lineNumbers);
      const expected = expectedLineNumbers ? Int32Array.from(expectedLineNumbers) : null;

      if (typeof Worker !== "undefined") {
        const workerResult = await recordParser.exportFile(
          file,
          sortedLines,
          format,
          limit,
          expected,
          signal,
        );
        signal.throwIfAborted();
        if (workerResult !== null) {
          return workerResult.chunks;
        }
      }

      const fallback = await exportSelectedLinesFromFile(
        file,
        sortedLines,
        parseJsonlRecordLine,
        format,
        limit,
        expected,
        signal,
      );
      signal.throwIfAborted();
      return fallback.chunks;
    },
    scanTable: async (records, columns, signal, onProgress) => {
      signal.throwIfAborted();
      const compiledColumns = compileTableColumns(columns);
      const result: TableResult = {
        columns: columns.map((column) => ({ ...column })),
        rows: [],
        profiles: createEmptyTableProfiles(compiledColumns.length),
        scanned: 0,
        failed: 0,
      };
      if (records.length === 0) {
        return result;
      }

      const previewLineList: number[] = [];
      for (let index = 0; index < records.length; index += 1) {
        const record = records[index]!;
        if (record.status === "preview") {
          previewLineList.push(record.lineNumber);
        }
      }

      const mergeProjectedRows = (
        workerRows: readonly TableRow[],
        workerProfiles: readonly TableResult["profiles"][number][],
        workerScanned: number,
        workerFailed: number,
        workerBytes: number,
      ) => {
        if (workerScanned !== previewLineList.length) {
          throw new Error("table-incomplete");
        }
        if (previewLineList.length === records.length) {
          result.rows = [...workerRows];
          result.profiles = [...workerProfiles];
          result.scanned = workerScanned;
          result.failed = workerFailed;
          onProgress(result.scanned);
          return result;
        }

        mergeFieldProfiles(result.profiles, workerProfiles);
        const state = { scanned: workerScanned, failed: workerFailed, bytes: workerBytes };
        const scratch: (JsonNode | undefined)[] = [];
        let rowIdx = 0;
        for (let index = 0; index < records.length; index += 1) {
          const candidate = records[index]!;
          if (candidate.status === "preview") {
            if (
              rowIdx < workerRows.length &&
              workerRows[rowIdx]!.lineNumber === candidate.lineNumber
            ) {
              result.rows.push(workerRows[rowIdx]!);
              rowIdx += 1;
            }
          } else {
            projectTableRecordInto(
              candidate,
              compiledColumns,
              result.profiles,
              result.rows,
              state,
              tableBytesLimit,
              tableRowLimit,
              scratch,
            );
          }
        }
        if (state.bytes > tableBytesLimit || result.rows.length > tableRowLimit) {
          throw new RangeError("table-result-limit");
        }
        result.scanned = state.scanned;
        result.failed = state.failed;
        onProgress(result.scanned);
        return result;
      };

      if (previewLineList.length === 0) {
        return mergeProjectedRows([], createEmptyTableProfiles(compiledColumns.length), 0, 0, 0);
      }

      const sortedPreviewLines = Int32Array.from(previewLineList);
      if (typeof Worker !== "undefined") {
        const workerProjection = await recordParser.scanTableFile(
          file,
          sortedPreviewLines,
          columns,
          tableBytesLimit,
          tableRowLimit,
          onProgress,
          signal,
        );
        signal.throwIfAborted();
        if (workerProjection !== null) {
          return mergeProjectedRows(
            workerProjection.rows,
            workerProjection.profiles,
            workerProjection.scanned,
            workerProjection.failed,
            workerProjection.bytesUsed,
          );
        }
      }

      const fallback = await scanTableLinesFromFile(
        file,
        sortedPreviewLines,
        parseJsonlRecordLine,
        columns,
        tableBytesLimit,
        tableRowLimit,
        onProgress,
        signal,
      );
      signal.throwIfAborted();
      return mergeProjectedRows(
        fallback.rows,
        fallback.profiles,
        fallback.scanned,
        fallback.failed,
        fallback.bytesUsed,
      );
    },
    readRecordText: async (record, signal) => {
      const resolved = (await readRecords(new Set([record.lineNumber]), signal)).get(
        record.lineNumber,
      );
      if (!resolved) {
        throw new Error(`Record line ${record.lineNumber} was not found`);
      }
      return formatRecordText(resolved);
    },
    readRecordTextByLine: async (lineNumber, signal) => {
      const line = (await readJsonlLinesByNumber(file, new Set([lineNumber]), signal)).get(
        lineNumber,
      );
      if (line === undefined) {
        throw new Error(`Record line ${lineNumber} was not found`);
      }
      return line;
    },
    search: createLocalFileSearch(file),
  };
};
