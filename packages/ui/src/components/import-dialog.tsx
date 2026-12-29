import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { useTranslation } from "../i18n/context";
import { Button } from "./button";
import { Dialog } from "./dialog";

interface ImportDialogProps {
  open: boolean;
  dismissible: boolean;
  onClose: () => void;
  children: JSX.Element;
}

export const ImportDialog = (props: ImportDialogProps) => {
  const { t } = useTranslation();

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop class="uq-dialog-backdrop fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-[6px]" />
        <Dialog.Viewport class="fixed inset-0 z-50 flex items-center justify-center p-6">
          <Dialog.Popup class="uq-dialog-popup flex max-h-full w-full max-w-[860px] flex-col overflow-hidden rounded-xl border border-border-medium bg-surface-100 shadow-[var(--shadow-panel)] outline-none">
            <div class="flex items-center gap-3 border-b border-border px-5 py-4">
              <Dialog.Title class="m-0 text-[15px] font-semibold text-text-primary">
                {t("import.title")}
              </Dialog.Title>
              <Dialog.Description class="m-0 text-[12px] text-text-tertiary">
                {t("import.subtitle")}
              </Dialog.Description>
              <span class="flex-1" />
              <Show when={props.dismissible}>
                <Dialog.Close
                  render={(closeProps) => (
                    <Button {...closeProps} variant="outline" size={null} class="h-7 gap-2 px-3">
                      {t("import.back")}
                    </Button>
                  )}
                />
              </Show>
            </div>
            <div class="min-h-0 overflow-y-auto px-5 py-4">{props.children}</div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
