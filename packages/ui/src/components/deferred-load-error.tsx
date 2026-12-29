import WarningIcon from "@phosphor-icons/core/regular/warning.svg?solid";
import { useTranslation } from "../i18n/context";
import { cn } from "../lib/utils";
import { Button } from "./button";

export interface DeferredLoadErrorProps {
  onRetry: () => void;
  class?: string | undefined;
}

export const DeferredLoadError = (props: DeferredLoadErrorProps) => {
  const { t } = useTranslation();

  return (
    <div
      role="alert"
      class={cn(
        "flex min-h-40 flex-1 items-center justify-center px-6 py-10 text-center",
        props.class,
      )}
    >
      <div class="flex max-w-md flex-col items-center gap-3">
        <WarningIcon aria-hidden="true" class="size-4 text-warning" />
        <div class="space-y-1">
          <h2 class="m-0 text-[14px] font-semibold text-text-primary">{t("deferredLoad.title")}</h2>
          <p class="m-0 text-[12px] leading-5 text-text-secondary">
            {t("deferredLoad.description")}
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => props.onRetry()}>
          {t("deferredLoad.retry")}
        </Button>
      </div>
    </div>
  );
};
