import NewspaperIcon from "@phosphor-icons/core/regular/newspaper.svg?solid";
import StorefrontIcon from "@phosphor-icons/core/regular/storefront.svg?solid";
import { Show } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { Locale } from "../i18n/i18n";
import { cn } from "../lib/utils";

export interface StatusBarProps {
  summary: string;
  failedCount: number;
  onSelectFailed: () => void;
  maxDepth: number | null;
  expandedNestedCount: number;
  sourceStatus: string | undefined;
  sourceBusy: boolean;
  sourceProgress: number | null;
  hasData: boolean;
  hideOnCompact?: boolean | undefined;
  onClear: () => void;
  changelogUrls?: Readonly<Record<Locale, string>> | undefined;
  chromeWebStoreUrl?: string | undefined;
  edgeAddonsUrl?: string | undefined;
}

interface ExtensionStoreLinkProps {
  href: string;
  label: string;
  store: "chrome" | "edge";
}

const ExtensionStoreLink = (props: ExtensionStoreLinkProps) => (
  <a
    href={props.href}
    target="_blank"
    rel="noreferrer"
    aria-label={props.label}
    title={props.label}
    data-umami-event="install-extension"
    data-umami-event-store={props.store}
    data-umami-event-source="status-bar"
    class="hidden items-center gap-1.5 text-text-tertiary hover:text-accent sm:inline-flex"
  >
    <StorefrontIcon class="size-3" />
    <span class="hidden sm:inline" aria-hidden="true">
      {props.label}
    </span>
  </a>
);

export const StatusBar = (props: StatusBarProps) => {
  const i18n = useTranslation();
  const changelogUrl = () => props.changelogUrls?.[i18n.locale];
  const progressPercent = () =>
    typeof props.sourceProgress === "number"
      ? Math.max(0, Math.min(100, Math.round(props.sourceProgress * 100)))
      : null;

  return (
    <footer
      class={cn(
        "uq-safe-bottom h-7 shrink-0 items-center gap-3.5 overflow-hidden border-t border-border bg-surface-100 px-3 font-mono text-[11px] tabular-nums text-text-tertiary",
        props.hideOnCompact ? "hidden sm:flex" : "flex",
      )}
    >
      <span class="inline-flex min-w-0 items-center gap-1.5">
        <span class="size-[7px] shrink-0 rounded-full bg-success" aria-hidden="true" />
        <span class="min-w-0 truncate">{props.summary}</span>
      </span>
      <Show when={props.hasData}>
        <Show when={props.maxDepth !== null}>
          <span class="hidden shrink-0 sm:inline">
            {i18n.t("status.maxDepth", { depth: props.maxDepth! })}
          </span>
        </Show>
        <span class="hidden shrink-0 sm:inline">
          {i18n.t("status.expandedNested", { count: props.expandedNestedCount })}
        </span>
      </Show>
      {/* The single parse-failure announcement: a live region has to be in the
          DOM before its content changes, so the region outlives the button. */}
      <span class="shrink-0" aria-live="polite">
        <Show when={props.failedCount > 0}>
          <button
            type="button"
            class="text-error hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            onClick={() => props.onSelectFailed()}
          >
            {i18n.t("status.failed", { count: props.failedCount })}
          </button>
        </Show>
      </span>
      <Show when={props.sourceStatus}>
        {(status) => (
          <div class="flex min-w-0 items-center gap-2" aria-live="polite">
            <span class="min-w-0 truncate">{status()}</span>
            <Show when={props.sourceBusy}>
              <span class="h-1 w-16 shrink-0 overflow-hidden rounded-full bg-surface-200">
                <span
                  class={cn(
                    "uq-motion-progress block h-full rounded-full bg-accent",
                    progressPercent() === null
                      ? "uq-motion-pulse w-1/2 animate-pulse"
                      : "w-full origin-left transition-transform duration-150 ease-[var(--ease-out)]",
                  )}
                  style={
                    progressPercent() === null
                      ? undefined
                      : { transform: `scaleX(${progressPercent()! / 100})` }
                  }
                />
              </span>
            </Show>
          </div>
        )}
      </Show>
      <span class="flex-1" />
      <Show when={props.hasData}>
        <button
          type="button"
          class="shrink-0 rounded-xs border border-border px-2 py-0.5 hover:border-accent hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={() => props.onClear()}
        >
          {i18n.t("status.clear")}
        </button>
        <span class="hidden shrink-0 lg:inline">{i18n.t("status.hintPath")}</span>
        <span class="hidden shrink-0 lg:inline">{i18n.t("status.hintPalette")}</span>
      </Show>
      <Show when={changelogUrl()}>
        {(href) => (
          <a
            href={href()}
            aria-label={i18n.t("app.changelog")}
            title={i18n.t("app.changelog")}
            class="inline-flex items-center gap-1.5 text-text-tertiary hover:text-accent"
          >
            <NewspaperIcon class="size-3" />
            <span class="hidden sm:inline" aria-hidden="true">
              {i18n.t("app.changelog")}
            </span>
          </a>
        )}
      </Show>
      <Show when={props.chromeWebStoreUrl}>
        {(href) => <ExtensionStoreLink href={href()} label={i18n.t("app.chrome")} store="chrome" />}
      </Show>
      <Show when={props.edgeAddonsUrl}>
        {(href) => <ExtensionStoreLink href={href()} label={i18n.t("app.edge")} store="edge" />}
      </Show>
    </footer>
  );
};
