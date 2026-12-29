import BracketsCurlyIcon from "@phosphor-icons/core/regular/brackets-curly.svg?solid";
import ClipboardTextIcon from "@phosphor-icons/core/regular/clipboard-text.svg?solid";
import DotsThreeIcon from "@phosphor-icons/core/regular/dots-three.svg?solid";
import DownloadSimpleIcon from "@phosphor-icons/core/regular/download-simple.svg?solid";
import ListBulletsIcon from "@phosphor-icons/core/regular/list-bullets.svg?solid";
import MagnifyingGlassIcon from "@phosphor-icons/core/regular/magnifying-glass.svg?solid";
import SlidersHorizontalIcon from "@phosphor-icons/core/regular/sliders-horizontal.svg?solid";
import XIcon from "@phosphor-icons/core/regular/x.svg?solid";
import { For, Show, createEffect, createSignal } from "solid-js";
import { useTranslation } from "../i18n/context";
import { localeRegistry, supportedLocales } from "../i18n/i18n";
import { isOutputView, type OutputView } from "../lib/output-view";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { LocaleToggle } from "./locale-toggle";
import { SearchField, type SearchFieldProps } from "./search-field";
import { Tabs, TabsList, TabsTrigger } from "./tabs";
import { ThemeToggle, type ThemeToggleProps } from "./theme-toggle";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

export interface AppHeaderProps {
  enabled: boolean;
  actionsDisabled?: boolean | undefined;
  isCompact?: boolean | undefined;
  sourceName: string | null;
  sourceStatus?: string | undefined;
  sourceBusy?: boolean | undefined;
  sourceProgress?: number | null | undefined;
  changelogUrl?: string | undefined;
  onClear?: (() => void) | undefined;
  onOpenImport: () => void;
  onOpenTable?: (() => void) | undefined;
  onOpenDiff?: (() => void) | undefined;
  outputView: OutputView | null;
  jsonTabLabel: string;
  onOutputViewChange: (view: OutputView) => void;
  search: SearchFieldProps;
  onOpenCommandPalette: () => void;
  theme: ThemeToggleProps["theme"];
  onThemeChange: ThemeToggleProps["onChange"];
  copyBlocked: boolean;
  onCopyJsonl: () => void;
  onCopyFormattedJson: () => void;
  onExportJsonl: () => void;
  onExportFormattedJson: () => void;
  onOpenReport?: (() => void) | undefined;
}

