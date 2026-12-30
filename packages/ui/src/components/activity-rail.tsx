import ChatTextIcon from "@phosphor-icons/core/regular/chat-text.svg?solid";
import FileTextIcon from "@phosphor-icons/core/regular/file-text.svg?solid";
import GitDiffIcon from "@phosphor-icons/core/regular/git-diff.svg?solid";
import PulseIcon from "@phosphor-icons/core/regular/pulse.svg?solid";
import ShieldCheckIcon from "@phosphor-icons/core/regular/shield-check.svg?solid";
import TableIcon from "@phosphor-icons/core/regular/table.svg?solid";
import TreeStructureIcon from "@phosphor-icons/core/regular/tree-structure.svg?solid";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { OutputView } from "../lib/output-view";
import { cn } from "../lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export interface ActivityRailProps {
  enabled: boolean;
  outputView: OutputView | null;
  activeOverlay: "import" | "command" | "diff" | "table" | "report" | null;
  onOutputViewChange: (view: OutputView) => void;
  onOpenTable?: (() => void) | undefined;
  onOpenDiff?: (() => void) | undefined;
  onOpenReport?: (() => void) | undefined;
}

interface RailButtonProps {
  label: string;
  active?: boolean | undefined;
  disabled?: boolean | undefined;
  onClick?: (() => void) | undefined;
  children: JSX.Element;
}

const RailButton = (props: RailButtonProps) => (
  <Tooltip>
    <TooltipTrigger
      render={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          disabled={props.disabled}
          aria-label={props.label}
          aria-pressed={props.active ? "true" : undefined}
          onClick={() => props.onClick?.()}
          class={cn(
            "relative inline-flex size-8 items-center justify-center rounded-sm transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-35",
            props.active
              ? "bg-surface-100 text-accent shadow-[var(--shadow-sm)] before:absolute before:-left-1.5 before:bottom-1.5 before:top-1.5 before:w-[2.5px] before:rounded-r-xs before:bg-accent before:content-['']"
              : "text-text-secondary hover:bg-surface-200 hover:text-text-primary",
          )}
        >
          {props.children}
        </button>
      )}
    />
    <TooltipContent>{props.label}</TooltipContent>
  </Tooltip>
);

export const ActivityRail = (props: ActivityRailProps) => {
  const i18n = useTranslation();
  const hasAgentViews = () => props.outputView !== null;

  return (
    <nav
      aria-label={i18n.t("app.views")}
      class="hidden w-11 shrink-0 flex-col items-center gap-1 border-r border-border bg-rail py-2 lg:flex"
    >
      <RailButton
        label={i18n.t("rail.records")}
        active={
          props.enabled && props.activeOverlay === null && (props.outputView ?? "json") === "json"
        }
        disabled={!props.enabled}
        onClick={() => props.onOutputViewChange("json")}
      >
        <TreeStructureIcon class="size-4" aria-hidden="true" />
      </RailButton>
      <Show when={hasAgentViews()}>
        <RailButton
          label={i18n.t("app.tab.agent")}
          active={props.activeOverlay === null && props.outputView === "agent"}
          onClick={() => props.onOutputViewChange("agent")}
        >
          <ChatTextIcon class="size-4" aria-hidden="true" />
        </RailButton>
        <RailButton
          label={i18n.t("app.tab.trajectory")}
          active={props.activeOverlay === null && props.outputView === "trajectory"}
          onClick={() => props.onOutputViewChange("trajectory")}
        >
          <PulseIcon class="size-4" aria-hidden="true" />
        </RailButton>
      </Show>
      <div class="my-1 h-px w-5 bg-border" role="separator" />
      <RailButton
        label={i18n.t("table.title")}
        active={props.activeOverlay === "table"}
        disabled={!props.enabled || !props.onOpenTable}
        onClick={() => props.onOpenTable?.()}
      >
        <TableIcon class="size-4" aria-hidden="true" />
      </RailButton>
      <Show when={props.onOpenDiff}>
        <RailButton
          label={i18n.t("diff.title")}
          active={props.activeOverlay === "diff"}
          onClick={() => props.onOpenDiff?.()}
        >
          <GitDiffIcon class="size-4" aria-hidden="true" />
        </RailButton>
      </Show>
      <RailButton
        label={i18n.t("report.title")}
        active={props.activeOverlay === "report"}
        disabled={!props.enabled || !props.onOpenReport}
        onClick={() => props.onOpenReport?.()}
      >
        <FileTextIcon class="size-4" aria-hidden="true" />
      </RailButton>
      <span class="flex-1" />
      <span class="inline-flex size-8 items-center justify-center text-success" aria-hidden="true">
        <ShieldCheckIcon class="size-4" />
      </span>
    </nav>
  );
};
