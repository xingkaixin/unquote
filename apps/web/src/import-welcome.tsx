import { Portal, type JSX } from "@solidjs/web";
import type { PreRenderedShell } from "@unquote/ui";
import type { Locale, createTranslator } from "@unquote/ui/i18n";
import { For, Show, createEffect } from "solid-js";
import { changelogPaths } from "./changelog-routes.ts";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  GITHUB_URL,
  guidePath,
  homeLocales,
  homePaths,
  isHomeLocale,
  localeMeta,
} from "./site-links.ts";
import { welcomeExample, type WelcomeCopy } from "./welcome-copy.ts";

export { welcomeExample };

export interface PreRenderedHomeHost extends PreRenderedShell {
  controlsSlot: HTMLElement;
  exampleHeader: HTMLElement;
  sections: HTMLElement;
}

// Keep the pre-rendered homepage DOM connected in place (never detached or
// reparented) so Blink preserves the initial LCP entry even after webfont swap.
export const preparePreRenderedHome = (root: HTMLElement): PreRenderedHomeHost | null => {
  const shell = root.querySelector<HTMLElement>("[data-home-shell]");
  const main = shell?.querySelector<HTMLElement>("main");
  const controlsSlot = shell?.querySelector<HTMLElement>("[data-home-controls]");
  const exampleHeader = shell?.querySelector<HTMLElement>("[data-home-example-header]");
  const sections = shell?.querySelector<HTMLElement>("[data-home-sections]");
  if (!shell || !main || !controlsSlot || !exampleHeader || !sections) {
    return null;
  }

  const headerSlot = document.createElement("div");
  headerSlot.style.display = "contents";
  shell.insertBefore(headerSlot, main);

  const footerSlot = document.createElement("div");
  footerSlot.style.display = "contents";
  shell.appendChild(footerSlot);

  return { shell, headerSlot, footerSlot, controlsSlot, exampleHeader, sections };
};

interface ImportWelcomeProps {
  locale: Locale;
  copy: WelcomeCopy;
  t: ReturnType<typeof createTranslator>;
  children: JSX.Element;
  preRendered?: PreRenderedHomeHost | null | undefined;
  onTryExample?: (() => void) | undefined;
  onSelectLocale?: ((locale: Locale) => void) | undefined;
}

const exampleSides = ["input", "output"] as const;

const featureTopics = ["formatting", "jsonl", "sse", "local"] as const;

