import { parseJsonlRecordLine } from "@unquote/core";
import type { JsonlRecord } from "@unquote/core";
import type { RecordParserRequest, RecordParserResponse } from "../worker/record-parser-worker";
import { isWithinMainThreadBudget } from "./main-thread-budget";
import {
  ExportSizeLimitError,
  type ExportFileResult,
  type ExportOutputFormat,
} from "./record-export-core";
import type { TableBatchProjection, TableColumn } from "./record-table-core";
import { createWorkerRequestRunner } from "./worker-lifecycle";

export const recordParserTimeoutMs = 15_000;

export const recordParserIdleTimeoutMs = 30_000;

export interface RecordParser {
  parse: (lines: Map<number, string>, signal?: AbortSignal) => Promise<Map<number, JsonlRecord>>;
  exportFile: (
    file: File,
    lineNumbers: Int32Array,
    format: ExportOutputFormat,
    byteLimit: number,
    expectedLineNumbers: Int32Array | null,
    signal?: AbortSignal,
  ) => Promise<ExportFileResult | null>;
  scanTableFile: (
    file: File,
    lineNumbers: Int32Array,
    columns: readonly TableColumn[],
    maxBytes: number,
    maxRows: number,
    onProgress: (scanned: number) => void,
    signal?: AbortSignal,
  ) => Promise<TableBatchProjection | null>;
  dispose: () => void;
}

const parserAbortError = () => new DOMException("Full record parser disposed", "AbortError");

const parseOnMainThread = (lines: Map<number, string>) => {
  let codeUnits = 0;
  for (const line of lines.values()) {
    codeUnits += line.length;
    if (!isWithinMainThreadBudget(codeUnits * 2)) {
      throw new Error("Full record parsing requires a background worker for this input size");
    }
  }
  return new Map(
    [...lines].map(([lineNumber, line]) => [lineNumber, parseJsonlRecordLine(line, lineNumber)]),
  );
};

const createRecordParserRunner = () =>
  createWorkerRequestRunner(
    () =>
      new Worker(new URL("../worker/record-parser-worker.ts", import.meta.url), { type: "module" }),
  );

