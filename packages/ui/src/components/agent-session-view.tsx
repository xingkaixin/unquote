import { Show, createMemo, createSignal } from "solid-js";
import type { JsonlRecord } from "@unquote/core";
import { useTranslation } from "../i18n/context";
import {
  type AgentDetailSelection,
  type AgentSession,
  type AgentSessionModel,
} from "../lib/agent-session";
import type { PublishedSourceRevision } from "../lib/published-source";
import { AgentConversationPane } from "./agent-conversation-pane";
import { AgentFactsPane } from "./agent-facts-pane";
import { AgentTimelinePane } from "./agent-timeline-pane";
import { deferredComponent } from "./deferred-component";
import { DeferredLoadBoundary } from "./deferred-load-boundary";
import { WorkspaceColumns } from "./workspace-columns";

const TurnReportDialog = deferredComponent(() =>
  import("./turn-report-dialog").then(({ TurnReportDialog }) => TurnReportDialog),
);

// Present only while the parsed Records belong to the current Source Revision.
export interface AgentReportSource {
  source: PublishedSourceRevision;
  records: readonly JsonlRecord[];
}

interface AgentSessionViewProps {
  session: AgentSession;
  model: AgentSessionModel;
  isDesktop: boolean;
  isCompact?: boolean | undefined;
  detailSelection: AgentDetailSelection | null;
  reportSource: AgentReportSource | undefined;
  onDetailSelectionChange: (selection: AgentDetailSelection) => void;
  onOpenRecord: (recordId: string) => void;
}

export const AgentSessionView = (props: AgentSessionViewProps) => {
  const i18n = useTranslation();
  const detail = createMemo(() => props.model.resolveDetail(props.detailSelection));
  const [selectedTurns, setSelectedTurns] = createSignal<ReadonlySet<number>>(new Set());
  const [reportOpen, setReportOpen] = createSignal(false);
  const sortedTurns = createMemo(() => [...selectedTurns()].sort((a, b) => a - b));

  const toggleTurn = (turn: number) =>
    setSelectedTurns((current) => {
      const next = new Set(current);
      if (!next.delete(turn)) next.add(turn);
      return next;
    });

  const selectDetail = (selection: AgentDetailSelection | null) => {
    if (selection) {
      props.onDetailSelectionChange(selection);
    }
  };

  return (
    <div class="uq-agent-shell flex min-h-0 flex-1 flex-col">
      <WorkspaceColumns
        isDesktop={props.isDesktop}
        isCompact={props.isCompact ?? false}
        bottomBarInset={props.isCompact ?? false}
        leftWidth={250}
        leftLabel={i18n.t("agent.timeline")}
        rightWidth={276}
        leftMobileHeight="30vh"
        rightLabel={i18n.t("agent.overview")}
        left={
          <AgentTimelinePane
            events={props.model.events}
            highlightedRecordId={detail()?.recordId}
            onSelectEvent={(eventId) => selectDetail(props.model.selectEvent(eventId))}
          />
        }
        center={
          <AgentConversationPane
            entries={props.model.conversation}
            model={props.model}
            selectedConversationId={detail()?.conversationItem?.id}
            detailSelection={props.detailSelection}
            selectedTurns={selectedTurns()}
            onSelectItem={(itemId) => selectDetail(props.model.selectConversation(itemId))}
            onOpenRecord={(recordId) => props.onOpenRecord(recordId)}
            onToggleTurn={toggleTurn}
            onClearTurns={() => setSelectedTurns(new Set())}
            onExportTurns={props.reportSource ? () => setReportOpen(true) : undefined}
          />
        }
        right={
          <AgentFactsPane
            session={props.session}
            model={props.model}
            onOpenRecord={(recordId) => props.onOpenRecord(recordId)}
          />
        }
      />
      <Show when={reportOpen() ? props.reportSource : undefined}>
        {(activeReportSource) => (
          <DeferredLoadBoundary resetKey="turn-report">
            <Show when={String(activeReportSource().source.sourceRevision)} keyed>
              {(_revision) => (
                <TurnReportDialog
                  source={activeReportSource().source}
                  records={activeReportSource().records}
                  format={props.session.fileType}
                  model={props.model}
                  turns={sortedTurns()}
                  onClose={() => setReportOpen(false)}
                />
              )}
            </Show>
          </DeferredLoadBoundary>
        )}
      </Show>
    </div>
  );
};
