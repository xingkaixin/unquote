import type { JSX } from "@solidjs/web";
import { Show, createSignal, onSettled } from "solid-js";
import { toast } from "solid-sonner";
import { useTranslation } from "../i18n/context";
import type { MessageKey } from "../i18n/i18n";
import { writeClipboardText } from "../lib/clipboard";
import { isCopyTextAboveThreshold } from "../lib/copy-limits";
import { downloadBlob } from "../lib/record-export";
import { Button } from "./button";
import { Dialog } from "./dialog";

export interface ReportPreview {
  markdown: string;
  lineNumbers: readonly number[];
  redacted: number;
}

interface ReportDialogProps<Report extends ReportPreview> {
  title: string;
  description: string;
  markdownFileName: string;
  failedMessage: MessageKey;
  canBuild: boolean;
  selection: (invalidate: () => void) => JSX.Element;
  build: (redactions: string, notes: string, signal: AbortSignal) => Promise<Report>;
  extraDownloads?: ((report: Report | null) => JSX.Element) | undefined;
  onClose: () => void;
}

export const reportFieldClass =
  "w-full rounded-md border border-border-medium bg-surface-50 p-2 font-mono text-xs text-text-primary focus-visible:outline-2 focus-visible:outline-accent";

const previewPageSize = 10_000;

export const ReportDialog = <Report extends ReportPreview>(props: ReportDialogProps<Report>) => {
  const { t } = useTranslation();
  const [redactions, setRedactions] = createSignal("");
  const [notes, setNotes] = createSignal("");
  const [result, setResult] = createSignal<Report | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  const [page, setPage] = createSignal(0);
  let operation: AbortController | null = null;

  onSettled(() => () => {
    operation?.abort();
  });

  const invalidate = () => {
    operation?.abort();
    setBusy(false);
    setResult(null);
    setError("");
    setPage(0);
  };

  const updateRedactions = (value: string) => {
    invalidate();
    setRedactions(value);
  };

  const updateNotes = (value: string) => {
    invalidate();
    setNotes(value);
  };

  const run = async () => {
    invalidate();
    const controller = new AbortController();
    operation = controller;
    setBusy(true);
    try {
      const report = await props.build(redactions(), notes(), controller.signal);
      controller.signal.throwIfAborted();
      setResult(() => report);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(t(cause instanceof RangeError ? "report.limit" : props.failedMessage));
      }
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const handleCopyMarkdown = async (markdown: string) => {
    if (isCopyTextAboveThreshold(markdown)) {
      toast.warning(t("toolbar.copyBlocked"));
      return;
    }
    if (await writeClipboardText(markdown)) {
      toast.success(t("report.copiedMarkdown"));
    } else {
      toast.error(t("copy.failed"));
    }
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop class="uq-dialog-backdrop fixed inset-0 z-50 bg-[var(--overlay)]" />
        <Dialog.Viewport class="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
          <Dialog.Popup class="flex max-h-full w-full max-w-[860px] flex-col overflow-hidden rounded-xl border border-border-medium bg-surface-100 text-text-primary shadow-[var(--shadow-panel)]">
            <div class="flex items-center justify-between border-b border-border p-4">
              <Dialog.Title class="text-sm font-semibold">{props.title}</Dialog.Title>
              <Dialog.Close
                render={(closeProps) => (
                  <Button {...closeProps} variant="outline" size="sm">
                    {t("import.back")}
                  </Button>
                )}
              />
            </div>
            <div class="space-y-4 overflow-y-auto p-4">
              <Dialog.Description class="text-xs text-text-secondary">
                {props.description}
              </Dialog.Description>
              {props.selection(invalidate)}
              <label for="report-redact" class="block text-xs">
                {t("report.paths")}
              </label>
              <textarea
                id="report-redact"
                class={`${reportFieldClass} h-20`}
                placeholder="$.headers.authorization"
                value={redactions()}
                onInput={(event) => updateRedactions(event.currentTarget.value)}
                onChange={(event) => updateRedactions(event.currentTarget.value)}
              />
              <p class="text-xs text-text-secondary">{t("report.redactionHint")}</p>
              <label for="report-notes" class="block text-xs">
                {t("report.notes")}
              </label>
              <textarea
                id="report-notes"
                class={`${reportFieldClass} h-20`}
                value={notes()}
                onInput={(event) => updateNotes(event.currentTarget.value)}
                onChange={(event) => updateNotes(event.currentTarget.value)}
              />
              <div class="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy() || !props.canBuild} onClick={() => void run()}>
                  {t(busy() ? "report.building" : "report.preview")}
                </Button>
                <Show when={busy()}>
                  <Button variant="outline" size="sm" onClick={invalidate}>
                    {t("report.cancel")}
                  </Button>
                </Show>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!result()}
                  onClick={() => {
                    const current = result();
                    if (current) {
                      void handleCopyMarkdown(current.markdown);
                    }
                  }}
                >
                  {t("report.copyMarkdown")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!result()}
                  onClick={() => {
                    const current = result();
                    if (current) {
                      downloadBlob(
                        [current.markdown],
                        props.markdownFileName,
                        "text/markdown;charset=utf-8",
                      );
                    }
                  }}
                >
                  {t("report.markdown")}
                </Button>
                {props.extraDownloads?.(result())}
              </div>
              <Show when={error()}>
                {(err) => (
                  <p role="alert" class="text-xs text-error">
                    {err()}
                  </p>
                )}
              </Show>
              <Show when={result()}>
                {(report) => (
                  <section class="space-y-3">
                    <p role="status" class="text-xs">
                      {t("report.summary", {
                        count: report().lineNumbers.length,
                        redacted: report().redacted,
                      })}
                    </p>
                    <pre class="max-h-80 overflow-y-auto whitespace-pre-wrap break-all rounded-md border border-border p-3 font-mono text-xs">
                      {report().markdown.slice(
                        page() * previewPageSize,
                        (page() + 1) * previewPageSize,
                      )}
                    </pre>
                    <Show when={report().markdown.length > previewPageSize}>
                      <div class="flex items-center gap-3 text-xs">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={page() === 0}
                          onClick={() => setPage((current) => current - 1)}
                        >
                          {t("report.previous")}
                        </Button>
                        <span>
                          {page() + 1} / {Math.ceil(report().markdown.length / previewPageSize)}
                        </span>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={(page() + 1) * previewPageSize >= report().markdown.length}
                          onClick={() => setPage((current) => current + 1)}
                        >
                          {t("report.next")}
                        </Button>
                      </div>
                    </Show>
                  </section>
                )}
              </Show>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
