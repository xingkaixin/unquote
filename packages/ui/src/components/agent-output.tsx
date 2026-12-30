import { Match, Switch, createMemo, onSettled } from "solid-js";
import type { JsonlRecord } from "@unquote/core";
import {
  useDeferredComponent,
  type DeferredRenderComponent,
} from "../hooks/use-deferred-component";
import type { AgentDetailSelection, AgentSession } from "../lib/agent-session/session-types";
import type { AgentSessionModel } from "../lib/agent-session/model-types";
import { createAgentSessionModel } from "../lib/agent-session/model";
import type { TrajectoryFilters } from "../lib/trajectory-filters";
import type { OutputView } from "../lib/output-view";
import type { AgentTrajectoryViewProps } from "./agent-trajectory-view";
import { AgentSessionView, type AgentReportSource } from "./agent-session-view";
import { DeferredLoadError } from "./deferred-load-error";

let loadedAgentTrajectoryView: DeferredRenderComponent<AgentTrajectoryViewProps> | null = null;

let trajectoryViewPromise: Promise<DeferredRenderComponent<AgentTrajectoryViewProps>> | null = null;

// Reuse the derived model across JSON <-> Agent/Trajectory tab switches for the
// same parsed session so neither tool lifecycle nor trajectory rebuilds twice.
const modelBySession = new WeakMap<AgentSession, AgentSessionModel>();

const getAgentSessionModel = (session: AgentSession) => {
  let model = modelBySession.get(session);
  if (!model) {
    model = createAgentSessionModel(session);
    modelBySession.set(session, model);
  }
  return model;
};

const loadAgentTrajectoryView = (): Promise<DeferredRenderComponent<AgentTrajectoryViewProps>> => {
  trajectoryViewPromise ??= import("./agent-trajectory-view").then(
    ({ AgentTrajectoryView }) => {
      loadedAgentTrajectoryView = AgentTrajectoryView;
      return AgentTrajectoryView;
    },
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Loader rejections are not restricted to Error instances.
    (error: unknown) => {
      trajectoryViewPromise = null;
      throw error;
    },
  );
  return trajectoryViewPromise;
};

interface AgentOutputProps {
  session: AgentSession;
  outputView: Exclude<OutputView, "json">;
  isDesktop: boolean;
  isCompact?: boolean | undefined;
  filters: TrajectoryFilters;
  detailSelection: AgentDetailSelection | null;
  reportSource: AgentReportSource | undefined;
  resolveRecordById: (recordId: string) => JsonlRecord | null;
  requestFullRecordById: (recordId: string) => void;
  onDetailSelectionChange: (selection: AgentDetailSelection) => void;
  onOpenRecord: (recordId: string) => void;
  onOpenTrajectoryRecord: (selection: AgentDetailSelection, recordId: string) => void;
}

export const AgentOutput = (props: AgentOutputProps) => {
  const model = createMemo(() => getAgentSessionModel(props.session));
  const trajectoryView = useDeferredComponent(
    loadAgentTrajectoryView,
    () => props.outputView === "trajectory" && loadedAgentTrajectoryView === null,
  );
  const resolvedTrajectoryView = () => loadedAgentTrajectoryView ?? trajectoryView.component();

  onSettled(() => {
    void loadAgentTrajectoryView().catch(() => undefined);
  });

  return (
    <Switch>
      <Match when={props.outputView === "agent"}>
        <AgentSessionView
          session={props.session}
          model={model()}
          isDesktop={props.isDesktop}
          isCompact={props.isCompact ?? false}
          detailSelection={props.detailSelection}
          reportSource={props.reportSource}
          onDetailSelectionChange={(selection) => props.onDetailSelectionChange(selection)}
          onOpenRecord={(recordId) => props.onOpenRecord(recordId)}
        />
      </Match>
      <Match when={trajectoryView.failed()}>
        <DeferredLoadError onRetry={() => trajectoryView.retry()} />
      </Match>
      <Match when={resolvedTrajectoryView()} keyed>
        {(LoadedAgentTrajectoryView) => (
          <LoadedAgentTrajectoryView
            model={model()}
            resolveRecordById={(recordId) => props.resolveRecordById(recordId)}
            requestFullRecordById={(recordId) => props.requestFullRecordById(recordId)}
            isDesktop={props.isDesktop}
            isCompact={props.isCompact ?? false}
            filters={props.filters}
            detailSelection={props.detailSelection}
            onDetailSelectionChange={(selection) => props.onDetailSelectionChange(selection)}
            onOpenRecord={(selection, recordId) =>
              props.onOpenTrajectoryRecord(selection, recordId)
            }
          />
        )}
      </Match>
    </Switch>
  );
};
