import { Dialog } from "./dialog";
import AsteriskIcon from "@phosphor-icons/core/regular/asterisk.svg?react";
import BracketsCurlyIcon from "@phosphor-icons/core/regular/brackets-curly.svg?react";
import ChatTextIcon from "@phosphor-icons/core/regular/chat-text.svg?react";
import FunnelIcon from "@phosphor-icons/core/regular/funnel.svg?react";
import ListMagnifyingGlassIcon from "@phosphor-icons/core/regular/list-magnifying-glass.svg?react";
import MagnifyingGlassIcon from "@phosphor-icons/core/regular/magnifying-glass.svg?react";
import PulseIcon from "@phosphor-icons/core/regular/pulse.svg?react";
import SparkleIcon from "@phosphor-icons/core/regular/sparkle.svg?react";
import TextAaIcon from "@phosphor-icons/core/regular/text-aa.svg?react";
import WarningCircleIcon from "@phosphor-icons/core/regular/warning-circle.svg?react";
import WrenchIcon from "@phosphor-icons/core/regular/wrench.svg?react";
import XIcon from "@phosphor-icons/core/regular/x.svg?react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { NestedFilterScope, RecordFilterMode } from "../lib/record-filter";
import { isPathLikeQuery } from "../lib/query-interaction";
import type { MessageKey } from "../i18n/i18n";
import { useTranslation } from "../i18n/context";
import { Button } from "./button";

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

