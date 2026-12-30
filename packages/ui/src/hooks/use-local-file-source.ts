import type { JsonlRecord } from "@unquote/core";
import {
  createEffect,
  createMemo,
  createSignal,
  onSettled,
  untrack,
  type Accessor,
} from "solid-js";
import { toast } from "solid-sonner";
import { useTranslation } from "../i18n/context";
import { reportDiagnostic } from "../lib/diagnostics";
import { createFullRecordStore, type FullRecordStore } from "../lib/full-record-cache";
import type { LocalFileAccess } from "../lib/local-file-source";
import { belongsToSourceRevision } from "../lib/source-revision";
import type { SourceRevision, SourceRevisionOwned } from "../lib/source-revision";

export type LocalFileRecordAccess = Pick<LocalFileAccess, "readRecords" | "resolveRecords">;

export interface LocalFileSource {
  resolveRecord: (record: JsonlRecord) => JsonlRecord;
  requestFullRecord: (record: JsonlRecord) => void;
  resolveRecords: (
    records: JsonlRecord[],
    signal?: AbortSignal,
    maxBytes?: number,
  ) => Promise<JsonlRecord[]>;
}

interface FullRecordScope extends SourceRevisionOwned {
  access: LocalFileRecordAccess | null;
  controller: AbortController;
  store: FullRecordStore;
  inFlightLines: Set<number>;
  // Lines queued by `requestFullRecord` calls in the current tick; merged into
  // one scan when the microtask flush runs. Lives on the scope (not a
  // standalone ref) so a source switch discards any not-yet-flushed batch too.
  pendingLines: Set<number>;
  flushScheduled: boolean;
}

interface FullRecordCacheState extends SourceRevisionOwned {
  store: FullRecordStore;
  version: number;
}

const emptyFullRecordStore = createFullRecordStore();

const createFullRecordScope = (
  access: LocalFileRecordAccess | null,
  sourceRevision: SourceRevision,
): FullRecordScope => ({
  sourceRevision,
  access,
  controller: new AbortController(),
  store: createFullRecordStore(),
  inFlightLines: new Set(),
  pendingLines: new Set(),
  flushScheduled: false,
});

const createFullRecordCacheState = (
  sourceRevision: SourceRevision,
  store: FullRecordStore,
): FullRecordCacheState => ({
  sourceRevision,
  store,
  version: 0,
});

/**
 * Deep module for local JSONL file source access.
 *
 * Owns the source-access concerns that leaked out of `UnquoteApp`:
 *  - Preview-to-Full Record cache (with in-flight de-dup + FIFO eviction)
 *  - Full Record resolution for copy / export
 *
 * Whole-file search uses the same `LocalFileAccess` capability through
 * `useSearchWorker`; this hook owns only browse-time record state.
 */
export const useLocalFileSource = (
  access: Accessor<LocalFileRecordAccess | null>,
  sourceRevision: Accessor<SourceRevision>,
): LocalFileSource => {
  const { t } = useTranslation();
  let fullRecordScope: FullRecordScope = createFullRecordScope(
    untrack(access),
    untrack(sourceRevision),
  );
  const [fullRecordCache, setFullRecordCache] = createSignal<FullRecordCacheState>(
    createFullRecordCacheState(fullRecordScope.sourceRevision, fullRecordScope.store),
  );
  // Reject the previous revision's cache on the read path before the effect reset runs.
  const activeStoreSnapshot = createMemo(() => {
    const cache = fullRecordCache();
    return belongsToSourceRevision(sourceRevision(), cache)
      ? { store: cache.store, version: cache.version }
      : { store: emptyFullRecordStore, version: -1 };
  });

  createEffect(
    () => ({ access: access(), sourceRevision: sourceRevision() }),
    ({ access: nextAccess, sourceRevision: nextRevision }) => {
      if (
        belongsToSourceRevision(nextRevision, fullRecordScope) &&
        fullRecordScope.access === nextAccess
      ) {
        return;
      }

      fullRecordScope.controller.abort();
      fullRecordScope = createFullRecordScope(nextAccess, nextRevision);
      setFullRecordCache(createFullRecordCacheState(nextRevision, fullRecordScope.store));
    },
  );

  onSettled(() => () => {
    fullRecordScope.controller.abort();
  });

  // Runs once per tick per scope: collects every line queued by
  // `requestFullRecord` since the last flush and resolves them with one scan
  // instead of one per record.
  const flushFullRecordScope = (scope: FullRecordScope) => {
    scope.flushScheduled = false;
    if (fullRecordScope !== scope || scope.controller.signal.aborted) {
      scope.pendingLines.clear();
      return;
    }

    const batch = scope.pendingLines;
    scope.pendingLines = new Set();
    if (batch.size === 0 || !scope.access) {
      return;
    }

    for (const lineNumber of batch) {
      scope.inFlightLines.add(lineNumber);
    }

    void scope.access
      .readRecords(batch, scope.controller.signal)
      .then((records) => {
        if (fullRecordScope !== scope || scope.controller.signal.aborted) {
          return;
        }

        const changed = scope.store.add(records.values());
        if (!changed) {
          return;
        }
        setFullRecordCache((current) =>
          fullRecordScope !== scope
            ? current
            : {
                sourceRevision: scope.sourceRevision,
                store: scope.store,
                version:
                  belongsToSourceRevision(scope.sourceRevision, current) &&
                  current.store === scope.store
                    ? current.version + 1
                    : 1,
              },
        );
      })
      // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
      .catch((error: unknown) => {
        if (fullRecordScope === scope && !scope.controller.signal.aborted) {
          reportDiagnostic("source.full-record", error);
          toast.error(t("input.readFailed"));
        }
      })
      .finally(() => {
        if (fullRecordScope === scope) {
          // Clearing the in-flight marks also lets failed lines retry when
          // they scroll back into view.
          for (const lineNumber of batch) {
            scope.inFlightLines.delete(lineNumber);
          }
        }
      });
  };

  const requestFullRecord = (record: JsonlRecord) => {
    const currentAccess = untrack(access);
    if (!currentAccess || record.status !== "preview") {
      return;
    }

    const currentRevision = untrack(sourceRevision);
    const lineNumber = record.lineNumber;
    const scope = fullRecordScope;
    if (
      !belongsToSourceRevision(currentRevision, scope) ||
      scope.access !== currentAccess ||
      scope.store.has(lineNumber) ||
      scope.inFlightLines.has(lineNumber) ||
      scope.pendingLines.has(lineNumber)
    ) {
      return;
    }

    scope.pendingLines.add(lineNumber);
    if (!scope.flushScheduled) {
      scope.flushScheduled = true;
      queueMicrotask(() => flushFullRecordScope(scope));
    }
  };

  const resolveRecord = (record: JsonlRecord) =>
    activeStoreSnapshot().store.get(record.lineNumber) ?? record;

  const resolveRecords = async (
    records: JsonlRecord[],
    signal?: AbortSignal,
    maxBytes?: number,
  ) => {
    signal?.throwIfAborted();
    const currentAccess = access();
    return currentAccess
      ? currentAccess.resolveRecords(records.map(resolveRecord), signal, maxBytes)
      : records;
  };

  return {
    resolveRecord,
    requestFullRecord,
    resolveRecords,
  };
};
