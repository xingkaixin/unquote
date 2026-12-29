import XIcon from "@phosphor-icons/core/regular/x.svg?solid";
import { For, Show, createMemo } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { MessageKey } from "../i18n/i18n";
import type { NestedFilterScope, RecordFilterMode } from "../lib/record-filter";
import { Button } from "./button";

export interface RecordFilterBarProps {
  mode: RecordFilterMode;
  onChange: (mode: RecordFilterMode) => void;
  shown: number;
  total: number;
  nestedScope: NestedFilterScope;
}

// `matches` and `errors` stay reachable from the command palette and the status
// bar's failed count; show an active chip here only while one of them is active.
const barFilters: ReadonlyArray<{ mode: RecordFilterMode; label: MessageKey }> = [
  { mode: "all", label: "filter.all" },
  { mode: "tool", label: "filter.tools" },
  { mode: "message", label: "filter.messages" },
  { mode: "events", label: "filter.events" },
  { mode: "nested", label: "filter.nested" },
];

export const RecordFilterBar = (props: RecordFilterBarProps) => {
  const { t } = useTranslation();
  const activeExtraFilter = createMemo<{ mode: RecordFilterMode; label: MessageKey } | null>(() => {
    if (props.mode === "errors") {
      return { mode: "errors", label: "filter.errors" };
    }
    if (props.mode === "matches") {
      return { mode: "matches", label: "filter.matches" };
    }
    return null;
  });

  return (
    <div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface-50 px-3.5 py-1">
      <div class="flex min-w-0 basis-full items-center gap-2 overflow-x-auto py-0.5 sm:flex-1">
        <For each={barFilters}>
          {(filter) => (
            <Button
              type="button"
              variant={props.mode === filter.mode ? "selected" : "outline"}
              size="xs"
              radius="sm"
              class="shrink-0 whitespace-nowrap"
              aria-pressed={props.mode === filter.mode ? "true" : "false"}
              onClick={() => props.onChange(filter.mode)}
            >
              {t(
                filter.mode === "nested" && props.nestedScope === "top-level"
                  ? "filter.nestedTopLevel"
                  : filter.label,
              )}
            </Button>
          )}
        </For>
        <Show when={activeExtraFilter()}>
          {(extra) => (
            <Button
              type="button"
              variant="selected"
              size="xs"
              radius="sm"
              class="shrink-0 whitespace-nowrap"
              aria-pressed="true"
              onClick={() => props.onChange("all")}
            >
              {t(extra().label)}
              <XIcon class="size-3" aria-hidden="true" />
            </Button>
          )}
        </Show>
      </div>
      <span class="shrink-0 whitespace-nowrap font-mono text-[10.5px] text-text-tertiary">
        {t("filter.hint", { shown: props.shown, total: props.total })}
      </span>
    </div>
  );
};
