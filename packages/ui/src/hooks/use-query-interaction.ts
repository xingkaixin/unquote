import type { ParseResult } from "@unquote/core";
import { createEffect, createMemo, onFlush, untrack } from "solid-js";
import { parseTreePath } from "../lib/path-codec";
import type { PublishedSourceRevision } from "../lib/published-source";
import {
  createInitialQueryInteractionState,
  queryForModeState,
  reduceQueryInteraction,
} from "../lib/query-interaction";
import type {
  QueryInteractionAction,
  QueryInteractionState,
  SearchOptionKind,
} from "../lib/query-interaction";
import type { QueryNavigationRequest, QueryNavigationTarget } from "../lib/query-navigation";
import type { SearchOptions } from "../lib/record-search";
import type { RecordAppend } from "../lib/record-sequence";
import { createSearchResultVisibility, projectSearchResult } from "../lib/search-result";
import { shareSourceRevision } from "../lib/source-revision";
import type { SourceRevision } from "../lib/source-revision";
import { useRecordPipeline } from "./use-record-pipeline";
import { useSearchWorker } from "./use-search-worker";
import { useSourceRevisionState } from "./use-source-revision-state";

export const memorySearchDebounceMs = 120;

export const localFileSearchDebounceMs = 250;

export type { QueryNavigationTarget } from "../lib/query-navigation";

interface UseQueryInteractionOptions {
  readonly source: PublishedSourceRevision;
  readonly resultRevision: SourceRevision;
  readonly result: ParseResult;
  readonly translateError: (reason: "invalid" | "not-found") => string;
  readonly recordAppend?: RecordAppend | null | undefined;
}

type QueryNavigationMode = QueryNavigationTarget["kind"] | "none";

interface QueryNavigationIntent {
  requestId: number;
  mode: QueryNavigationMode;
}

interface QueryInteractionModel {
  state: QueryInteractionState;
  navigationIntent: QueryNavigationIntent;
  searchExpansionRevision: number;
}

type NavigationRequest = QueryNavigationMode | "from-state" | null;

const createInitialQueryInteractionModel = (): QueryInteractionModel => ({
  state: createInitialQueryInteractionState(),
  navigationIntent: { requestId: 0, mode: "none" },
  searchExpansionRevision: 0,
});

const navigationModeForState = (state: QueryInteractionState): QueryNavigationMode =>
  state.modeState.mode === "idle" ? "clear" : state.modeState.mode;

const hasSameSearchExpansion = (current: QueryInteractionState, next: QueryInteractionState) => {
  if (next.modeState.mode !== "search") {
    return true;
  }
  if (current.modeState.mode !== "search") {
    return false;
  }

  return (
    current.modeState.query === next.modeState.query &&
    current.modeState.currentMatchIndex === next.modeState.currentMatchIndex &&
    current.searchSyntax === next.searchSyntax &&
    current.searchCaseSensitive === next.searchCaseSensitive &&
    current.recordFilter === next.recordFilter
  );
};

const reconcileCurrentMatch = (state: QueryInteractionState, currentMatchIndex: number) =>
  state.modeState.mode !== "search" || currentMatchIndex === state.modeState.currentMatchIndex
    ? state
    : {
        ...state,
        modeState: { ...state.modeState, currentMatchIndex },
      };

