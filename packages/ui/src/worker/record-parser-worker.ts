import { parseJsonlRecordLine } from "@unquote/core";
import type { JsonlRecord } from "@unquote/core";
import {
  exportSelectedLinesFromFile,
  ExportSizeLimitError,
  type ExportOutputFormat,
} from "../lib/record-export-core";
import {
  scanTableLinesFromFile,
  type TableBatchProjection,
  type TableColumn,
} from "../lib/record-table-core";

export type RecordParserRequest =
  | {
      type?: undefined;
      requestId: number;
      lines: Map<number, string>;
    }
  | {
      type: "export-file";
      requestId: number;
      file: File;
      lineNumbers: Int32Array;
      format: ExportOutputFormat;
      byteLimit: number;
      expectedLineNumbers: Int32Array | null;
    }
  | {
      type: "table-file";
      requestId: number;
      file: File;
      lineNumbers: Int32Array;
      columns: readonly TableColumn[];
      maxBytes: number;
      maxRows: number;
    };

export type RecordParserResponse =
  | { type: "result"; requestId: number; records: Map<number, JsonlRecord> }
  | {
      type: "export-file-result";
      requestId: number;
      chunks: Uint8Array<ArrayBuffer>[];
      exportedCount: number;
      bytesWritten: number;
    }
  | { type: "export-progress"; requestId: number }
  | { type: "export-limit"; requestId: number }
  | { type: "export-type-error"; requestId: number; message: string }
  | { type: "table-progress"; requestId: number; scanned: number }
  | { type: "table-result"; requestId: number; projection: TableBatchProjection }
  | { type: "table-limit"; requestId: number; reason: string }
  | { type: "error"; requestId: number };

const postWithTransfer = (response: RecordParserResponse, transfer: Transferable[]) => {
  if (transfer.length > 0) {
    self.postMessage(response, { transfer });
  } else {
    self.postMessage(response);
  }
};

const handleExportFile = async (data: Extract<RecordParserRequest, { type: "export-file" }>) => {
  try {
    const result = await exportSelectedLinesFromFile(
      data.file,
      data.lineNumbers,
      parseJsonlRecordLine,
      data.format,
      data.byteLimit,
      data.expectedLineNumbers,
      undefined,
      () => {
        self.postMessage({
          type: "export-progress",
          requestId: data.requestId,
        } satisfies RecordParserResponse);
      },
    );
    const transfer: Transferable[] = [];
    for (let index = 0; index < result.chunks.length; index += 1) {
      transfer.push(result.chunks[index]!.buffer);
    }
    postWithTransfer(
      {
        type: "export-file-result",
        requestId: data.requestId,
        chunks: result.chunks,
        exportedCount: result.exportedCount,
        bytesWritten: result.bytesWritten,
      },
      transfer,
    );
  } catch (error) {
    if (error instanceof ExportSizeLimitError) {
      self.postMessage({
        type: "export-limit",
        requestId: data.requestId,
      } satisfies RecordParserResponse);
    } else if (error instanceof TypeError) {
      self.postMessage({
        type: "export-type-error",
        requestId: data.requestId,
        message: error.message,
      } satisfies RecordParserResponse);
    } else {
      self.postMessage({
        type: "error",
        requestId: data.requestId,
      } satisfies RecordParserResponse);
    }
  }
};

const handleTableFile = async (data: Extract<RecordParserRequest, { type: "table-file" }>) => {
  try {
    const projection = await scanTableLinesFromFile(
      data.file,
      data.lineNumbers,
      parseJsonlRecordLine,
      data.columns,
      data.maxBytes,
      data.maxRows,
      (scanned) => {
        self.postMessage({
          type: "table-progress",
          requestId: data.requestId,
          scanned,
        } satisfies RecordParserResponse);
      },
    );

    self.postMessage({
      type: "table-result",
      requestId: data.requestId,
      projection,
    } satisfies RecordParserResponse);
  } catch (error) {
    if (error instanceof RangeError) {
      self.postMessage({
        type: "table-limit",
        requestId: data.requestId,
        reason: error.message,
      } satisfies RecordParserResponse);
    } else {
      self.postMessage({
        type: "error",
        requestId: data.requestId,
      } satisfies RecordParserResponse);
    }
  }
};

self.onmessage = ({ data }: MessageEvent<RecordParserRequest>) => {
  try {
    if (data.type === "export-file") {
      void handleExportFile(data);
      return;
    }

    if (data.type === "table-file") {
      void handleTableFile(data);
      return;
    }

    const records = new Map(
      [...data.lines].map(([lineNumber, line]) => [
        lineNumber,
        parseJsonlRecordLine(line, lineNumber),
      ]),
    );
    self.postMessage({
      type: "result",
      requestId: data.requestId,
      records,
    } satisfies RecordParserResponse);
  } catch {
    self.postMessage({ type: "error", requestId: data.requestId } satisfies RecordParserResponse);
  }
};
