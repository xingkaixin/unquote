import AsteriskIcon from "@phosphor-icons/core/regular/asterisk.svg?solid";
import BracketsCurlyIcon from "@phosphor-icons/core/regular/brackets-curly.svg?solid";
import ChatTextIcon from "@phosphor-icons/core/regular/chat-text.svg?solid";
import FunnelIcon from "@phosphor-icons/core/regular/funnel.svg?solid";
import ListMagnifyingGlassIcon from "@phosphor-icons/core/regular/list-magnifying-glass.svg?solid";
import MagnifyingGlassIcon from "@phosphor-icons/core/regular/magnifying-glass.svg?solid";
import PulseIcon from "@phosphor-icons/core/regular/pulse.svg?solid";
import SparkleIcon from "@phosphor-icons/core/regular/sparkle.svg?solid";
import TextAaIcon from "@phosphor-icons/core/regular/text-aa.svg?solid";
import WarningCircleIcon from "@phosphor-icons/core/regular/warning-circle.svg?solid";
import WrenchIcon from "@phosphor-icons/core/regular/wrench.svg?solid";
import XIcon from "@phosphor-icons/core/regular/x.svg?solid";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { MessageKey } from "../i18n/i18n";
import { isPathLikeQuery } from "../lib/query-interaction";
import type { NestedFilterScope, RecordFilterMode } from "../lib/record-filter";
import type { DomEvent } from "../lib/solid-events";
import { Button } from "./button";
import { Dialog } from "./dialog";

interface CommandPaletteProps {
  open: boolean;
  inputValue: string;
  regex: boolean;
  caseSensitive: boolean;
  jq: boolean;
  matchCount: number;
  pathMatchCount: number;
  visibleCount: number;
  totalCount: number;
  filterMode: RecordFilterMode;
  nestedFilterScope: NestedFilterScope;
  onClose: () => void;
  onInputChange: (value: string) => void;
  onSearch: (value: string) => void;
  onJumpPath: (value: string) => void;
  onRegexChange: (value: boolean) => void;
  onCaseSensitiveChange: (value: boolean) => void;
  onJqChange: (value: boolean) => void;
  onFilterChange: (mode: RecordFilterMode) => void;
}

interface CommandAction {
  id: string;
  label: MessageKey;
  hint?: string;
  icon: typeof MagnifyingGlassIcon;
  active?: boolean;
  run: () => void;
}

const toAriaBool = (value: boolean): "true" | "false" => (value ? "true" : "false");

const filterOptions: Array<{
  mode: RecordFilterMode;
  label: MessageKey;
  icon: typeof MagnifyingGlassIcon;
}> = [
  { mode: "all", label: "filter.all", icon: FunnelIcon },
  { mode: "matches", label: "filter.matches", icon: ListMagnifyingGlassIcon },
  { mode: "errors", label: "filter.errors", icon: WarningCircleIcon },
  { mode: "nested", label: "filter.nested", icon: SparkleIcon },
  { mode: "tool", label: "filter.tools", icon: WrenchIcon },
  { mode: "message", label: "filter.messages", icon: ChatTextIcon },
  { mode: "events", label: "filter.events", icon: PulseIcon },
];