export const AppHeader = (props: AppHeaderProps) => {
  const i18n = useTranslation();
  const [compactSearchOpen, setCompactSearchOpen] = createSignal(false);
  const [compactSearchEl, setCompactSearchEl] = createSignal<HTMLDivElement | null>(null);

  createEffect(
    () => props.enabled,
    (enabled) => {
      if (!enabled) {
        setCompactSearchOpen(false);
      }
    },
  );

  const showCompactSearch = () =>
    Boolean(props.isCompact) &&
    props.enabled &&
    (compactSearchOpen() || props.search.query.length > 0);

  createEffect(
    () => ({ open: compactSearchOpen(), visible: showCompactSearch(), el: compactSearchEl() }),
    ({ open, visible, el }) => {
      if (open && visible) {
        el?.querySelector<HTMLInputElement>('[data-benchmark-action="search-input"]')?.focus();
      }
    },
  );

  const shortcut = navigator.platform.toLowerCase().includes("mac") ? "⌘K" : "Ctrl K";
  const copyHint = () => (props.copyBlocked ? i18n.t("toolbar.copyBlocked") : undefined);
  const sourceLabel = () =>
    props.sourceName ?? i18n.t(props.enabled ? "source.pasted" : "source.none");
  const tableDisabled = () => !props.enabled || !props.onOpenTable;
  const progressPercent = () =>
    typeof props.sourceProgress === "number"
      ? Math.max(0, Math.min(100, Math.round(props.sourceProgress * 100)))
      : null;

  const ExportMenu = () => (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(triggerProps) => (
          <Button
            {...triggerProps}
            size={props.isCompact ? "icon" : "sm"}
            class="uq-icon-button shrink-0 whitespace-nowrap"
            disabled={!props.enabled || Boolean(props.actionsDisabled)}
            aria-label={i18n.t("toolbar.export")}
            title={i18n.t("toolbar.export")}
          >
            <DownloadSimpleIcon class="size-4 sm:hidden" aria-hidden="true" />
            <span class="hidden sm:flex">{i18n.t("toolbar.export")}</span>
          </Button>
        )}
      />
      <DropdownMenuContent align="end">
        <Show when={props.onOpenReport}>
          <DropdownMenuItem onClick={() => props.onOpenReport?.()}>
            {i18n.t("report.title")}
          </DropdownMenuItem>
        </Show>
        <DropdownMenuItem title={copyHint()} onClick={() => props.onCopyJsonl()}>
          <ListBulletsIcon class="mr-2 size-3.5" />
          {i18n.t("toolbar.copyJsonl")}
        </DropdownMenuItem>
        <DropdownMenuItem title={copyHint()} onClick={() => props.onCopyFormattedJson()}>
          <ClipboardTextIcon class="mr-2 size-3.5" />
          {i18n.t("toolbar.copyFormattedJson")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => props.onExportJsonl()}>
          <DownloadSimpleIcon class="mr-2 size-3.5" />
          {i18n.t("toolbar.exportJsonl")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => props.onExportFormattedJson()}>
          <BracketsCurlyIcon class="mr-2 size-3.5" />
          {i18n.t("toolbar.exportJson")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <Show
      when={props.isCompact}
      fallback={
        <header class="uq-safe-top flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface-100 px-3 py-2">
          <div class="m-0 hidden shrink-0 font-mono text-[12.5px] font-bold tracking-[var(--tracking-tag)] text-text-primary sm:flex">
            UNQUOTE
          </div>
          <Show when={props.outputView}>
            {(view) => (
              <Tabs
                class="basis-full shrink-0 sm:basis-auto"
                value={view()}
                onValueChange={(value) => {
                  if (typeof value !== "string" || !isOutputView(value)) {
                    return;
                  }
                  props.onOutputViewChange(value);
                }}
              >
                <TabsList>
                  <TabsTrigger value="agent" data-output-tab="agent">
                    {i18n.t("app.tab.agent")}
                  </TabsTrigger>
                  <TabsTrigger value="trajectory" data-output-tab="trajectory">
                    {i18n.t("app.tab.trajectory")}
                  </TabsTrigger>
                  <TabsTrigger value="json" data-output-tab="json" translate="no">
                    {props.jsonTabLabel}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            )}
          </Show>
          <div class="flex min-w-64 basis-full items-center gap-1.5 rounded-md border border-border-medium bg-surface-50 px-2.5 sm:flex-1">
            <SearchField {...props.search} />
            <Tooltip>
              <TooltipTrigger
                render={(triggerProps) => (
                  <button
                    {...triggerProps}
                    type="button"
                    class="shrink-0 rounded-xs border border-border px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
                    onClick={() => props.onOpenCommandPalette()}
                    disabled={!props.enabled || Boolean(props.actionsDisabled)}
                    aria-label={i18n.t("command.openShort")}
                  >
                    <span aria-hidden="true">{shortcut}</span>
                  </button>
                )}
              />
              <TooltipContent>{`${i18n.t("command.open")} · ${shortcut}`}</TooltipContent>
            </Tooltip>
          </div>
          <div class="ml-auto flex min-w-0 basis-full items-center justify-between gap-2 sm:basis-auto">
            <button
              type="button"
              class="flex h-7 min-w-0 max-w-40 flex-1 items-center gap-2 whitespace-nowrap rounded-md border border-border-medium bg-surface-50 px-2.5 text-text-secondary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              onClick={() => props.onOpenImport()}
              // Names the button after what it shows: adjacent spans would otherwise
              // run together into "payload.jsonlChange" (WCAG 2.5.3 Label in Name).
              aria-label={`${sourceLabel()} ${i18n.t("source.change")}`}
            >
              <span class="shrink-0 font-mono text-[11px] text-accent" aria-hidden="true">
                ◍
              </span>
              <span class="min-w-0 truncate font-mono text-[11px]">{sourceLabel()}</span>
              <span class="hidden shrink-0 font-mono text-[10px] text-text-tertiary sm:flex">
                {i18n.t("source.change")}
              </span>
            </button>
            <div class="hidden items-center gap-2 sm:flex">
              <Button
                class="shrink-0 whitespace-nowrap"
                variant="outline"
                size="sm"
                disabled={tableDisabled()}
                onClick={() => props.onOpenTable?.()}
              >
                {i18n.t("table.title")}
              </Button>
              <Show when={props.onOpenDiff}>
                <Button
                  class="shrink-0 whitespace-nowrap"
                  variant="outline"
                  size="sm"
                  onClick={() => props.onOpenDiff?.()}
                >
                  {i18n.t("diff.title")}
                </Button>
              </Show>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={(triggerProps) => (
                  <Button
                    {...triggerProps}
                    size="icon"
                    class="uq-icon-button shrink-0 sm:hidden"
                    aria-label={i18n.t("toolbar.more")}
                  >
                    <DotsThreeIcon class="size-4" />
                  </Button>
                )}
              />
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={tableDisabled()} onClick={() => props.onOpenTable?.()}>
                  {i18n.t("table.title")}
                </DropdownMenuItem>
                <Show when={props.onOpenDiff}>
                  <DropdownMenuItem onClick={() => props.onOpenDiff?.()}>
                    {i18n.t("diff.title")}
                  </DropdownMenuItem>
                </Show>
              </DropdownMenuContent>
            </DropdownMenu>
            <LocaleToggle />
            <ThemeToggle theme={props.theme} onChange={(next) => props.onThemeChange(next)} />
            <ExportMenu />
          </div>
        </header>
      }
    >
      <header class="uq-safe-top flex shrink-0 flex-col gap-2 border-b border-border bg-surface-100 px-3 py-2">
        <div class="flex w-full items-center gap-1.5">
          <Show
            when={props.enabled}
            fallback={
              <>
                <div class="m-0 shrink-0 font-mono text-[12.5px] font-bold tracking-[var(--tracking-tag)] text-text-primary">
                  UNQUOTE
                </div>
                <span class="flex-1" />
              </>
            }
          >
            <button
              type="button"
              class="uq-source-pill flex h-7 min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-md border border-border-medium bg-surface-50 px-2.5 text-text-secondary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              onClick={() => props.onOpenImport()}
              aria-label={`${sourceLabel()} ${i18n.t("source.change")}`}
            >
              <span class="shrink-0 font-mono text-[11px] text-accent" aria-hidden="true">
                ◍
              </span>
              <span class="min-w-0 truncate font-mono text-[11px]">{sourceLabel()}</span>
            </button>
          </Show>
          <Show when={props.enabled} fallback={<LocaleToggle />}>
            <Button
              type="button"
              size="icon"
              class="uq-icon-button shrink-0"
              disabled={Boolean(props.actionsDisabled)}
              aria-label={i18n.t("toolbar.searchToggle")}
              aria-expanded={showCompactSearch() ? "true" : "false"}
              onClick={() => {
                if (showCompactSearch()) {
                  if (props.search.query.length > 0) {
                    props.search.onClearQuery();
                  }
                  setCompactSearchOpen(false);
                } else {
                  setCompactSearchOpen(true);
                }
              }}
            >
              <Show
                when={showCompactSearch()}
                fallback={<MagnifyingGlassIcon class="size-4" aria-hidden="true" />}
              >
                <XIcon class="size-4" aria-hidden="true" />
              </Show>
            </Button>
          </Show>
          <ThemeToggle theme={props.theme} onChange={(next) => props.onThemeChange(next)} />
          <Show when={props.enabled}>
            <ExportMenu />
          </Show>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={(triggerProps) => (
                <Button
                  {...triggerProps}
                  size="icon"
                  class="uq-icon-button shrink-0"
                  aria-label={i18n.t("toolbar.more")}
                >
                  <DotsThreeIcon class="size-4" />
                </Button>
              )}
            />
            <DropdownMenuContent align="end">
              <Show when={props.enabled}>
                <DropdownMenuItem
                  disabled={Boolean(props.actionsDisabled)}
                  onClick={() => props.onOpenCommandPalette()}
                >
                  {i18n.t("command.open")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={tableDisabled()} onClick={() => props.onOpenTable?.()}>
                  {i18n.t("table.title")}
                </DropdownMenuItem>
              </Show>
              <Show when={props.onOpenDiff}>
                <DropdownMenuItem onClick={() => props.onOpenDiff?.()}>
                  {i18n.t("diff.title")}
                </DropdownMenuItem>
              </Show>
              <Show when={props.enabled}>
                <DropdownMenuRadioGroup value={i18n.locale} onValueChange={i18n.setLocale}>
                  <For each={supportedLocales}>
                    {(optionLocale) => (
                      <DropdownMenuRadioItem value={optionLocale}>
                        {i18n.t(localeRegistry[optionLocale].label)}
                      </DropdownMenuRadioItem>
                    )}
                  </For>
                </DropdownMenuRadioGroup>
              </Show>
              <Show when={props.changelogUrl}>
                {(url) => (
                  <DropdownMenuItem onClick={() => window.location.assign(url())}>
                    {i18n.t("app.changelog")}
                  </DropdownMenuItem>
                )}
              </Show>
              <Show when={props.enabled && props.onClear}>
                <DropdownMenuItem onClick={() => props.onClear?.()}>
                  {i18n.t("status.clear")}
                </DropdownMenuItem>
              </Show>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <Show when={showCompactSearch()}>
          <div
            ref={(el) => setCompactSearchEl(el)}
            class="flex w-full items-center gap-1.5 rounded-md border border-border-medium bg-surface-50 px-2.5"
          >
            <SearchField {...props.search} />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              class="uq-icon-button shrink-0"
              disabled={!props.enabled || Boolean(props.actionsDisabled)}
              aria-label={i18n.t("command.openShort")}
              onClick={() => props.onOpenCommandPalette()}
            >
              <SlidersHorizontalIcon class="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </Show>
        <div
          aria-live="polite"
          class={
            props.sourceBusy && props.sourceStatus
              ? "flex w-full items-center gap-2 font-mono text-[10.5px] text-text-secondary"
              : "sr-only"
          }
        >
          <Show when={props.sourceBusy && props.sourceStatus}>
            <span class="min-w-0 flex-1 truncate">{props.sourceStatus}</span>
            <span class="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-surface-200">
              <span
                class={
                  progressPercent() === null
                    ? "uq-motion-progress uq-motion-pulse block h-full w-1/2 animate-pulse rounded-full bg-accent"
                    : "uq-motion-progress block h-full w-full origin-left rounded-full bg-accent transition-transform duration-150 ease-[var(--ease-out)]"
                }
                style={
                  progressPercent() === null
                    ? undefined
                    : { transform: `scaleX(${progressPercent()! / 100})` }
                }
              />
            </span>
          </Show>
        </div>
      </header>
    </Show>
  );
};
