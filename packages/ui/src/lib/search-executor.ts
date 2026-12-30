import type { LocalFileAccess } from "./local-file-source";
import { reportDiagnostic } from "./diagnostics";
import { getJsonlLineIndexSnapshot, type JsonlLineIndexSnapshot } from "./local-file-reader";
import { isWithinMainThreadBudget } from "./main-thread-budget";
import type { ParseResult } from "@unquote/core";
import { createTextMemorySearch } from "./memory-search";
import type { createMemorySearch } from "./memory-search";
import { startPerfMeasure } from "./perf";
import type { SearchOptions, SearchResultSet, SearchResultWindow } from "./record-search";
import type { SearchErrorKind } from "./search-lifecycle";
import type { SourceRevision } from "./source-revision";
import { createWorkerRequestRunner } from "./worker-lifecycle";
import type { WorkerRun } from "./worker-lifecycle";
import type { SearchRequest, SearchWorkerResponse } from "../worker/search-worker";

type LocalFileSearchAccess = Pick<LocalFileAccess, "getFile" | "search" | "size">;

export const searchWorkerTimeoutMs = 5000;

export const largeFileSearchWorkerTimeoutMs = 15_000;

const largeFileSearchBytes = 1_000_000;

const buildSearchRequest = (
  requestId: number,
  text: string,
  forcedFormat: ParseResult["format"] | undefined,
  sourceAccess: LocalFileSearchAccess | null,
  query: string,
  options: SearchOptions,
  sourceRevision: SourceRevision,
  sendText: boolean,
  windowIndexes?: Float64Array,
  lineIndex?: JsonlLineIndexSnapshot,
): SearchRequest =>
  sourceAccess
    ? {
        type: "search-file",
        requestId,
        sourceRevision,
        file: sourceAccess.getFile(),
        query,
        options,
        ...(windowIndexes ? { windowIndexes } : {}),
        ...(lineIndex ? { lineIndex } : {}),
      }
    : {
        type: "search-text",
        requestId,
        source: sendText
          ? {
              kind: "content",
              sourceRevision,
              text,
              ...(forcedFormat ? { forcedFormat } : {}),
            }
          : { kind: "cached", sourceRevision },
        query,
        options,
        ...(windowIndexes ? { windowIndexes } : {}),
      };

const getSearchWorkerTimeoutMs = (sourceAccess: LocalFileSearchAccess | null, text: string) =>
  (sourceAccess ? sourceAccess.size : text.length) >= largeFileSearchBytes
    ? largeFileSearchWorkerTimeoutMs
    : searchWorkerTimeoutMs;

export interface SearchExecution {
  sourceRevision: SourceRevision;
  text: string;
  forcedFormat: ParseResult["format"] | undefined;
  sourceAccess: LocalFileSearchAccess | null;
  query: string;
  options: SearchOptions;
  windowIndexes?: Float64Array;
}

export interface SearchExecutionCallbacks {
  onComplete: (result: SearchResultSet | null) => void;
  onWindowComplete: (window: SearchResultWindow) => void;
  onFailure: (errorKind: SearchErrorKind) => void;
}

export interface SearchExecutor {
  run: (execution: SearchExecution, callbacks: SearchExecutionCallbacks) => () => void;
  invalidate: () => void;
  clearCache: (nextSourceRevision?: SourceRevision) => void;
  dispose: () => void;
}

