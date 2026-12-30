import { createEffect, createMemo, createSignal, onSettled, untrack } from "solid-js";
import { resolveSourceWork } from "../lib/published-source";
import type { PublishedSourceRevision } from "../lib/published-source";
import type { SearchOptions, SearchResultSet } from "../lib/record-search";
import { createSearchExecutor } from "../lib/search-executor";
import type { SearchErrorKind, SearchStatus } from "../lib/search-lifecycle";
import { commitSourceRevisionResult } from "../lib/source-revision";
import type { SourceRevision } from "../lib/source-revision";

export { largeFileSearchWorkerTimeoutMs, searchWorkerTimeoutMs } from "../lib/search-executor";

interface SearchIdentity {
  sourceRevision: SourceRevision;
  query: string;
  syntax: SearchOptions["syntax"];
  caseSensitive: boolean;
}

interface SearchWorkerState extends SearchIdentity {
  result: SearchResultSet | null;
  status: SearchStatus;
  errorKind: SearchErrorKind | null;
}

type SearchWorkerStateUpdate =
  | SearchWorkerState
  | ((current: SearchWorkerState) => SearchWorkerState);

export interface SearchWorkerResult {
  readonly sourceRevision: SourceRevision;
  readonly result: SearchResultSet | null;
  readonly status: SearchStatus;
  readonly errorKind: SearchErrorKind | null;
  requestWindow: (matchIndexes: Float64Array) => void;
  flushDebounce: () => void;
}

const createSearchIdentity = (
  sourceRevision: SourceRevision,
  query: string,
  options: SearchOptions,
): SearchIdentity => ({
  sourceRevision,
  query,
  syntax: options.syntax,
  caseSensitive: options.caseSensitive,
});

const hasSameSearchIdentity = (left: SearchIdentity, right: SearchIdentity) =>
  left.sourceRevision === right.sourceRevision &&
  left.query === right.query &&
  left.syntax === right.syntax &&
  left.caseSensitive === right.caseSensitive;

const idleResult = (identity: SearchIdentity): SearchWorkerState => ({
  ...identity,
  result: null,
  status: "idle",
  errorKind: null,
});

const pendingResult = (identity: SearchIdentity): SearchWorkerState => ({
  ...identity,
  result: null,
  status: "pending",
  errorKind: null,
});

const completedResult = (
  identity: SearchIdentity,
  result: SearchResultSet | null,
): SearchWorkerState => ({ ...identity, result, status: "complete", errorKind: null });

const failedResult = (identity: SearchIdentity, errorKind: SearchErrorKind): SearchWorkerState => ({
  ...identity,
  result: null,
  status: "error",
  errorKind,
});

interface SearchWindowRequest extends SearchIdentity {
  matchIndexes: Float64Array;
}

const hasSameIndexes = (left: Float64Array, right: Float64Array) => {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
};

export interface UseSearchWorkerParams {
  readonly source: PublishedSourceRevision;
  readonly query: string;
  readonly options: SearchOptions;
  readonly debounceMs?: number | undefined;
}

