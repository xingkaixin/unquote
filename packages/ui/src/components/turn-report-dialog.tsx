import { createSignal } from "solid-js";
import type { JsonlRecord } from "@unquote/core";
import { useTranslation } from "../i18n/context";
import type { AgentSession, AgentSessionModel } from "../lib/agent-session";
import type { PublishedSourceRevision } from "../lib/published-source";
import { buildTurnReport } from "../lib/turn-report";
import { ReportDialog } from "./report-dialog";

export interface TurnReportDialogProps {
  source: PublishedSourceRevision;
  records: readonly JsonlRecord[];
  format: AgentSession["fileType"];
  model: AgentSessionModel;
  turns: readonly number[];
  onClose: () => void;
}

export const TurnReportDialog = (props: TurnReportDialogProps) => {
  const { t } = useTranslation();
  const [includeReasoning, setIncludeReasoning] = createSignal(false);

  return (
    <ReportDialog
      title={t("turnReport.title")}
      description={t("turnReport.description")}
      markdownFileName="unquote-turns.md"
      failedMessage="turnReport.failed"
      canBuild={props.turns.length > 0}
      selection={(invalidate) => (
        <>
          <p class="text-xs">{t("turnReport.turns", { turns: props.turns.join(", ") })}</p>
          <label class="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={includeReasoning()}
              onChange={(event) => {
                invalidate();
                setIncludeReasoning(event.currentTarget.checked);
              }}
            />
            {t("turnReport.reasoning")}
          </label>
        </>
      )}
      build={(redactions, notes, signal) =>
        buildTurnReport(
          props.source,
          props.records,
          props.format,
          props.model,
          props.turns,
          { redactions, notes, includeReasoning: includeReasoning() },
          signal,
        )
      }
      onClose={() => props.onClose()}
    />
  );
};