const tryExampleButtonClass =
  "shrink-0 rounded-sm border border-accent bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent hover:text-accent-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export const ImportWelcome = (props: ImportWelcomeProps) => {
  const guideLinks = () =>
    [
      ["jsonl-viewer", props.copy.jsonlGuide],
      ["json-unescape", props.copy.unescapeGuide],
      ["agent-log-viewer", props.copy.agentGuide],
      ["sse-viewer", props.copy.sseGuide],
    ] as const;

  createEffect(
    () => ({
      sections: props.preRendered?.sections ?? null,
      onSelect: props.onSelectLocale,
    }),
    ({ sections, onSelect }) => {
      if (!sections || !onSelect) {
        return;
      }
      const cleanups: Array<() => void> = [];
      for (const link of sections.querySelectorAll<HTMLAnchorElement>("a[lang][hreflang]")) {
        const candidate = link.getAttribute("lang");
        if (candidate && isHomeLocale(candidate)) {
          const handleClick = () => onSelect(candidate);
          link.addEventListener("click", handleClick);
          cleanups.push(() => link.removeEventListener("click", handleClick));
        }
      }
      return () => {
        for (const cleanup of cleanups) {
          cleanup();
        }
      };
    },
  );

  return (
    <Show
      when={props.preRendered}
      keyed
      fallback={
        <div class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-6 py-10">
          <div class="my-auto flex w-full max-w-[1100px] flex-col gap-6">
            <div class="grid gap-6 lg:grid-cols-2 lg:items-start">
              <div class="flex min-w-0 flex-col gap-4">
                <div class="flex flex-col gap-2">
                  <h1 class="m-0 text-[28px] font-semibold tracking-[-0.02em] text-text-primary">
                    {props.t("empty.headline")}
                  </h1>
                  <p class="m-0 text-[14px] leading-[23px] text-text-secondary">
                    {props.t("empty.subtitle")}
                  </p>
                </div>
                {props.children}
              </div>

              <section
                aria-labelledby="example-title"
                class="uq-shadow-sm flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-100"
              >
                <div class="flex items-center justify-between gap-3 border-b border-border bg-surface-50 px-4 py-2.5">
                  <h2 id="example-title" class="m-0 text-xs font-semibold text-text-primary">
                    {props.copy.exampleTitle}
                  </h2>
                  <Show when={props.onTryExample}>
                    <button
                      type="button"
                      onClick={() => props.onTryExample?.()}
                      class={tryExampleButtonClass}
                    >
                      {props.copy.tryExample}
                    </button>
                  </Show>
                </div>
                <div class="border-b border-border bg-surface-50 px-4 py-3">
                  <figure class="m-0 min-w-0">
                    <figcaption class="mb-2 text-xs font-medium text-text-tertiary">
                      {props.copy.before}
                    </figcaption>
                    <pre class="m-0 whitespace-pre-wrap break-all font-mono text-xs leading-5 text-text-secondary">
                      <code>{welcomeExample[exampleSides[0]]}</code>
                    </pre>
                  </figure>
                </div>
                <div class="border-b border-unquote bg-unquote-soft px-4 py-2 font-mono text-xs text-unquote">
                  {props.copy.exampleDescription}
                </div>
                <div class="px-4 py-3">
                  <figure class="m-0 min-w-0">
                    <figcaption class="mb-2 text-xs font-medium text-text-tertiary">
                      {props.copy.after}
                    </figcaption>
                    <pre class="m-0 rounded-sm border-l-2 border-unquote bg-unquote-soft px-3 py-2.5 font-mono text-xs leading-5 whitespace-pre-wrap break-all text-text-primary">
                      <code>{welcomeExample[exampleSides[1]]}</code>
                    </pre>
                  </figure>
                </div>
              </section>
            </div>

            <dl class="m-0 grid gap-4 text-sm leading-[23px] sm:grid-cols-2 lg:grid-cols-4">
              <For each={featureTopics}>
                {(topic) => (
                  <div class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-100 p-4">
                    <dt class="font-semibold text-text-primary">{props.copy[`${topic}Title`]}</dt>
                    <dd class="m-0 text-xs leading-5 text-text-secondary">
                      {props.copy[`${topic}Description`]}
                    </dd>
                  </div>
                )}
              </For>
            </dl>

            <section
              aria-labelledby="extensions-title"
              class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface-100 p-4 text-sm leading-[23px]"
            >
              <div class="flex flex-col gap-1">
                <h2 id="extensions-title" class="m-0 text-[15px] font-semibold text-text-primary">
                  {props.copy.extensionTitle}
                </h2>
                <p class="m-0 text-xs text-text-secondary">{props.copy.extensionDescription}</p>
              </div>
              <div class="flex shrink-0 flex-wrap items-center gap-2">
                <a
                  href={CHROME_WEB_STORE_URL}
                  target="_blank"
                  rel="noreferrer"
                  data-umami-event="install-extension"
                  data-umami-event-store="chrome"
                  data-umami-event-source="welcome"
                  class="inline-flex h-8 items-center rounded-sm border border-accent bg-accent px-3.5 text-xs font-medium text-accent-ink hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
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
                  class="inline-flex h-8 items-center rounded-sm border border-border-medium bg-surface-100 px-3.5 text-xs font-medium text-text-primary hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {props.copy.edgeLink}
                </a>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  class="inline-flex h-8 items-center rounded-sm px-2.5 text-xs font-medium text-text-secondary hover:bg-surface-200 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  {props.copy.githubLink}
                </a>
              </div>
            </section>

            <section aria-labelledby="faq-title" class="border-t border-border pt-4">
              <h2 id="faq-title" class="m-0 text-[16px] font-semibold text-text-primary">
                {props.copy.faqTitle}
              </h2>
              <dl class="m-0 mt-3 grid gap-4 text-sm leading-[23px] lg:grid-cols-3">
                <For each={props.copy.faqs}>
                  {(item) => (
                    <div class="rounded-lg border border-border bg-surface-100 p-4">
                      <dt class="font-semibold text-text-primary">{item.question}</dt>
                      <dd class="m-0 mt-1 text-xs leading-5 text-text-secondary">{item.answer}</dd>
                    </div>
                  )}
                </For>
              </dl>
            </section>

            <nav
              aria-label={props.copy.guidesTitle}
              class="border-t border-border pt-4 text-sm leading-[23px]"
            >
              <h2 class="m-0 text-[16px] font-semibold text-text-primary">
                {props.copy.guidesTitle}
              </h2>
              <ul class="m-0 mt-2 flex list-none flex-wrap gap-4 p-0">
                <For each={guideLinks()}>
                  {([slug, label]) => (
                    <li>
                      <a
                        href={guidePath(slug, props.copy.guidesLocale)}
                        hreflang={props.copy.guidesLocale}
                        class="text-xs text-text-secondary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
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
      }
    >
      {(host) => {
        host.controlsSlot.replaceChildren();
        return (
          <>
            <Portal mount={host.controlsSlot}>{props.children}</Portal>
            <Show when={props.onTryExample}>
              <Portal mount={host.exampleHeader}>
                <button
                  type="button"
                  onClick={() => props.onTryExample?.()}
                  class={tryExampleButtonClass}
                >
                  {props.copy.tryExample}
                </button>
              </Portal>
            </Show>
          </>
        );
      }}
    </Show>
  );
};