export const createRecordParser = (): RecordParser => {
  const runner = createRecordParserRunner();
  const pending = new Set<() => void>();
  let disposed = false;
  let busy = false;
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- AbortSignal.reason can be any value and must reach the pending rejection unchanged.
  let cancelActive: ((reason: unknown) => void) | null = null;
  let idleTimeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;

  const release = () => {
    busy = false;
    cancelActive = null;
    if (disposed) return;
    const next = pending.values().next().value;
    if (next) {
      next();
    } else {
      idleTimeoutId = globalThis.setTimeout(() => {
        idleTimeoutId = null;
        runner.dispose();
      }, recordParserIdleTimeoutMs);
    }
  };

  const enqueue = <Result>(
    signal: AbortSignal | undefined,
    buildRequest: (requestId: number) => RecordParserRequest,
    handleResponse: (
      data: RecordParserResponse,
      resolve: (value: Result) => void,
      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Rejection reasons mirror native Error/RangeError instances.
      reject: (reason: unknown) => void,
    ) => void,
    runFallback: () => Result,
    onProgress?: (data: RecordParserResponse) => boolean,
  ): Promise<Result> => {
    if (signal?.aborted) {
      return Promise.reject(signal.reason);
    }
    if (disposed) {
      return Promise.reject(parserAbortError());
    }

    if (busy) {
      return new Promise<Result>((resolve, reject) => {
        const start = () => {
          pending.delete(start);
          signal?.removeEventListener("abort", abort);
          enqueue(signal, buildRequest, handleResponse, runFallback, onProgress).then(
            resolve,
            reject,
          );
        };
        const abort = () => {
          pending.delete(start);
          reject(signal?.reason);
        };
        pending.add(start);
        signal?.addEventListener("abort", abort, { once: true });
      });
    }
    if (idleTimeoutId !== null) {
      globalThis.clearTimeout(idleTimeoutId);
      idleTimeoutId = null;
    }
    busy = true;
    return new Promise<Result>((resolve, reject) => {
      let settled = false;
      let abort: (() => void) | undefined;

      const settle = (complete: () => void) => {
        if (settled) {
          return;
        }
        settled = true;
        if (abort) {
          signal?.removeEventListener("abort", abort);
        }
        release();
        complete();
      };

      const armTimeout = () => {
        run.setTimeout(() => {
          if (run.cancel()) {
            settle(() => reject(new DOMException("Full record parsing timed out", "TimeoutError")));
          }
        }, recordParserTimeoutMs);
      };

      const run = runner.begin<RecordParserResponse>({
        onMessage: ({ data }) => {
          if (data.requestId !== run.requestId) {
            return;
          }
          if (onProgress?.(data)) {
            armTimeout();
            return;
          }
          if (!run.finish()) {
            return;
          }
          settle(() => handleResponse(data, resolve, reject));
        },
        onFailure: () => settle(() => reject(new Error("Full record worker failed"))),
      });

      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- AbortSignal.reason can be any value and must reach the pending rejection unchanged.
      const cancel = (reason: unknown) => {
        if (run.cancel()) {
          settle(() => reject(reason));
        }
      };
      cancelActive = cancel;
      abort = () => cancel(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
        return;
      }

      if (!run.available) {
        run.finish();
        try {
          const result = runFallback();
          settle(() => resolve(result));
        } catch (error) {
          settle(() => reject(error));
        }
        return;
      }
      if (run.post(buildRequest(run.requestId))) {
        armTimeout();
      }
    });
  };

  const parse: RecordParser["parse"] = (lines, signal) => {
    if (signal?.aborted) {
      return Promise.reject(signal.reason);
    }
    if (disposed) {
      return Promise.reject(parserAbortError());
    }
    if (lines.size === 0) {
      return Promise.resolve(new Map());
    }
    return enqueue<Map<number, JsonlRecord>>(
      signal,
      (requestId) => ({ requestId, lines }),
      (data, resolve, reject) => {
        if (data.type === "result") {
          resolve(data.records);
        } else {
          reject(new Error("Full record parsing failed"));
        }
      },
      () => parseOnMainThread(lines),
    );
  };

  const exportFile: RecordParser["exportFile"] = (
    file,
    lineNumbers,
    format,
    byteLimit,
    expectedLineNumbers,
    signal,
  ) =>
    enqueue<ExportFileResult | null>(
      signal,
      (requestId) => ({
        type: "export-file",
        requestId,
        file,
        lineNumbers,
        format,
        byteLimit,
        expectedLineNumbers,
      }),
      (data, resolve, reject) => {
        if (data.type === "export-file-result") {
          resolve({
            chunks: data.chunks,
            exportedCount: data.exportedCount,
            bytesWritten: data.bytesWritten,
          });
        } else if (data.type === "export-limit") {
          reject(new ExportSizeLimitError());
        } else if (data.type === "export-type-error") {
          reject(new TypeError(data.message));
        } else {
          reject(new Error("Full record export failed"));
        }
      },
      () => null,
      (data) => data.type === "export-progress",
    );

  const scanTableFile: RecordParser["scanTableFile"] = (
    file,
    lineNumbers,
    columns,
    maxBytes,
    maxRows,
    onProgress,
    signal,
  ) =>
    enqueue<TableBatchProjection | null>(
      signal,
      (requestId) => ({
        type: "table-file",
        requestId,
        file,
        lineNumbers,
        columns,
        maxBytes,
        maxRows,
      }),
      (data, resolve, reject) => {
        if (data.type === "table-result") {
          resolve(data.projection);
        } else if (data.type === "table-limit") {
          reject(new RangeError(data.reason));
        } else {
          reject(new Error("Full record table scan failed"));
        }
      },
      () => null,
      (data) => {
        if (data.type === "table-progress") {
          onProgress(data.scanned);
          return true;
        }
        return false;
      },
    );

  return {
    parse,
    exportFile,
    scanTableFile,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      if (idleTimeoutId !== null) {
        globalThis.clearTimeout(idleTimeoutId);
        idleTimeoutId = null;
      }
      cancelActive?.(parserAbortError());
      for (const start of pending) start();
      runner.dispose();
    },
  };
};