export const useSearchWorker = (params: UseSearchWorkerParams): SearchWorkerResult => {
  const work = createMemo(() => resolveSourceWork(params.source), {
    equals: (prev, next) =>
      prev.sourceRevision === next.sourceRevision &&
      prev.text === next.text &&
      prev.forcedFormat === next.forcedFormat &&
      prev.sourceAccess === next.sourceAccess,
  });
  const debounceMs = createMemo(() => params.debounceMs ?? 0);
  const options = createMemo<SearchOptions>(
    () => ({
      syntax: params.options.syntax,
      caseSensitive: params.options.caseSensitive,
    }),
    {
      equals: (prev, next) =>
        prev.syntax === next.syntax && prev.caseSensitive === next.caseSensitive,
    },
  );
  const searchIdentity = createMemo(
    () => createSearchIdentity(work().sourceRevision, params.query, options()),
    { equals: hasSameSearchIdentity },
  );

  const initialIdentity = untrack(searchIdentity);
  const [state, setState] = createSignal<SearchWorkerState>(
    initialIdentity.query ? pendingResult(initialIdentity) : idleResult(initialIdentity),
  );
  const commitState = (update: SearchWorkerStateUpdate) => {
    setState((current) =>
      commitSourceRevisionResult(current, typeof update === "function" ? update(current) : update),
    );
  };
  const executor = createSearchExecutor();
  const [windowRequest, setWindowRequest] = createSignal<SearchWindowRequest | null>(null);
  const activeWindowIndexes = createMemo(() => {
    const req = windowRequest();
    const identity = searchIdentity();
    return req && hasSameSearchIdentity(req, identity) ? req.matchIndexes : undefined;
  });
  const canRequestWindow = createMemo(() => {
    const current = state();
    return hasSameSearchIdentity(current, searchIdentity()) && current.result !== null;
  });

  const requestWindow = (matchIndexes: Float64Array) => {
    if (!untrack(canRequestWindow) || matchIndexes.length === 0) {
      return;
    }
    const identity = untrack(searchIdentity);
    const nextIndexes = Float64Array.from(matchIndexes);
    setWindowRequest((current) => {
      if (
        current &&
        hasSameSearchIdentity(current, identity) &&
        hasSameIndexes(current.matchIndexes, nextIndexes)
      ) {
        return current;
      }
      return { ...identity, matchIndexes: nextIndexes };
    });
  };

  let pendingDispatch: (() => void) | null = null;
  let lastSourceRevision = initialIdentity.sourceRevision;
  const flushDebounce = () => pendingDispatch?.();

  onSettled(() => () => executor.dispose());

  createEffect(
    () => ({
      identity: searchIdentity(),
      work: work(),
      options: options(),
      debounceMs: debounceMs(),
      windowIndexes: activeWindowIndexes(),
    }),
    ({
      identity,
      work: currentWork,
      options: currentOptions,
      debounceMs: currentDebounceMs,
      windowIndexes,
    }) => {
      if (currentWork.sourceRevision !== lastSourceRevision) {
        lastSourceRevision = currentWork.sourceRevision;
        executor.clearCache(currentWork.sourceRevision);
      }
      if (!identity.query) {
        executor.invalidate();
        setWindowRequest(null);
        commitState(idleResult(identity));
        return;
      }
      if (!windowIndexes) {
        setWindowRequest(null);
        commitState(pendingResult(identity));
      }

      let executionCleanup: (() => void) | undefined;
      const dispatch = () => {
        executionCleanup = executor.run(
          {
            sourceRevision: currentWork.sourceRevision,
            text: currentWork.text,
            forcedFormat: currentWork.forcedFormat,
            sourceAccess: currentWork.sourceAccess,
            query: identity.query,
            options: currentOptions,
            ...(windowIndexes ? { windowIndexes } : {}),
          },
          {
            onComplete: (result) => commitState(completedResult(identity, result)),
            onWindowComplete: (resultWindow) =>
              commitState((current) =>
                hasSameSearchIdentity(current, identity) && current.result
                  ? { ...current, result: { ...current.result, window: resultWindow } }
                  : current,
              ),
            onFailure: (errorKind) => commitState(failedResult(identity, errorKind)),
          },
        );
      };

      if (currentDebounceMs > 0 && !windowIndexes) {
        const dispatchPending = () => {
          window.clearTimeout(debounceTimeoutId);
          pendingDispatch = null;
          dispatch();
        };
        const debounceTimeoutId = window.setTimeout(dispatchPending, currentDebounceMs);
        pendingDispatch = dispatchPending;
        return () => {
          window.clearTimeout(debounceTimeoutId);
          if (pendingDispatch === dispatchPending) {
            pendingDispatch = null;
          }
          executionCleanup?.();
        };
      }

      dispatch();
      return () => executionCleanup?.();
    },
  );

  const snapshot = createMemo(() => {
    const current = state();
    const identity = searchIdentity();
    return hasSameSearchIdentity(current, identity)
      ? current
      : identity.query
        ? pendingResult(identity)
        : idleResult(identity);
  });

  return {
    get sourceRevision() {
      return snapshot().sourceRevision;
    },
    get result() {
      return snapshot().result;
    },
    get status() {
      return snapshot().status;
    },
    get errorKind() {
      return snapshot().errorKind;
    },
    requestWindow,
    flushDebounce,
  };
};
