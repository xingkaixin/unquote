import type { JSX } from "@solidjs/web";
import type { Locale, createTranslator } from "@unquote/ui/i18n";
import { For, Show } from "solid-js";
import { changelogPaths } from "./changelog-routes.ts";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  GITHUB_URL,
  guidePath,
  homeLocales,
  homePaths,
  localeMeta,
} from "./site-links.ts";
import { welcomeExample, type WelcomeCopy } from "./welcome-copy.ts";

export { welcomeExample };

interface ImportWelcomeProps {
  locale: Locale;
  copy: WelcomeCopy;
  t: ReturnType<typeof createTranslator>;
  children: JSX.Element;
  onTryExample?: (() => void) | undefined;
  onSelectLocale?: ((locale: Locale) => void) | undefined;
}

const exampleSides = ["input", "output"] as const;

const featureTopics = ["formatting", "jsonl", "sse", "local"] as const;

export const ImportWelcome = (props: ImportWelcomeProps) => {
  const guideLinks = () =>
    [
      ["jsonl-viewer", props.copy.jsonlGuide],
      ["json-unescape", props.copy.unescapeGuide],
      ["agent-log-viewer", props.copy.agentGuide],
      ["sse-viewer", props.copy.sseGuide],
    ] as const;

  return (
    <div class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-5 py-8 sm:px-8 sm:py-10">
      <div class="my-auto flex w-full max-w-[1160px] flex-col gap-8">
        <div class="grid gap-7 lg:grid-cols-[1.12fr_1fr] lg:items-start">
          <div class="flex min-w-0 flex-col gap-5">
            <div class="flex flex-col gap-2.5">
              <h1 class="m-0 text-[28px] font-semibold leading-[1.22] tracking-[-0.025em] text-text-primary sm:text-[32px]">
                {props.t("empty.headline")}
              </h1>
              <p class="m-0 max-w-[560px] text-[14.5px] leading-[23px] text-text-secondary">
                {props.t("empty.subtitle")}
              </p>
            </div>
            {props.children}
          </div>

          <section
            aria-labelledby="example-title"
            class="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-100 shadow-[var(--shadow-sm)]"
          >
            <div class="flex items-center justify-between gap-3 border-b border-border bg-surface-50 px-4 py-2.5">
              <h2 id="example-title" class="m-0 text-[13px] font-semibold text-text-primary">
                {props.copy.exampleTitle}
              </h2>
              <Show when={props.onTryExample}>
                <button
                  type="button"
                  onClick={() => props.onTryExample?.()}
                  class="shrink-0 rounded-sm border border-accent-border bg-accent-soft px-2.5 py-1 text-[11.5px] font-medium text-accent hover:bg-accent hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {props.copy.tryExample}
                </button>
              </Show>
            </div>
            <div class="border-b border-border bg-surface-50 px-4 py-3">
              <figure class="m-0 min-w-0">
                <figcaption class="mb-1.5 text-[11px] font-medium text-text-tertiary">
                  {props.copy.before}
                </figcaption>
                <pre class="m-0 whitespace-pre-wrap break-all font-mono text-[11.5px] leading-[20px] text-text-secondary">
                  <code>{welcomeExample[exampleSides[0]]}</code>
                </pre>
              </figure>
            </div>
            <div class="border-b border-unquote-border bg-unquote-soft px-4 py-2 font-mono text-[11px] text-unquote">
              {props.copy.exampleDescription}
            </div>
            <div class="px-4 py-3">
              <figure class="m-0 min-w-0">
                <figcaption class="mb-1.5 text-[11px] font-medium text-text-tertiary">
                  {props.copy.after}
                </figcaption>
                <pre class="m-0 rounded-r-sm border-l-[2.5px] border-unquote bg-unquote-soft px-3 py-2.5 font-mono text-[12px] leading-[21px] whitespace-pre-wrap break-all text-text-primary">
                  <code>{welcomeExample[exampleSides[1]]}</code>
                </pre>
              </figure>
            </div>
          </section>
        </div>

        <dl class="m-0 grid gap-3.5 text-sm leading-[21px] sm:grid-cols-2 lg:grid-cols-4">
          <For each={featureTopics}>
            {(topic) => (
              <div class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-100 p-4">
                <dt class="text-[14px] font-semibold text-text-primary">
                  {props.copy[`${topic}Title`]}
                </dt>
                <dd class="m-0 text-[12.5px] leading-[19px] text-text-secondary">
                  {props.copy[`${topic}Description`]}
                </dd>
              </div>
            )}
          </For>
        </dl>

        <section
          aria-labelledby="extensions-title"
          class="flex flex-col gap-4 rounded-lg border border-border bg-surface-100 p-5 text-sm leading-[22px] sm:flex-row sm:items-center sm:justify-between"
        >
          <div class="flex flex-col gap-1">
            <h2 id="extensions-title" class="m-0 text-[15px] font-semibold text-text-primary">
              {props.copy.extensionTitle}
            </h2>
            <p class="m-0 text-[13px] text-text-secondary">{props.copy.extensionDescription}</p>
          </div>
          <div class="flex shrink-0 flex-wrap items-center gap-2.5">
            <a
              href={CHROME_WEB_STORE_URL}
              target="_blank"
              rel="noreferrer"
              data-umami-event="install-extension"
              data-umami-event-store="chrome"
              data-umami-event-source="welcome"
              class="inline-flex h-8 items-center rounded-sm border border-accent bg-accent px-3.5 text-[12px] font-medium text-accent-ink no-underline hover:border-accent-hover hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.copy.chromeLink}
            </a>
            <a
              href={EDGE_ADDONS_URL}
              target="_blank"
              rel="noreferrer"
              data-umami-event="install-extension"
              data-umami-event-store="edge"
              data-umami-event-source="welcome"
              class="inline-flex h-8 items-center rounded-sm border border-border-medium bg-surface-100 px-3.5 text-[12px] font-medium text-text-primary no-underline hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.copy.edgeLink}
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              class="inline-flex h-8 items-center rounded-sm px-2.5 text-[12px] font-medium text-text-secondary no-underline hover:bg-surface-200 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.copy.githubLink}
            </a>
          </div>
        </section>

        <section aria-labelledby="faq-title" class="border-t border-border pt-6">
          <h2 id="faq-title" class="m-0 text-[15px] font-semibold text-text-primary">
            {props.copy.faqTitle}
          </h2>
          <dl class="m-0 mt-3 grid gap-4 text-sm leading-[22px] lg:grid-cols-3">
            <For each={props.copy.faqs}>
              {(item) => (
                <div class="rounded-lg border border-border bg-surface-100 p-4">
                  <dt class="text-[13.5px] font-semibold text-text-primary">{item.question}</dt>
                  <dd class="m-0 mt-1.5 text-[12.5px] leading-[20px] text-text-secondary">
                    {item.answer}
                  </dd>
                </div>
              )}
            </For>
          </dl>
        </section>

        <nav
          aria-label={props.copy.guidesTitle}
          class="border-t border-border pt-5 text-sm leading-[22px]"
        >
          <h2 class="m-0 text-[14px] font-semibold text-text-primary">{props.copy.guidesTitle}</h2>
          <ul class="m-0 mt-2.5 flex list-none flex-wrap gap-x-5 gap-y-2 p-0">
            <For each={guideLinks()}>
              {([slug, label]) => (
                <li>
                  <a
                    href={guidePath(slug, props.copy.guidesLocale)}
                    hreflang={props.copy.guidesLocale}
                    class="text-[13px] text-text-secondary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    {label}
                  </a>
                </li>
              )}
            </For>
          </ul>
        </nav>

        <div class="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-text-secondary">
          <a
            href={changelogPaths[props.locale]}
            hreflang={props.locale}
            class="hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {props.t("app.changelog")}
          </a>
          <nav aria-label={props.t("locale.toggle")} class="flex flex-wrap items-center gap-3">
            <For each={homeLocales}>
              {(candidate) => (
                <a
                  href={homePaths[candidate]}
                  lang={candidate}
                  hreflang={candidate}
                  aria-current={candidate === props.locale ? "page" : undefined}
                  onClick={() => props.onSelectLocale?.(candidate)}
                  class={
                    candidate === props.locale
                      ? "font-semibold text-text-primary hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                      : "hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  }
                >
                  {localeMeta[candidate].languageLabel}
                </a>
              )}
            </For>
          </nav>
        </div>
      </div>
    </div>
  );
};