export const CommandPalette = (props: CommandPaletteProps) => {
  const { t } = useTranslation();
  let inputEl: HTMLInputElement | null = null;
  const [commandQuery, setCommandQuery] = createSignal("");
  const [activeIndex, setActiveIndex] = createSignal(0);
  const [actionSelected, setActionSelected] = createSignal(false);
  const pathMode = createMemo(() =>
    isPathLikeQuery(props.inputValue, props.regex ? "regex" : props.jq ? "jq" : "text"),
  );

  createEffect(
    () => props.open,
    (isOpen) => {
      if (!isOpen) return;
      setCommandQuery("");
      setActiveIndex(0);
      setActionSelected(false);
    },
  );

  const actions = createMemo<CommandAction[]>(() =>
    filterOptions.map((option) => ({
      id: `filter-${option.mode}`,
      label:
        option.mode === "nested" && props.nestedFilterScope === "top-level"
          ? "filter.nestedTopLevel"
          : option.label,
      icon: option.icon,
      active: props.filterMode === option.mode,
      run: () => props.onFilterChange(option.mode),
    })),
  );

  const visibleActions = createMemo(() => {
    const query = commandQuery().trim().toLowerCase();
    if (!query) {
      return actions();
    }

    return actions().filter((action) => t(action.label).toLowerCase().includes(query));
  });

  createEffect(
    () => visibleActions().length,
    (length) => {
      setActiveIndex((current) => (length === 0 ? 0 : Math.min(current, length - 1)));
    },
  );

  const activeActionId = () => visibleActions()[activeIndex()]?.id;

  const runPrimary = () => {
    const value = props.inputValue.trim();
    if (!value) {
      visibleActions()[activeIndex()]?.run();
      props.onClose();
      return;
    }

    if (pathMode()) {
      props.onJumpPath(value);
    } else {
      props.onSearch(value);
    }
    props.onClose();
  };

  const runAction = (action: CommandAction) => {
    action.run();
    props.onClose();
  };

  const handleSearchInput = (event: DomEvent<HTMLInputElement, Event>) => {
    setActionSelected(false);
    props.onInputChange(event.currentTarget.value);
  };

  const handleCommandQueryInput = (event: DomEvent<HTMLInputElement, Event>) => {
    setCommandQuery(event.currentTarget.value);
    setActionSelected(event.currentTarget.value.trim().length > 0);
  };

  const handlePaletteKeyDown = (event: KeyboardEvent, preferAction: boolean) => {
    const list = visibleActions();
    if (event.key === "Enter") {
      event.preventDefault();
      const action = list[activeIndex()];
      if (action && (preferAction || actionSelected())) {
        runAction(action);
        return;
      }
      if (!preferAction) runPrimary();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActionSelected(true);
      setActiveIndex((current) => (list.length === 0 ? 0 : (current + 1) % list.length));
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActionSelected(true);
      setActiveIndex((current) =>
        list.length === 0 ? 0 : (current - 1 + list.length) % list.length,
      );
    }
  };

  return (
    <Dialog.Root
      open={props.open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) props.onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop class="uq-dialog-backdrop fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-[6px]" />
        <Dialog.Viewport class="fixed inset-0 z-50 px-3 pt-[16vh]">
          <Dialog.Popup
            initialFocus={() => inputEl}
            class="uq-dialog-popup mx-auto flex max-h-[76vh] w-full max-w-[540px] flex-col overflow-hidden rounded-xl border border-border-medium bg-surface-100 shadow-[var(--shadow-panel)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Dialog.Title class="sr-only">{t("command.palette")}</Dialog.Title>
            <div class="flex items-center gap-2 border-b border-border bg-surface-100 px-[18px] py-4 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-accent">
              <MagnifyingGlassIcon class="size-4 shrink-0 text-text-tertiary" />
              <input
                ref={(el) => {
                  inputEl = el;
                }}
                role="combobox"
                aria-label={t("search.inputLabel")}
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls="command-action-list"
                aria-activedescendant={
                  activeActionId() ? `command-action-${activeActionId()}` : undefined
                }
                value={props.inputValue}
                onInput={handleSearchInput}
                onChange={handleSearchInput}
                onKeyDown={(event) => handlePaletteKeyDown(event, false)}
                placeholder={t("command.placeholder")}
                class="min-w-0 flex-1 bg-transparent font-mono text-[12px] tracking-[0.04em] text-text-primary outline-none placeholder:text-text-tertiary"
              />
              <span
                class={
                  pathMode()
                    ? "shrink-0 rounded-xs border border-unquote-border bg-unquote-soft px-2 py-0.5 font-mono text-[10.5px] font-medium text-unquote"
                    : "shrink-0 rounded-xs bg-surface-200 px-2 py-0.5 font-mono text-[10.5px] font-medium text-text-secondary"
                }
              >
                {t(pathMode() ? "command.pathMode" : "command.searchMode")}
              </span>
              <Dialog.Close
                render={(closeProps) => (
                  <Button
                    {...closeProps}
                    variant="ghost"
                    size="icon"
                    class="uq-icon-button"
                    aria-label={t("command.close")}
                  >
                    <XIcon class="size-3.5" />
                  </Button>
                )}
              />
            </div>
            <div class="flex flex-wrap items-center gap-1.5 border-b border-border px-[18px] py-2">
              <span class="mr-1 font-mono text-[10px] text-text-tertiary">
                {pathMode()
                  ? t("command.pathMatches", { count: props.pathMatchCount })
                  : t("command.searchMatches", { count: props.matchCount })}
              </span>
              <Button
                variant={props.jq ? "secondary" : "ghost"}
                aria-pressed={toAriaBool(props.jq)}
                size={null}
                class="h-7 gap-1.5 px-2"
                onClick={() => props.onJqChange(!props.jq)}
              >
                <BracketsCurlyIcon class="size-3.5" />
                {t("search.jq")}
              </Button>
              <Button
                variant={props.regex ? "secondary" : "ghost"}
                aria-pressed={toAriaBool(props.regex)}
                size={null}
                class="h-7 gap-1.5 px-2"
                onClick={() => props.onRegexChange(!props.regex)}
              >
                <AsteriskIcon class="size-3.5" />
                {t("search.regex")}
              </Button>
              <Button
                variant={props.caseSensitive ? "secondary" : "ghost"}
                aria-pressed={toAriaBool(props.caseSensitive)}
                size={null}
                class="h-7 gap-1.5 px-2"
                onClick={() => props.onCaseSensitiveChange(!props.caseSensitive)}
              >
                <TextAaIcon class="size-3.5" />
                {t("search.caseSensitive")}
              </Button>
              <Button variant="secondary" size="sm" class="ml-auto" onClick={runPrimary}>
                {t(pathMode() ? "path.jump" : "command.search")}
              </Button>
            </div>
            <div class="flex items-center gap-2 px-[18px] py-2">
              <span class="font-mono text-[10px] text-text-tertiary">
                {t("command.visibleRecords", {
                  shown: props.visibleCount,
                  total: props.totalCount,
                })}
              </span>
              <input
                aria-label={t("command.filterCommands")}
                value={commandQuery()}
                onInput={handleCommandQueryInput}
                onChange={handleCommandQueryInput}
                onKeyDown={(event) => handlePaletteKeyDown(event, true)}
                placeholder={t("command.filterCommands")}
                class="ml-auto h-7 w-44 border border-border bg-surface-50 px-2 font-mono uq-text-11 text-text-primary outline-none placeholder:text-text-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>
            <div
              id="command-action-list"
              role="listbox"
              aria-label={t("command.recordFilters")}
              class="min-h-0 overflow-y-auto px-2 pb-2"
            >
              <For each={visibleActions()}>
                {(action, index) => {
                  const Icon = action.icon;
                  return (
                    <button
                      id={`command-action-${action.id}`}
                      type="button"
                      role="option"
                      tabindex={-1}
                      aria-selected={toAriaBool(index() === activeIndex())}
                      class={[
                        "flex w-full items-center gap-2.5 rounded-sm px-3 py-2.5 text-left text-[12.5px] transition-colors",
                        index() === activeIndex()
                          ? "bg-accent-soft font-medium text-text-primary"
                          : "text-text-secondary hover:bg-surface-50",
                        { "text-accent": Boolean(action.active) },
                      ]}
                      onPointerEnter={(event) => {
                        if (event.pointerType === "mouse") {
                          setActiveIndex(index());
                        }
                      }}
                      onClick={() => runAction(action)}
                    >
                      <Icon class="size-3.5 shrink-0" />
                      <span class="min-w-0 flex-1 truncate">{t(action.label)}</span>
                      <Show when={action.active}>
                        <span class="font-mono text-[10px] text-accent">{t("command.active")}</span>
                      </Show>
                    </button>
                  );
                }}
              </For>
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
