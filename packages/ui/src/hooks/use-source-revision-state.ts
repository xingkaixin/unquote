import { createMemo, createSignal, untrack, type Accessor } from "solid-js";
import {
  createSourceRevisionState,
  readSourceRevisionState,
  replaceSourceRevisionState,
  updateSourceRevisionState,
} from "../lib/source-revision";
import type { SourceRevision, SourceRevisionUpdater } from "../lib/source-revision";

export const useSourceRevisionState = <Value>(
  sourceRevision: Accessor<SourceRevision>,
  createInitialValue: () => Value,
) => {
  const initialValue = createMemo(() => {
    sourceRevision();
    return createInitialValue();
  });
  const [storedState, setStoredState] = createSignal(
    createSourceRevisionState(untrack(sourceRevision), untrack(initialValue)),
  );
  const value = createMemo(() =>
    readSourceRevisionState(sourceRevision(), storedState(), initialValue()),
  );

  const updateForRevision = (
    revision: SourceRevision,
    revisionInitialValue: Value,
    updater: SourceRevisionUpdater<Value>,
  ) => {
    setStoredState((current) =>
      updateSourceRevisionState(current, revision, revisionInitialValue, updater),
    );
  };

  const update = (updater: SourceRevisionUpdater<Value>) => {
    updateForRevision(sourceRevision(), initialValue(), updater);
  };

  const replaceForRevision = (revision: SourceRevision, nextValue: Value) => {
    setStoredState((current) => replaceSourceRevisionState(current, revision, nextValue));
  };

  return [value, update, replaceForRevision, updateForRevision] as const;
};
