import { useEffect, useRef, useState } from "react";
import BracketsCurlyIcon from "@phosphor-icons/core/regular/brackets-curly.svg?react";
import ClipboardTextIcon from "@phosphor-icons/core/regular/clipboard-text.svg?react";
import DownloadSimpleIcon from "@phosphor-icons/core/regular/download-simple.svg?react";
import DotsThreeIcon from "@phosphor-icons/core/regular/dots-three.svg?react";
import ListBulletsIcon from "@phosphor-icons/core/regular/list-bullets.svg?react";
import MagnifyingGlassIcon from "@phosphor-icons/core/regular/magnifying-glass.svg?react";
import SlidersHorizontalIcon from "@phosphor-icons/core/regular/sliders-horizontal.svg?react";
import XIcon from "@phosphor-icons/core/regular/x.svg?react";
import { useTranslation } from "../i18n/context";
import { localeRegistry, supportedLocales } from "../i18n/i18n";
import { isOutputView, type OutputView } from "../lib/output-view";
import type { ThemeToggleProps } from "./theme-toggle";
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
import { ThemeToggle } from "./theme-toggle";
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
  onOpenDiff?: () => void;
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

export const AppHeader = ({
  enabled,
  actionsDisabled = false,
  isCompact = false,
  sourceName,
  sourceStatus,
  sourceBusy = false,
  sourceProgress = null,
  changelogUrl,
  onClear,
  onOpenImport,
  onOpenTable,
  onOpenDiff,
  outputView,
  jsonTabLabel,
  onOutputViewChange,
  search,
  onOpenCommandPalette,
  theme,
  onThemeChange,
  copyBlocked,
  onCopyJsonl,
  onCopyFormattedJson,
  onExportJsonl,
  onExportFormattedJson,
  onOpenReport,
}: AppHeaderProps) => {
  const { locale, setLocale, t } = useTranslation();
  const [compactSearchOpen, setCompactSearchOpen] = useState(false);
  const compactSearchRef = useRef<HTMLDivElement>(null);
  if (!enabled && compactSearchOpen) {
    setCompactSearchOpen(false);
  }
  const showCompactSearch = isCompact && enabled && (compactSearchOpen || search.query.length > 0);

  useEffect(() => {
    if (compactSearchOpen && showCompactSearch) {
      compactSearchRef.current
        ?.querySelector<HTMLInputElement>('[data-benchmark-action="search-input"]')
        ?.focus();
    }
  }, [compactSearchOpen, showCompactSearch]);

  const shortcut = navigator.platform.toLowerCase().includes("mac") ? "⌘K" : "Ctrl K";
  const copyHint = copyBlocked ? t("toolbar.copyBlocked") : undefined;
  const sourceLabel = sourceName ?? t(enabled ? "source.pasted" : "source.none");
  const tableDisabled = !enabled || !onOpenTable;
  const progressPercent =
    typeof sourceProgress === "number"
      ? Math.max(0, Math.min(100, Math.round(sourceProgress * 100)))
      : null;

  const exportMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            size={isCompact ? "icon" : "sm"}
            className="uq-icon-button shrink-0 whitespace-nowrap"
            disabled={!enabled || actionsDisabled}
            aria-label={t("toolbar.export")}
            title={t("toolbar.export")}
          >
            <DownloadSimpleIcon className="size-4 sm:hidden" aria-hidden="true" />
            <span className="hidden sm:flex">{t("toolbar.export")}</span>
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        {onOpenReport ? (
          <DropdownMenuItem onClick={onOpenReport}>{t("report.title")}</DropdownMenuItem>
        ) : null}
        <DropdownMenuItem title={copyHint} onClick={onCopyJsonl}>
          <ListBulletsIcon className="mr-2 size-3.5" />
          {t("toolbar.copyJsonl")}
        </DropdownMenuItem>
        <DropdownMenuItem title={copyHint} onClick={onCopyFormattedJson}>
          <ClipboardTextIcon className="mr-2 size-3.5" />
          {t("toolbar.copyFormattedJson")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onExportJsonl}>
          <DownloadSimpleIcon className="mr-2 size-3.5" />
          {t("toolbar.exportJsonl")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onExportFormattedJson}>
          <BracketsCurlyIcon className="mr-2 size-3.5" />
          {t("toolbar.exportJson")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (isCompact) {
    return (
      <header className="uq-safe-top flex shrink-0 flex-col gap-2 border-b border-border bg-surface-100 px-3 py-2">
        <div className="flex w-full items-center gap-1.5">
          {enabled ? (
            <button
              type="button"
              className="uq-source-pill flex h-7 min-w-0 flex-1 items-center gap-2 whitespace-nowrap rounded-md border border-border-medium bg-surface-50 px-2.5 text-text-secondary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              onClick={onOpenImport}
              aria-label={`${sourceLabel} ${t("source.change")}`}
            >
              <span className="shrink-0 font-mono text-[11px] text-accent" aria-hidden="true">
                ◍
              </span>
              <span className="min-w-0 truncate font-mono text-[11px]">{sourceLabel}</span>
            </button>
          ) : (
            <>
              <div className="m-0 shrink-0 font-mono text-[12.5px] font-bold tracking-[var(--tracking-tag)] text-text-primary">
                UNQUOTE
              </div>
              <span className="flex-1" />
            </>
          )}
          {enabled ? (
            <Button
              type="button"
              size="icon"
              className="uq-icon-button shrink-0"
              disabled={actionsDisabled}
              aria-label={t("toolbar.searchToggle")}
              aria-expanded={showCompactSearch}
              onClick={() => {
                if (showCompactSearch) {
                  if (search.query.length > 0) {
                    search.onClearQuery();
                  }
                  setCompactSearchOpen(false);
                } else {
                  setCompactSearchOpen(true);
                }
              }}
            >
              {showCompactSearch ? (
                <XIcon className="size-4" aria-hidden="true" />
              ) : (
                <MagnifyingGlassIcon className="size-4" aria-hidden="true" />
              )}
            </Button>
          ) : (
            <LocaleToggle />
          )}
          <ThemeToggle theme={theme} onChange={onThemeChange} />
          {enabled ? exportMenu : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  size="icon"
                  className="uq-icon-button shrink-0"
                  aria-label={t("toolbar.more")}
                >
                  <DotsThreeIcon className="size-4" />
                </Button>
              }
            />
            <DropdownMenuContent align="end">
              {enabled ? (
                <>
                  <DropdownMenuItem disabled={actionsDisabled} onClick={onOpenCommandPalette}>
                    {t("command.open")}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={tableDisabled} onClick={onOpenTable}>
                    {t("table.title")}
                  </DropdownMenuItem>
                </>
              ) : null}
              {onOpenDiff ? (
                <DropdownMenuItem onClick={onOpenDiff}>{t("diff.title")}</DropdownMenuItem>
              ) : null}
              {enabled ? (
                <DropdownMenuRadioGroup value={locale} onValueChange={setLocale}>
                  {supportedLocales.map((optionLocale) => (
                    <DropdownMenuRadioItem key={optionLocale} value={optionLocale}>
                      {t(localeRegistry[optionLocale].label)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              ) : null}
              {changelogUrl ? (
                <DropdownMenuItem onClick={() => window.location.assign(changelogUrl)}>
                  {t("app.changelog")}
                </DropdownMenuItem>
              ) : null}
              {enabled && onClear ? (
                <DropdownMenuItem onClick={onClear}>{t("status.clear")}</DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {showCompactSearch ? (
          <div
            ref={compactSearchRef}
            className="flex w-full items-center gap-1.5 rounded-md border border-border-medium bg-surface-50 px-2.5"
          >
            <SearchField {...search} />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="uq-icon-button shrink-0"
              disabled={!enabled || actionsDisabled}
              aria-label={t("command.openShort")}
              onClick={onOpenCommandPalette}
            >
              <SlidersHorizontalIcon className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        ) : null}
        <div
          aria-live="polite"
          className={
            sourceBusy && sourceStatus
              ? "flex w-full items-center gap-2 font-mono text-[10.5px] text-text-secondary"
              : "sr-only"
          }
        >
          {sourceBusy && sourceStatus ? (
            <>
              <span className="min-w-0 flex-1 truncate">{sourceStatus}</span>
              <span className="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-surface-200">
                <span
                  className={
                    progressPercent === null
                      ? "uq-motion-progress uq-motion-pulse block h-full w-1/2 animate-pulse rounded-full bg-accent"
                      : "uq-motion-progress block h-full w-full origin-left rounded-full bg-accent transition-transform duration-150 ease-[var(--ease-out)]"
                  }
                  style={
                    progressPercent === null
                      ? undefined
                      : { transform: `scaleX(${progressPercent / 100})` }
                  }
                />
              </span>
            </>
          ) : null}
        </div>
      </header>
    );
  }

  return (
    <header className="uq-safe-top flex shrink-0 flex-wrap items-center gap-2 border-b border-border bg-surface-100 px-3 py-2">
      <div className="m-0 hidden shrink-0 font-mono text-[12.5px] font-bold tracking-[var(--tracking-tag)] text-text-primary sm:flex">
        UNQUOTE
      </div>
      {outputView ? (
        <Tabs
          className="basis-full shrink-0 sm:basis-auto"
          value={outputView}
          onValueChange={(value) => {
            if (typeof value !== "string" || !isOutputView(value)) {
              return;
            }
            onOutputViewChange(value);
          }}
        >
          <TabsList>
            <TabsTrigger value="agent" data-output-tab="agent">
              {t("app.tab.agent")}
            </TabsTrigger>
            <TabsTrigger value="trajectory" data-output-tab="trajectory">
              {t("app.tab.trajectory")}
            </TabsTrigger>
            <TabsTrigger value="json" data-output-tab="json" translate="no">
              {jsonTabLabel}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
      <div className="flex min-w-64 basis-full items-center gap-1.5 rounded-md border border-border-medium bg-surface-50 px-2.5 sm:flex-1">
        <SearchField {...search} />
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="shrink-0 rounded-xs border border-border px-1.5 py-0.5 font-mono text-[10px] text-text-tertiary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
                onClick={onOpenCommandPalette}
                disabled={!enabled || actionsDisabled}
                aria-label={t("command.openShort")}
              >
                <span aria-hidden="true">{shortcut}</span>
              </button>
            }
          />
          <TooltipContent>{`${t("command.open")} · ${shortcut}`}</TooltipContent>
        </Tooltip>
      </div>
      <div className="ml-auto flex min-w-0 basis-full items-center justify-between gap-2 sm:basis-auto">
        <button
          type="button"
          className="flex h-7 min-w-0 max-w-40 flex-1 items-center gap-2 whitespace-nowrap rounded-md border border-border-medium bg-surface-50 px-2.5 text-text-secondary hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={onOpenImport}
          // Names the button after what it shows: adjacent spans would otherwise
          // run together into "payload.jsonlChange" (WCAG 2.5.3 Label in Name).
          aria-label={`${sourceLabel} ${t("source.change")}`}
        >
          <span className="shrink-0 font-mono text-[11px] text-accent" aria-hidden="true">
            ◍
          </span>
          <span className="min-w-0 truncate font-mono text-[11px]">{sourceLabel}</span>
          <span className="hidden shrink-0 font-mono text-[10px] text-text-tertiary sm:flex">
            {t("source.change")}
          </span>
        </button>
        <div className="hidden items-center gap-2 sm:flex">
          <Button
            className="shrink-0 whitespace-nowrap"
            variant="outline"
            size="sm"
            disabled={tableDisabled}
            onClick={onOpenTable}
          >
            {t("table.title")}
          </Button>
          {onOpenDiff ? (
            <Button
              className="shrink-0 whitespace-nowrap"
              variant="outline"
              size="sm"
              onClick={onOpenDiff}
            >
              {t("diff.title")}
            </Button>
          ) : null}
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                size="icon"
                className="uq-icon-button shrink-0 sm:hidden"
                aria-label={t("toolbar.more")}
              >
                <DotsThreeIcon className="size-4" />
              </Button>
            }
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={tableDisabled} onClick={onOpenTable}>
              {t("table.title")}
            </DropdownMenuItem>
            {onOpenDiff ? (
              <DropdownMenuItem onClick={onOpenDiff}>{t("diff.title")}</DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
        <LocaleToggle />
        <ThemeToggle theme={theme} onChange={onThemeChange} />
        {exportMenu}
      </div>
    </header>
  );
};