export const useQueryInteraction = (options: UseQueryInteractionOptions) => {
  const sourceRevision = createMemo(() => options.source.sourceRevision);
  const [model, , , updateModelForRevision] = useSourceRevisionState(
    sourceRevision,
    createInitialQueryInteractionModel,
  );
  const state = createMemo(() => model().state);
  const navigationIntent = createMemo(() => model().navigationIntent);
  const searchExpansionRevision = createMemo(() => model().searchExpansionRevision);
  const mode = createMemo(() => state().modeState.mode);
  const searchQuery = createMemo(() => {
    const modeState = state().modeState;
    return modeState.mode === "search" ? modeState.query : "";
  });
  const pathQuery = createMemo(() => {
    const modeState = state().modeState;
    return modeState.mode === "path" && modeState.submitted ? modeState.query : "";
  });
  const normalizedPathQuery = createMemo(() => {
    const trimmed = pathQuery().trim();
    return trimmed.startsWith("[") ? `$${trimmed}` : trimmed;
  });
  const pathSegments = createMemo(() =>
    normalizedPathQuery() ? parseTreePath(normalizedPathQuery()) : null,
  );
  const workerQuery = () =>
    mode() === "path" ? (pathSegments() ? normalizedPathQuery() : "") : searchQuery();
  const searchRegexInvalid = createMemo(() => {
    const currentState = state();
    const query = searchQuery();
    if (
      currentState.modeState.mode !== "search" ||
      currentState.searchSyntax !== "regex" ||
      !query
    ) {
      return false;
    }
    try {
      new RegExp(query);
      return false;
    } catch {
      return true;
    }
  });
  const searchOptions = createMemo<SearchOptions>(() => {
    const currentState = state();
    const isPath = currentState.modeState.mode === "path";
    return {
      syntax: isPath ? "path" : currentState.searchSyntax,
      caseSensitive: isPath || currentState.searchCaseSensitive,
    };
  });
  const searchWorker = useSearchWorker({
    get source() {
      return options.source;
    },
    get query() {
      return workerQuery();
    },
    get options() {
      return searchOptions();
    },
    get debounceMs() {
      return mode() === "path"
        ? 0
        : options.source.kind === "local-file"
          ? localFileSearchDebounceMs
          : memorySearchDebounceMs;
    },
  });

  let flushSubmittedSearch = false;
  const scheduleSubmittedSearchFlush = () => {
    flushSubmittedSearch = true;
    onFlush(() => {
      if (flushSubmittedSearch) {
        flushSubmittedSearch = false;
        searchWorker.flushDebounce();
      }
    });
  };

  const revisionsAligned = createMemo(() =>
    shareSourceRevision(sourceRevision(), { sourceRevision: options.resultRevision }, searchWorker),
  );
  const requestedCurrentMatchIndex = () => {
    const modeState = state().modeState;
    return modeState.mode === "search" ? modeState.currentMatchIndex : 0;
  };
  const pipeline = useRecordPipeline({
    get sourceRevision() {
      return sourceRevision();
    },
    get result() {
      return options.result;
    },
    get searchResult() {
      return revisionsAligned() && mode() === "search" ? searchWorker.result : null;
    },
    get currentMatchIndex() {
      return requestedCurrentMatchIndex();
    },
    get recordFilter() {
      return state().recordFilter;
    },
    get recordAppend() {
      return options.recordAppend ?? null;
    },
  });

  const pathResult = createMemo(() =>
    revisionsAligned() && mode() === "path" ? searchWorker.result : null,
  );
  const pathMatchLineNumbers = createMemo(() => pathResult()?.matchLineNumbers ?? null);
  const pathVisibility = createMemo(() =>
    createSearchResultVisibility(pathMatchLineNumbers(), pipeline.visibleRecords),
  );
  const requestedPathIndex = () => {
    const modeState = state().modeState;
    return modeState.mode === "path" ? modeState.currentIndex : 0;
  };
  const pathProjection = createMemo(() =>
    projectSearchResult(pathResult(), pathVisibility(), requestedPathIndex()),
  );
  const pathErrorReason = createMemo(() => {
    if (pathQuery() && !pathSegments()) {
      return "invalid" as const;
    }
    const currentPathResult = pathResult();
    if (currentPathResult && currentPathResult.total === 0) {
      return "not-found" as const;
    }
    return null;
  });
  const pathError = () => {
    const reason = pathErrorReason();
    return reason ? options.translateError(reason) : null;
  };

  const activeSearchMatch = () => (mode() === "search" ? pipeline.activeSearchMatch : null);
  const activeSearchRecordId = createMemo(() => activeSearchMatch()?.recordId ?? null);
  const activeSearchPathText = createMemo(() => activeSearchMatch()?.pathText ?? null);
  const activeMatch = () =>
    mode() === "path" ? pathProjection().activeMatch : activeSearchMatch();
  const activeMatchCount = () =>
    mode() === "path" ? pathProjection().matchCount : pipeline.matchCount;
  const requestedWindowIndexes = () =>
    mode() === "path"
      ? pathProjection().requestedWindowIndexes
      : pipeline.requestedSearchWindowIndexes;

  createEffect(
    () => ({
      aligned: revisionsAligned(),
      count: activeMatchCount(),
      match: activeMatch(),
      indexes: requestedWindowIndexes(),
    }),
    ({ aligned, count, match, indexes }) => {
      if (!aligned || count === 0 || match) {
        return;
      }
      searchWorker.requestWindow(indexes);
    },
  );

  const clearNavigation = createMemo<QueryNavigationRequest | null>(() => {
    const currentIntent = navigationIntent();
    if (currentIntent.requestId === 0 || currentIntent.mode !== "clear") {
      return null;
    }

    return {
      requestId: currentIntent.requestId,
      target: { sourceRevision: sourceRevision(), kind: "clear" },
    };
  });
  const searchNavigation = createMemo<QueryNavigationRequest | null>(() => {
    const currentIntent = navigationIntent();
    if (currentIntent.requestId === 0 || currentIntent.mode !== "search") {
      return null;
    }

    const recordId = activeSearchRecordId();
    const pathText = activeSearchPathText();
    return {
      requestId: currentIntent.requestId,
      target:
        recordId && pathText
          ? {
              sourceRevision: sourceRevision(),
              kind: "search",
              recordId,
              pathText,
            }
          : { sourceRevision: sourceRevision(), kind: "clear" },
    };
  });
  const pathNavigation = createMemo<QueryNavigationRequest | null>(() => {
    const currentIntent = navigationIntent();
    if (currentIntent.requestId === 0 || currentIntent.mode !== "path") {
      return null;
    }

    const match = pathProjection().activeMatch;
    const segments = pathSegments();
    return {
      requestId: currentIntent.requestId,
      target:
        match && segments
          ? {
              sourceRevision: sourceRevision(),
              kind: "path",
              target: {
                recordId: match.recordId,
                pathText: match.pathText,
                rawKey: segments.at(-1)?.value ?? "$",
                stringifiedPathChain: match.stringifiedPathChain,
              },
            }
          : { sourceRevision: sourceRevision(), kind: "clear" },
    };
  });
  const navigation = createMemo<QueryNavigationRequest | null>(() => {
    const intentMode = navigationIntent().mode;
    if (intentMode === "clear") {
      return clearNavigation();
    }
    if (intentMode === "search") {
      return searchNavigation();
    }
    if (intentMode === "path") {
      return pathNavigation();
    }
    return null;
  });

  const intent = createMemo(() => {
    const revision = sourceRevision();
    const initial = createInitialQueryInteractionModel();
    const isActiveRevision = () => untrack(sourceRevision) === revision;

    const transition = (action: QueryInteractionAction, navigationRequest: NavigationRequest) => {
      if (!isActiveRevision()) {
        return;
      }
      const currentMatchIndex = untrack(() => pipeline.currentMatchIndex);
      updateModelForRevision(revision, initial, (current) => {
        const transitionState =
          navigationRequest === "from-state"
            ? reconcileCurrentMatch(current.state, currentMatchIndex)
            : current.state;
        const nextState = reduceQueryInteraction(transitionState, action);
        const nextNavigationIntent =
          navigationRequest === null
            ? current.navigationIntent
            : {
                requestId: current.navigationIntent.requestId + 1,
                mode:
                  navigationRequest === "from-state"
                    ? navigationModeForState(nextState)
                    : navigationRequest,
              };
        const nextSearchExpansionRevision = hasSameSearchExpansion(transitionState, nextState)
          ? current.searchExpansionRevision
          : current.searchExpansionRevision + 1;

        if (
          nextState === current.state &&
          nextNavigationIntent === current.navigationIntent &&
          nextSearchExpansionRevision === current.searchExpansionRevision
        ) {
          return current;
        }

        return {
          state: nextState,
          navigationIntent: nextNavigationIntent,
          searchExpansionRevision: nextSearchExpansionRevision,
        };
      });
    };

    const navigate = (action: QueryInteractionAction) => transition(action, "from-state");
    const changeToolbarQuery = (value: string) => {
      flushSubmittedSearch = false;
      navigate({ type: "toolbarQueryChange", value });
    };
    const submitToolbarQuery = (value: string) => {
      if (!isActiveRevision()) {
        return;
      }
      navigate({ type: "submitToolbarQuery", value });
      scheduleSubmittedSearchFlush();
    };
    const clearToolbarQuery = () => {
      flushSubmittedSearch = false;
      navigate({ type: "clearToolbarQuery" });
    };
    const searchFromCommand = (value: string) => {
      if (!isActiveRevision()) {
        return;
      }
      navigate({ type: "commandSearch", value });
      scheduleSubmittedSearchFlush();
    };
    const setOption = (kind: SearchOptionKind, on: boolean) =>
      navigate({ type: "setSearchOption", kind, on });
    const setFilter = (filter: QueryInteractionState["recordFilter"]) =>
      transition({ type: "setRecordFilter", filter }, "clear");
    const revealAllRecords = () => transition({ type: "setRecordFilter", filter: "all" }, "none");
    const changeCommandInput = (value: string) =>
      transition({ type: "setCommandInput", value }, null);
    const prepareCommandInput = () => transition({ type: "seedCommandInput" }, null);
    const previousResult = () =>
      mode() === "path"
        ? navigate({ type: "prevPathMatch", matchCount: pathProjection().matchCount })
        : navigate({ type: "prevMatch", matchCount: pipeline.matchCount });
    const nextResult = () =>
      mode() === "path"
        ? navigate({ type: "nextPathMatch", matchCount: pathProjection().matchCount })
        : navigate({ type: "nextMatch", matchCount: pipeline.matchCount });
    const reset = () => navigate({ type: "resetAll" });

    return {
      changeToolbarQuery,
      submitToolbarQuery,
      clearToolbarQuery,
      searchFromCommand,
      setOption,
      setFilter,
      revealAllRecords,
      changeCommandInput,
      prepareCommandInput,
      previousResult,
      nextResult,
      reset,
    };
  });

  const snapshot = {
    get toolbarQuery() {
      return queryForModeState(state().modeState);
    },
    get searchQuery() {
      return searchQuery();
    },
    get searchRegex() {
      return state().searchSyntax === "regex";
    },
    get searchCaseSensitive() {
      return state().searchCaseSensitive;
    },
    get searchJq() {
      return state().searchSyntax === "jq";
    },
    get recordFilter() {
      return state().recordFilter;
    },
    get commandInput() {
      return state().commandInput;
    },
    get pathError() {
      return pathError();
    },
    get pathErrorReason() {
      return pathErrorReason();
    },
    get pathMatchCount() {
      return pathProjection().matchCount;
    },
    get currentPathMatchIndex() {
      return pathProjection().currentMatchIndex;
    },
    get mode() {
      return mode();
    },
    get searchRegexInvalid() {
      return searchRegexInvalid();
    },
    get searchStatus() {
      return revisionsAligned() ? searchWorker.status : workerQuery() ? "pending" : "idle";
    },
    get searchErrorKind() {
      return revisionsAligned() ? searchWorker.errorKind : null;
    },
    get sourceRevision() {
      return pipeline.sourceRevision;
    },
    get activeSearchMatch() {
      return pipeline.activeSearchMatch;
    },
    get currentMatchIndex() {
      return pipeline.currentMatchIndex;
    },
    get recordInsights() {
      return pipeline.recordInsights;
    },
    get recordsById() {
      return pipeline.recordsById;
    },
    get visibleRecords() {
      return pipeline.visibleRecords;
    },
    get visibleRecordAppend() {
      return pipeline.visibleRecordAppend;
    },
    get visibleStats() {
      return pipeline.visibleStats;
    },
    get fileOverview() {
      return pipeline.fileOverview;
    },
    get visibleMatches() {
      return pipeline.visibleMatches;
    },
    get matchCount() {
      return pipeline.matchCount;
    },
    get requestedSearchWindowIndexes() {
      return pipeline.requestedSearchWindowIndexes;
    },
  };

  return {
    get navigation() {
      return navigation();
    },
    get searchExpansionRevision() {
      return searchExpansionRevision();
    },
    snapshot,
    get intent() {
      return intent();
    },
  };
};
