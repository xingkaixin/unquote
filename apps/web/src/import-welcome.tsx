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
    <div class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-6 py-10">
      <div class="my-auto flex w-full max-w-[660px] flex-col gap-6">
        <div class="flex flex-col gap-2.5">
          <span class="font-mono text-[11px] uppercase tracking-[var(--tracking-tag)] text-accent">
            Unquote
          </span>
          <h1 class="m-0 text-[28px] font-semibold tracking-[-0.02em] text-text-primary">
            {props.t("empty.headline")}
          </h1>
          <p class="m-0 text-[14px] leading-[23px] text-text-secondary">
            {props.t("empty.subtitle")}
          </p>
        </div>
        {props.children}
        <section aria-labelledby="example-title" class="border-t border-border pt-4">
          <h2 id="example-title" class="m-0 text-[16px] font-semibold text-text-primary">
            {props.copy.exampleTitle}
          </h2>
          <p class="mb-4 mt-2 text-sm leading-[23px] text-text-secondary">
            {props.copy.exampleDescription}
          </p>
          <div class="grid gap-4 sm:grid-cols-2">
            <For each={exampleSides}>
              {(side) => (
                <figure class="m-0 min-w-0">
                  <figcaption class="mb-2 text-xs font-medium text-text-secondary">
                    {side === "input" ? props.copy.before : props.copy.after}
                  </figcaption>
                  <pre class="m-0 rounded-md border border-border bg-surface-100 p-3 font-mono text-xs leading-[23px] whitespace-pre-wrap break-all text-text-primary">
                    <code>{welcomeExample[side]}</code>
                  </pre>
                </figure>
              )}
            </For>
          </div>
          <Show when={props.onTryExample}>
            <button
              type="button"
              onClick={() => props.onTryExample?.()}
              class="mt-2 rounded-sm py-2 text-sm font-medium text-text-primary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.copy.tryExample}
            </button>
          </Show>
        </section>
        <dl class="m-0 grid gap-4 text-sm leading-[23px]">
          <For each={featureTopics}>
            {(topic) => (
              <div>
                <dt class="font-semibold text-text-primary">{props.copy[`${topic}Title`]}</dt>
                <dd class="m-0 mt-1 text-text-secondary">{props.copy[`${topic}Description`]}</dd>
              </div>
            )}
          </For>
        </dl>
        <section aria-labelledby="faq-title" class="border-t border-border pt-4">
          <h2 id="faq-title" class="m-0 text-[16px] font-semibold text-text-primary">
            {props.copy.faqTitle}
          </h2>
          <dl class="m-0 mt-3 grid gap-4 text-sm leading-[23px]">
            <For each={props.copy.faqs}>
              {(item) => (
                <div>
                  <dt class="font-semibold text-text-primary">{item.question}</dt>
                  <dd class="m-0 mt-1 text-text-secondary">{item.answer}</dd>
                </div>
              )}
            </For>
          </dl>
        </section>
        <section
          aria-labelledby="extensions-title"
          class="flex flex-col gap-2 rounded-md border border-border bg-surface-100 p-4 text-sm leading-[23px]"
        >
          <h2 id="extensions-title" class="m-0 text-[15px] font-semibold text-text-primary">
            {props.copy.extensionTitle}
          </h2>
          <p class="m-0 text-text-secondary">{props.copy.extensionDescription}</p>
          <div class="flex flex-wrap gap-4 pt-1">
            <a
              href={CHROME_WEB_STORE_URL}
              target="_blank"
              rel="noreferrer"
              data-umami-event="install-extension"
              data-umami-event-store="chrome"
              data-umami-event-source="welcome"
              class="font-medium text-text-primary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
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
              class="font-medium text-text-primary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.copy.edgeLink}
            </a>
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noreferrer"
              class="text-text-secondary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.copy.githubLink}
            </a>
          </div>
        </section>
        <nav
          aria-label={props.copy.guidesTitle}
          class="border-t border-border pt-4 text-sm leading-[23px]"
        >
          <h2 class="m-0 text-[16px] font-semibold text-text-primary">{props.copy.guidesTitle}</h2>
          <ul class="m-0 mt-2 flex list-none flex-wrap gap-4 p-0">
            <For each={guideLinks()}>
              {([slug, label]) => (
                <li>
                  <a
                    href={guidePath(slug, props.copy.guidesLocale)}
                    hreflang={props.copy.guidesLocale}
                    class="text-text-secondary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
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
                      ? "font-medium text-text-primary hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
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
