import { createEffect, createMemo, createSignal, onSettled, untrack } from "solid-js";
import { toast } from "solid-sonner";
import { useTranslation } from "../i18n/context";
import { mightContainAgentSession } from "../lib/agent-session/probe";
import { isWithinMainThreadBudget } from "../lib/main-thread-budget";
import {
  createParserExecutor,
  parseInitialText,
  pendingParserSnapshot,
  type ParserSnapshot,
  type ParserStateUpdate,
} from "../lib/parser-executor";
import { resolveSourceWork } from "../lib/published-source";
import type { PublishedSourceRevision } from "../lib/published-source";
import { belongsToSourceRevision, commitSourceRevisionResult } from "../lib/source-revision";

export type { ParserSnapshot } from "../lib/parser-executor";

export interface UseParserOptions {
  readonly source: PublishedSourceRevision;
  readonly onAgentSessionDetected?: (() => void) | undefined;
}

export const useParser = (options: UseParserOptions): ParserSnapshot => {
  const { t } = useTranslation();
  const work = createMemo(() => resolveSourceWork(options.source));
  const initialSource = untrack(() => options.source);
  const initialWork = untrack(work);
  const synchronousSource =
    !initialWork.sourceAccess &&
    isWithinMainThreadBudget(initialWork.text.length) &&
    (initialWork.forcedFormat === "json" || !mightContainAgentSession(initialWork.text))
      ? initialSource
      : null;

  const [parserState, setParserState] = createSignal<ParserSnapshot>(
    synchronousSource
      ? {
          sourceRevision: initialWork.sourceRevision,
          ...parseInitialText(initialWork.text, initialWork.forcedFormat),
          recordAppend: null,
        }
      : pendingParserSnapshot(
          initialWork.sourceRevision,
          initialWork.forcedFormat,
          initialWork.sourceAccess !== null,
        ),
  );

  const commitParserState = (update: ParserStateUpdate) => {
    setParserState((current) =>
      commitSourceRevisionResult(current, typeof update === "function" ? update(current) : update),
    );
  };
  const reportFileReadError = () => {
    toast.error(untrack(() => t("input.readFailed")));
  };
  const reportInputTooLarge = () => {
    toast.error(untrack(() => t("input.tooLargeWithoutWorker")));
  };
  const reportAgentSessionDetected = () => {
    options.onAgentSessionDetected?.();
  };
  const executor = createParserExecutor();

  createEffect(
    () => ({ source: options.source, work: work() }),
    ({ source, work: currentWork }) => {
      if (source === synchronousSource) {
        return;
      }

      return executor.run({
        sourceRevision: currentWork.sourceRevision,
        input: currentWork.text,
        forcedFormat: currentWork.forcedFormat,
        sourceFile: currentWork.sourceAccess?.getFile() ?? null,
        commit: commitParserState,
        onReadError: reportFileReadError,
        onTooLarge: reportInputTooLarge,
        onAgentSessionDetected: reportAgentSessionDetected,
      });
    },
  );

  onSettled(() => () => executor.dispose());

  const snapshot = createMemo(() => {
    const currentWork = work();
    const currentState = parserState();
    return belongsToSourceRevision(currentWork.sourceRevision, currentState)
      ? currentState
      : pendingParserSnapshot(
          currentWork.sourceRevision,
          currentWork.forcedFormat,
          currentWork.sourceAccess !== null,
        );
  });

  return {
    get sourceRevision() {
      return snapshot().sourceRevision;
    },
    get result() {
      return snapshot().result;
    },
    get progress() {
      return snapshot().progress;
    },
    get agentSession() {
      return snapshot().agentSession;
    },
    get recordAppend() {
      return snapshot().recordAppend;
    },
  };
};