export const createSearchExecutor = (): SearchExecutor => {
  const workerRunner = createWorkerRequestRunner(
    () => new Worker(new URL("../worker/search-worker.ts", import.meta.url), { type: "module" }),
  );
  let workerTextRevision: SourceRevision | null = null;
  let workerCacheRevision: SourceRevision | null = null;
  let sentLineIndexRevision: SourceRevision | null = null;
  let mainThreadCache: {
    sourceRevision: SourceRevision;
    search: ReturnType<typeof createMemorySearch>;
  } | null = null;

  const resetWorkerCacheTracking = () => {
    workerTextRevision = null;
    workerCacheRevision = null;
    sentLineIndexRevision = null;
  };

  return {
    run(
      { sourceRevision, text, forcedFormat, sourceAccess, query, options, windowIndexes },
      { onComplete, onWindowComplete, onFailure },
    ) {
      const finishRequestMeasure = startPerfMeasure("search:request");
      let cancelled = false;
      let settled = false;
      const fail = (errorKind: SearchErrorKind) => {
        if (cancelled || settled) {
          return;
        }
        settled = true;
        finishRequestMeasure();
        onFailure(errorKind);
      };
      const complete = (result: SearchResultSet | null) => {
        if (cancelled || settled) {
          return;
        }
        settled = true;
        finishRequestMeasure();
        if (windowIndexes && result) {
          onWindowComplete(result.window);
        } else {
          onComplete(result);
        }
      };

      let fallbackController: AbortController | undefined;
      const searchOnMainThread = () => {
        if (cancelled || settled) {
          return;
        }
        if (options.syntax === "regex") {
          workerRun.finish();
          fail("regex-without-worker");
          return;
        }
        if (sourceAccess) {
          mainThreadCache = null;
          if (!isWithinMainThreadBudget(sourceAccess.size)) {
            workerRun.finish();
            fail("too-large");
            return;
          }
          fallbackController = new AbortController();
          sourceAccess
            .search(query, options, fallbackController.signal, windowIndexes)
            .then((result) => {
              if (!fallbackController?.signal.aborted && !cancelled) {
                workerRun.finish();
                complete(result);
              }
            })
            // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
            .catch((error: unknown) => {
              if (!fallbackController?.signal.aborted && !cancelled) {
                workerRun.finish();
                reportDiagnostic("search.main-thread-file", error);
                fail("worker-error");
              }
            });
          return;
        }
        if (!isWithinMainThreadBudget(text.length * 2)) {
          workerRun.finish();
          fail("too-large");
          return;
        }

        if (mainThreadCache?.sourceRevision === sourceRevision) {
          const searchResult = mainThreadCache.search(query, options, windowIndexes);
          workerRun.finish();
          complete(searchResult);
          return;
        }

        try {
          const search = createTextMemorySearch(text, forcedFormat);
          mainThreadCache = { sourceRevision, search };
          const searchResult = search(query, options, windowIndexes);
          workerRun.finish();
          complete(searchResult);
        } catch (error) {
          workerRun.finish();
          reportDiagnostic("search.main-thread-text", error);
          fail("worker-error");
        }
      };

      let workerRun: WorkerRun;
      const onMessage = (event: MessageEvent<SearchWorkerResponse>) => {
        const response = event.data;
        if (response.requestId !== workerRun.requestId || !workerRun.finish()) {
          return;
        }
        if (cancelled || settled) {
          return;
        }
        settled = true;
        finishRequestMeasure();
        if (response.type === "error") {
          reportDiagnostic("search.worker", response.message);
          workerTextRevision = null;
          onFailure("worker-error");
        } else if (response.type === "window") {
          onWindowComplete(response.window);
        } else {
          onComplete(response.result);
        }
      };

      workerRun = workerRunner.begin({
        onMessage,
        onFailure: () => fail("worker-error"),
        onStartupFailure: () => {
          resetWorkerCacheTracking();
          searchOnMainThread();
        },
        onTerminate: resetWorkerCacheTracking,
        // Catastrophic regex backtracking can block the worker thread synchronously,
        // so only non-regex searches cancel cooperatively while preserving sourceCache.
        onCooperativeCancel: (post) =>
          options.syntax !== "regex" &&
          post({
            type: "cancel",
            requestId: workerRun.requestId,
          } satisfies SearchRequest),
      });

      if (!workerRun.available) {
        searchOnMainThread();
      } else {
        const sendText = !sourceAccess && workerTextRevision !== sourceRevision;
        const lineIndex =
          sourceAccess && sentLineIndexRevision !== sourceRevision
            ? getJsonlLineIndexSnapshot(sourceAccess.getFile())
            : undefined;
        const posted = workerRun.post(
          buildSearchRequest(
            workerRun.requestId,
            text,
            forcedFormat,
            sourceAccess,
            query,
            options,
            sourceRevision,
            sendText,
            windowIndexes,
            lineIndex,
          ),
        );
        if (posted) {
          workerCacheRevision = sourceRevision;
          if (sourceAccess) {
            workerTextRevision = null;
            if (lineIndex) {
              sentLineIndexRevision = sourceRevision;
            }
          } else if (sendText) {
            workerTextRevision = sourceRevision;
            sentLineIndexRevision = null;
          }
          workerRun.setTimeout(
            () => {
              if (workerRun.terminate()) {
                fail("timeout");
              }
            },
            getSearchWorkerTimeoutMs(sourceAccess, text),
          );
        }
      }

      return () => {
        cancelled = true;
        fallbackController?.abort();
        workerRun.cancel();
      };
    },
    invalidate() {
      workerRunner.invalidate();
    },
    clearCache(nextSourceRevision) {
      if (
        workerCacheRevision !== null &&
        (nextSourceRevision === undefined || workerCacheRevision !== nextSourceRevision)
      ) {
        workerRunner.postToLiveWorker({ type: "clear-cache" } satisfies SearchRequest);
        resetWorkerCacheTracking();
      }
      if (
        mainThreadCache &&
        (nextSourceRevision === undefined || mainThreadCache.sourceRevision !== nextSourceRevision)
      ) {
        mainThreadCache = null;
      }
    },
    dispose() {
      workerRunner.dispose();
      resetWorkerCacheTracking();
      mainThreadCache = null;
    },
  };
};
