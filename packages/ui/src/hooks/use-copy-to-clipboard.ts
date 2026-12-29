import { createEffect, type Accessor } from "solid-js";
import { toast } from "solid-sonner";
import { useTranslation } from "../i18n/context";
import { writeClipboardText } from "../lib/clipboard";
import { isCopyTextAboveThreshold } from "../lib/copy-limits";
import { reportDiagnostic } from "../lib/diagnostics";
import type { SourceRevision } from "../lib/source-revision";

// Returning null means the caller already handled its own failure, so no
// clipboard write should follow.
export type CopyTextProducer = (signal: AbortSignal) => string | null | Promise<string | null>;

/**
 * Arbitrates every clipboard write behind one monotonic generation, so only
 * the most recently requested copy of the current source can commit. Producing
 * the text can take a file read or a batch of record parses, during which a
 * newer copy, a source switch, or an unmount may have made this one obsolete;
 * the producer signal stops that obsolete work at its source.
 */
export const useCopyToClipboard = (sourceRevision: Accessor<SourceRevision>) => {
  const { t } = useTranslation();
  let generation = 0;
  let controller: AbortController | null = null;

  createEffect(sourceRevision, () => () => {
    generation += 1;
    controller?.abort();
    controller = null;
  });

  return async (produceText: CopyTextProducer) => {
    controller?.abort();
    const nextController = new AbortController();
    controller = nextController;
    const nextGeneration = (generation += 1);
    try {
      const text = await produceText(nextController.signal);
      if (text === null || nextController.signal.aborted || nextGeneration !== generation) {
        return;
      }
      if (isCopyTextAboveThreshold(text)) {
        toast.warning(t("toolbar.copyBlocked"));
        return;
      }

      if (!(await writeClipboardText(text))) {
        toast.error(t("copy.failed"));
      }
    } catch (error) {
      if (!nextController.signal.aborted) {
        reportDiagnostic("copy.build", error);
        toast.error(t("copy.failed"));
      }
    } finally {
      if (controller === nextController) {
        controller = null;
      }
    }
  };
};
