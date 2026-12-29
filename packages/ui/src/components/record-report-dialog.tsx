import { createSignal, untrack } from "solid-js";
import type { JsonlRecord } from "@unquote/core";
import { useTranslation } from "../i18n/context";
import type { PublishedSourceRevision } from "../lib/published-source";
import { downloadBlob } from "../lib/record-export";
import { buildRecordReport } from "../lib/record-report";
import { Button } from "./button";
import { ReportDialog, reportFieldClass } from "./report-dialog";

interface RecordReportDialogProps {
  source: PublishedSourceRevision;
  records: JsonlRecord[];
  activeLine: number;
  onClose: () => void;
}

export const RecordReportDialog = (props: RecordReportDialogProps) => {
  const { t } = useTranslation();
  const [selection, setSelection] = createSignal(String(untrack(() => props.activeLine)));

  return (
    <ReportDialog
      title={t("report.title")}
      description={t("report.description")}
      markdownFileName="unquote-report.md"
      failedMessage="report.failed"
      canBuild={Boolean(selection().trim())}
      selection={(invalidate) => {
        const updateSelection = (value: string) => {
          invalidate();
          setSelection(value);
        };

        return (
          <>
            <label for="report-lines" class="block text-xs">
              {t("report.lines")}
            </label>
            <input
              id="report-lines"
              class={reportFieldClass}
              value={selection()}
              placeholder="1, 3-5"
              onInput={(event) => updateSelection(event.currentTarget.value)}
              onChange={(event) => updateSelection(event.currentTarget.value)}
            />
          </>
        );
      }}
      build={(redactions, notes, signal) =>
        buildRecordReport(props.source, props.records, selection(), redactions, notes, signal)
      }
      extraDownloads={(report) => (
        <Button
          variant="outline"
          size="sm"
          disabled={!report}
          onClick={() => {
            if (report) {
              downloadBlob([report.jsonl], "unquote-report.jsonl", "application/x-ndjson");
            }
          }}
        >
          {t("report.jsonl")}
        </Button>
      )}
      onClose={() => props.onClose()}
    />
  );
};
