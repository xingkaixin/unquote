import { createMemo, type Accessor } from "solid-js";
import type { AgentSession } from "../lib/agent-session";
import type { OutputView } from "../lib/output-view";
import type { SourceRevision } from "../lib/source-revision";
import { useSourceRevisionState } from "./use-source-revision-state";

interface OutputViewState {
  selected: OutputView | null;
}

const createInitialOutputViewState = (): OutputViewState => ({
  selected: null,
});

export const useOutputView = (
  sourceRevision: Accessor<SourceRevision>,
  agentSession: Accessor<AgentSession | null>,
) => {
  const [state, , , updateForRevision] = useSourceRevisionState(
    sourceRevision,
    createInitialOutputViewState,
  );
  const hasAgentSession = () => agentSession() !== null;
  const setOutputView = createMemo(() => {
    const revision = sourceRevision();
    const initial = createInitialOutputViewState();
    return (view: OutputView) => {
      updateForRevision(revision, initial, (current) =>
        current.selected === view ? current : { selected: view },
      );
    };
  });

  const outputView = createMemo<OutputView>(() => {
    if (!hasAgentSession()) {
      return "json";
    }
    return state().selected ?? "agent";
  });

  return {
    get outputView() {
      return outputView();
    },
    get setOutputView() {
      return setOutputView();
    },
  };
};