export const CommandPalette = ({
  open,
  inputValue,
  regex,
  caseSensitive,
  jq,
  matchCount,
  pathMatchCount,
  visibleCount,
  totalCount,
  filterMode,
  nestedFilterScope,
  onClose,
  onInputChange,
  onSearch,
  onJumpPath,
  onRegexChange,
  onCaseSensitiveChange,
  onJqChange,
  onFilterChange,
}: CommandPaletteProps) => {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [commandQuery, setCommandQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [actionSelected, setActionSelected] = useState(false);
  const pathMode = isPathLikeQuery(inputValue, regex ? "regex" : jq ? "jq" : "text");

  useEffect(() => {
    if (!open) return;
    setCommandQuery("");
    setActiveIndex(0);
    setActionSelected(false);
  }, [open]);

  const actions = useMemo<CommandAction[]>(
    () =>
      filterOptions.map((option) => ({
        id: `filter-${option.mode}`,
        label:
          option.mode === "nested" && nestedFilterScope === "top-level"
            ? "filter.nestedTopLevel"
            : option.label,
        icon: option.icon,
        active: filterMode === option.mode,
        run: () => onFilterChange(option.mode),
      })),
    [filterMode, nestedFilterScope, onFilterChange],
  );

  const visibleActions = useMemo(() => {
    const query = commandQuery.trim().toLowerCase();
    if (!query) {
      return actions;
    }

    return actions.filter((action) => t(action.label).toLowerCase().includes(query));
  }, [actions, commandQuery, t]);

  useEffect(() => {
    setActiveIndex((current) =>
      visibleActions.length === 0 ? 0 : Math.min(current, visibleActions.length - 1),
    );
  }, [visibleActions.length]);

  const activeActionId = visibleActions[activeIndex]?.id;

  const runPrimary = () => {
    const value = inputValue.trim();
    if (!value) {
      visibleActions[activeIndex]?.run();
      onClose();
      return;
    }

    if (pathMode) {
      onJumpPath(value);
    } else {
      onSearch(value);
    }
    onClose();
  };

  const runAction = (action: CommandAction) => {
    action.run();
    onClose();
  };

  const handlePaletteKeyDown = (event: KeyboardEvent<HTMLInputElement>, preferAction: boolean) => {
    if (event.key === "Enter") {
      event.preventDefault();
      const action = visibleActions[activeIndex];
      if (action && (preferAction || actionSelected)) {
        runAction(action);
        return;
      }
      if (!preferAction) runPrimary();
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActionSelected(true);
      setActiveIndex((current) =>
        visibleActions.length === 0 ? 0 : (current + 1) % visibleActions.length,
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActionSelected(true);
      setActiveIndex((current) =>
        visibleActions.length === 0
          ? 0
          : (current - 1 + visibleActions.length) % visibleActions.length,
      );
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="uq-dialog-backdrop fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-[6px]" />
        <Dialog.Viewport className="fixed inset-0 z-50 px-3 pt-[16vh]">
          <Dialog.Popup
            initialFocus={inputRef}
            className="uq-dialog-popup mx-auto flex max-h-[76vh] w-full max-w-[540px] flex-col overflow-hidden rounded-xl border border-border-medium bg-surface-100 shadow-[var(--shadow-panel)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <Dialog.Title className="sr-only">{t("command.palette")}</Dialog.Title>
            <div className="flex items-center gap-2 border-b border-border bg-surface-100 px-[18px] py-4 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-accent">
              <MagnifyingGlassIcon className="size-4 shrink-0 text-text-tertiary" />
              <input
                ref={inputRef}
                role="combobox"
                aria-label={t("search.inputLabel")}
                aria-autocomplete="list"
                aria-expanded="true"
                aria-controls="command-action-list"
                aria-activedescendant={
                  activeActionId ? `command-action-${activeActionId}` : undefined
                }
                value={inputValue}
                onChange={(event) => {
                  setActionSelected(false);
                  onInputChange(event.target.value);
                }}
                onKeyDown={(event) => handlePaletteKeyDown(event, false)}
                placeholder={t("command.placeholder")}
                className="min-w-0 flex-1 bg-transparent font-mono text-[12px] tracking-[0.04em] text-text-primary outline-none placeholder:text-text-tertiary"
              />
              <span className="shrink-0 bg-surface-200 px-2 py-1 font-mono text-[10px] uppercase tracking-[0.08em] text-text-secondary">
                {t(pathMode ? "command.pathMode" : "command.searchMode")}
              </span>
              <Dialog.Close
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="uq-icon-button"
                    aria-label={t("command.close")}
                  >
                    <XIcon className="size-3.5" />
                  </Button>
                }
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-[18px] py-2">
              <span className="mr-1 font-mono text-[10px] text-text-tertiary">
                {pathMode
                  ? t("command.pathMatches", { count: pathMatchCount })
                  : t("command.searchMatches", { count: matchCount })}
              </span>
              <Button
                variant={jq ? "secondary" : "ghost"}
                aria-pressed={jq}
                size={null}
                className="h-7 gap-1.5 px-2"
                onClick={() => onJqChange(!jq)}
              >
                <BracketsCurlyIcon className="size-3.5" />
                {t("search.jq")}
              </Button>
              <Button
                variant={regex ? "secondary" : "ghost"}
                aria-pressed={regex}
                size={null}
                className="h-7 gap-1.5 px-2"
                onClick={() => onRegexChange(!regex)}
              >
                <AsteriskIcon className="size-3.5" />
                {t("search.regex")}
              </Button>
              <Button
                variant={caseSensitive ? "secondary" : "ghost"}
                aria-pressed={caseSensitive}
                size={null}
                className="h-7 gap-1.5 px-2"
                onClick={() => onCaseSensitiveChange(!caseSensitive)}
              >
                <TextAaIcon className="size-3.5" />
                {t("search.caseSensitive")}
              </Button>
              <Button variant="secondary" size="sm" className="ml-auto" onClick={runPrimary}>
                {t(pathMode ? "path.jump" : "command.search")}
              </Button>
            </div>
            <div className="flex items-center gap-2 px-[18px] py-2">
              <span className="font-mono text-[10px] text-text-tertiary">
                {t("command.visibleRecords", { shown: visibleCount, total: totalCount })}
              </span>
              <input
                aria-label={t("command.filterCommands")}
                value={commandQuery}
                onChange={(event) => {
                  setCommandQuery(event.target.value);
                  setActionSelected(event.target.value.trim().length > 0);
                }}
                onKeyDown={(event) => handlePaletteKeyDown(event, true)}
                placeholder={t("command.filterCommands")}
                className="ml-auto h-7 w-44 border border-border bg-surface-50 px-2 font-mono uq-text-11 text-text-primary outline-none placeholder:text-text-tertiary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              />
            </div>
            <div
              id="command-action-list"
              role="listbox"
              aria-label={t("command.recordFilters")}
              className="min-h-0 overflow-y-auto px-2 pb-2"
            >
              {visibleActions.map((action, index) => {
                const Icon = action.icon;
                return (
                  <button
                    key={action.id}
                    id={`command-action-${action.id}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={index === activeIndex}
                    className={`flex w-full items-center gap-2 px-4 py-3 text-left font-mono uq-text-11 uppercase tracking-[0.08em] ${
                      index === activeIndex
                        ? "bg-surface-50 text-text-primary shadow-[inset_2px_0_0_var(--color-accent)]"
                        : "text-text-secondary"
                    } ${action.active ? "text-accent" : ""}`}
                    onPointerEnter={(event) => {
                      if (event.pointerType === "mouse") {
                        setActiveIndex(index);
                      }
                    }}
                    onClick={() => runAction(action)}
                  >
                    <Icon className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{t(action.label)}</span>
                    {action.active ? (
                      <span className="font-mono text-[10px] text-accent">
                        {t("command.active")}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
