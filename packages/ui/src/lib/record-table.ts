import type { JsonNode, JsonlRecord } from "@unquote/core";
import { SourceReadLimitError } from "./local-file-reader";
import type { PublishedSourceRevision } from "./published-source";
import {
  compareTableNumbers,
  compileTableColumns,
  createEmptyTableProfiles,
  projectTableRecordInto,
  tableBytesLimit,
  tableRecordBytesLimit,
  tableRowLimit,
  type TableCell,
  type TableColumn,
  type TableOperator,
  type TableResult,
  type TableRow,
} from "./record-table-core";
import { createYieldController } from "./yield-controller";

export { compareTableNumbers, tableBytesLimit, tableRowLimit };

export type { TableCell, TableColumn, TableOperator, TableResult, TableRow };

const isAscendingByLineNumber = (records: readonly JsonlRecord[]) => {
  for (let index = 1; index < records.length; index += 1) {
    if (records[index]!.lineNumber <= records[index - 1]!.lineNumber) {
      return false;
    }
  }
  return true;
};

export const scanRecordTable = async (
  source: PublishedSourceRevision,
  records: JsonlRecord[],
  columns: TableColumn[],
  signal: AbortSignal,
  onProgress: (count: number) => void,
): Promise<TableResult> => {
  if (source.kind === "local-file" && source.access.scanTable && isAscendingByLineNumber(records)) {
    return source.access.scanTable(records, columns, signal, onProgress);
  }

  const compiledColumns = compileTableColumns(columns);
  const result: TableResult = {
    columns: columns.map((column) => ({ ...column })),
    rows: [],
    profiles: createEmptyTableProfiles(compiledColumns.length),
    scanned: 0,
    failed: 0,
  };
  const state = { scanned: 0, failed: 0, bytes: 0 };
  const scratch: (JsonNode | undefined)[] = [];
  const yielder = createYieldController();
  let batchSize = 64;
  for (let offset = 0; offset < records.length;) {
    signal.throwIfAborted();
    const batch = records.slice(offset, offset + batchSize);
    const previews = batch.filter((record) => record.status === "preview");
    let resolved: JsonlRecord[] = [];
    if (previews.length && source.kind === "local-file") {
      try {
        resolved = await source.access.resolveRecords(previews, signal, tableRecordBytesLimit);
      } catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof SourceReadLimitError)) throw error;
        if (batch.length === 1) throw new RangeError("table-record-limit");
        batchSize = Math.max(1, Math.floor(batch.length / 2));
        continue;
      }
    }
    const byId = resolved.length ? new Map(resolved.map((record) => [record.id, record])) : null;
    for (let index = 0; index < batch.length; index += 1) {
      if ((index & 63) === 0) {
        signal.throwIfAborted();
      }
      const candidate = batch[index]!;
      const record = byId?.get(candidate.id) ?? candidate;
      projectTableRecordInto(
        record,
        compiledColumns,
        result.profiles,
        result.rows,
        state,
        tableBytesLimit,
        tableRowLimit,
        scratch,
      );
    }
    result.scanned = state.scanned;
    result.failed = state.failed;
    offset += batch.length;
    onProgress(result.scanned);
    if (yielder.shouldYield()) {
      await yielder.yieldNow(signal);
    }
  }
  signal.throwIfAborted();
  return result;
};

const spreadsheetFormulaPattern = /^[\s]*[=+\-@\t\r\n]/;

const spreadsheetText = (text: string) => {
  if (text.length === 0) {
    return "";
  }
  const first = text.charCodeAt(0);
  if ((first >= 65 && first <= 122) || (first >= 48 && first <= 57)) {
    return text;
  }
  return spreadsheetFormulaPattern.test(text) ? `'${text}` : text;
};

const csvField = (text: string) =>
  text.includes('"') ? `"${text.replace(/"/g, '""')}"` : `"${text}"`;

const csvChunkFlushChars = 64 * 1024;

export const exportTableCsv = async (result: TableResult, signal: AbortSignal) => {
  signal.throwIfAborted();
  const parts: string[] = [
    result.columns.map((column) => csvField(spreadsheetText(column.path))).join(",") + "\r\n",
  ];
  const rows = result.rows;
  const yielder = createYieldController();
  let chunk = "";

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    if ((rowIndex & 255) === 0) {
      signal.throwIfAborted();
      if (yielder.shouldYield()) {
        await yielder.yieldNow(signal);
      }
    }
    const cells = rows[rowIndex]!.cells;
    for (let colIndex = 0; colIndex < cells.length; colIndex += 1) {
      if (colIndex > 0) {
        chunk += ",";
      }
      const cell = cells[colIndex]!;
      chunk += csvField(cell.kind === "string" ? spreadsheetText(cell.text) : cell.text);
    }
    chunk += "\r\n";
    if (chunk.length >= csvChunkFlushChars) {
      parts.push(chunk);
      chunk = "";
    }
  }
  if (chunk.length > 0) {
    parts.push(chunk);
  }
  signal.throwIfAborted();
  return parts;
};
