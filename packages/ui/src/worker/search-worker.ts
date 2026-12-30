import { createLocalFileSearch } from "../lib/local-file-search";
import { seedJsonlLineIndex, type JsonlLineIndexSnapshot } from "../lib/local-file-reader";
import { parseInput } from "@unquote/core";
import type { ParseResult } from "@unquote/core";
import type { SourceRevision } from "../lib/source-revision";
import { createMemorySearch } from "../lib/memory-search";
import type { SearchOptions, SearchResultSet, SearchResultWindow } from "../lib/record-search";

type TextSearchSource =
  | {
      kind: "content";
      sourceRevision: SourceRevision;
      text: string;
      forcedFormat?: ParseResult["format"];
    }
  | {
      kind: "cached";
      sourceRevision: SourceRevision;
    };

export type SearchRequest =
  | {
      type: "search-text";
      requestId: number;
      source: TextSearchSource;
      query: string;
      options: SearchOptions;
      windowIndexes?: Float64Array;
    }
  | {
      type: "search-file";
      requestId: number;
      sourceRevision: SourceRevision;
      file: File;
      query: string;
      options: SearchOptions;
      windowIndexes?: Float64Array;
      lineIndex?: JsonlLineIndexSnapshot;
    }
  | {
      type: "cancel";
      requestId: number;
    }
  | {
      type: "clear-cache";
    };

export type SearchWorkerResponse =
  | { type: "result"; requestId: number; result: SearchResultSet | null }
  | { type: "window"; requestId: number; window: SearchResultWindow }
  | { type: "error"; requestId: number; message: string };

type SearchSourceCache =
  | {
      kind: "memory";
      sourceRevision: SourceRevision;
      search: ReturnType<typeof createMemorySearch>;
    }
  | {
      kind: "file";
      sourceRevision: SourceRevision;
      search: ReturnType<typeof createLocalFileSearch>;
    };

let sourceCache: SearchSourceCache | null = null;

let activeFileSearch: { requestId: number; controller: AbortController } | null = null;

const abortActiveFileSearch = () => {
  if (activeFileSearch) {
    activeFileSearch.controller.abort();
    activeFileSearch = null;
  }
};

const searchForSource = (source: TextSearchSource) => {
  if (source.kind === "cached") {
    if (sourceCache?.kind !== "memory" || sourceCache.sourceRevision !== source.sourceRevision) {
      throw new Error("Search source revision is unavailable");
    }
    return sourceCache.search;
  }

  const result = parseInput(
    source.text,
    source.forcedFormat ? { forcedFormat: source.forcedFormat } : {},
  );
  const search = createMemorySearch(result.records);
  sourceCache = { kind: "memory", sourceRevision: source.sourceRevision, search };
  return search;
};

const searchText = ({
  source,
  query,
  options,
  windowIndexes,
}: Extract<SearchRequest, { type: "search-text" }>): SearchResultSet | null =>
  searchForSource(source)(query, options, windowIndexes);

const searchFile = (
  {
    file,
    sourceRevision,
    query,
    options,
    windowIndexes,
    lineIndex,
  }: Extract<SearchRequest, { type: "search-file" }>,
  signal: AbortSignal,
): Promise<SearchResultSet | null> => {
  if (lineIndex) {
    seedJsonlLineIndex(file, lineIndex);
  }
  if (sourceCache?.kind !== "file" || sourceCache.sourceRevision !== sourceRevision) {
    sourceCache = { kind: "file", sourceRevision, search: createLocalFileSearch(file) };
  }
  return sourceCache.search(query, options, signal, windowIndexes);
};

// Never include the raw error, input text, or query in the posted message —
// the worker must not echo user input back through unrelated channels.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
const errorMessage = (error: unknown) => (error instanceof Error ? error.name : "search failed");

const postResult = (
  request: Extract<SearchRequest, { type: "search-text" | "search-file" }>,
  result: SearchResultSet | null,
) => {
  const response: SearchWorkerResponse =
    request.windowIndexes && result
      ? { type: "window", requestId: request.requestId, window: result.window }
      : { type: "result", requestId: request.requestId, result };
  self.postMessage(response);
};

self.onmessage = (event: MessageEvent<SearchRequest>) => {
  const message = event.data;

  if (message.type === "cancel") {
    if (activeFileSearch?.requestId === message.requestId) {
      abortActiveFileSearch();
    }
    return;
  }

  if (message.type === "clear-cache") {
    abortActiveFileSearch();
    sourceCache = null;
    return;
  }

  if (message.type === "search-text") {
    abortActiveFileSearch();
    try {
      const result = searchText(message);
      postResult(message, result);
    } catch (error) {
      self.postMessage({
        type: "error",
        requestId: message.requestId,
        message: errorMessage(error),
      } satisfies SearchWorkerResponse);
    }
    return;
  }

  abortActiveFileSearch();
  const controller = new AbortController();
  const currentSearch = { requestId: message.requestId, controller };
  activeFileSearch = currentSearch;

  searchFile(message, controller.signal)
    .then((result) => {
      if (activeFileSearch === currentSearch) {
        activeFileSearch = null;
      }
      if (controller.signal.aborted) {
        return;
      }
      postResult(message, result);
    })
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
    .catch((error: unknown) => {
      if (activeFileSearch === currentSearch) {
        activeFileSearch = null;
      }
      if (controller.signal.aborted) {
        return;
      }
      self.postMessage({
        type: "error",
        requestId: message.requestId,
        message: errorMessage(error),
      } satisfies SearchWorkerResponse);
    });
};
