import { render, type JSX } from "@solidjs/web";
import { I18nProvider, UnquoteApp, useCompactViewport, useScrollFold } from "@unquote/ui";
import "@unquote/ui/styles.css";
import { initializeThemePreference } from "@unquote/ui/theme-preference";
import { Show, createEffect, createSignal } from "solid-js";
import { changelogPaths } from "./changelog-routes";
import { guideNavLabels, guideRuntimeMeta } from "./guide-meta";
import { clearLegacySourceHash } from "./legacy-source-hash";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  guidePath,
  guideSlugs,
  isGuideLocale,
  isGuideSlug,
  type GuideLocale,
  type GuideSlug,
} from "./site-links";
import { trackAnalyticsEvent } from "./telemetry";

initializeThemePreference();

clearLegacySourceHash(window.location, window.history);

const rootElement = document.getElementById("root")!;

const rawSlug = document.documentElement.dataset.guide ?? "";

const rawLocale = document.documentElement.dataset.guideLocale ?? "en";

const slug: GuideSlug = isGuideSlug(rawSlug) ? rawSlug : "jsonl-viewer";

const pageLocale: GuideLocale = isGuideLocale(rawLocale) ? rawLocale : "en";

const meta = guideRuntimeMeta[slug];

// Adopt the build-time pre-rendered hero and guide body so landing pages stay
// interactive above the fold without shipping localized prose in the JS bundle.
const adoptElement = (selector: string): HTMLElement | null => {
  const node = rootElement.querySelector<HTMLElement>(selector);
  if (!node) {
    return null;
  }
  node.remove();
  return node;
};

const adoptedHeader = adoptElement("[data-guide-header]");

const adoptedBody = adoptElement("[data-guide-body]");

const AdoptedSlot = (props: { node: HTMLElement | null }) => {
  const [hostEl, setHostEl] = createSignal<HTMLDivElement | null>(null);

  createEffect(
    () => ({ host: hostEl(), node: props.node }),
    ({ host, node }) => {
      if (!host || !node) {
        return;
      }
      host.appendChild(node);
      return () => {
        if (node.parentNode === host) {
          host.removeChild(node);
        }
      };
    },
  );

  return (
    <Show when={props.node}>
      <div ref={(el) => setHostEl(el)} />
    </Show>
  );
};

const ChevronIcon = (props: { direction: "left" | "right" }) => (
  <svg
    class="size-3.5 shrink-0"
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={props.direction === "left" ? "M10 3.5L5.5 8l4.5 4.5" : "M6 3.5L10.5 8 6 12.5"} />
  </svg>
);

const GuidePrevNextBar = () => {
  const isCompact = useCompactViewport();
  const { folded, unfold, focusRef } = useScrollFold({
    get enabled() {
      return isCompact();
    },
  });

  const index = guideSlugs.indexOf(slug);
  const prevSlug = guideSlugs[(index - 1 + guideSlugs.length) % guideSlugs.length]!;
  const nextSlug = guideSlugs[(index + 1) % guideSlugs.length]!;
  const prevTitle = guideRuntimeMeta[prevSlug].shortTitle[pageLocale];
  const nextTitle = guideRuntimeMeta[nextSlug].shortTitle[pageLocale];
  const labels = guideNavLabels[pageLocale];

  const handleClick = (event: MouseEvent) => {
    if (folded()) {
      event.preventDefault();
      unfold();
    }
  };

  return (
    <Show when={isCompact()}>
      <div ref={focusRef} class="uq-foot-bar sm:hidden">
        <nav
          aria-label={labels.nav}
          data-folded={folded() ? "" : undefined}
          class="uq-foot-capsule"
        >
          <a
            href={guidePath(prevSlug, pageLocale)}
            aria-label={`${labels.prev}: ${prevTitle}`}
            onClick={handleClick}
            class="uq-foot-item gap-1.5 px-3 text-[12px] font-medium text-text-secondary outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <ChevronIcon direction="left" />
            <span class="uq-foot-hide min-w-0 truncate">{prevTitle}</span>
          </a>
          <a
            href={guidePath(nextSlug, pageLocale)}
            aria-label={`${labels.next}: ${nextTitle}`}
            onClick={handleClick}
            class="uq-foot-item gap-1.5 px-3 text-[12px] font-medium text-text-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <span class="uq-foot-hide min-w-0 truncate">{nextTitle}</span>
            <ChevronIcon direction="right" />
          </a>
        </nav>
      </div>
    </Show>
  );
};

interface GuideWelcomeProps {
  controls: JSX.Element;
  trySampleLabel: string;
  onTrySample?: (() => void) | undefined;
}

const GuideWelcome = (props: GuideWelcomeProps) => (
  <div
    data-bottom-inset=""
    class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-6 py-10"
  >
    <div class="my-auto flex w-full max-w-[660px] flex-col gap-6">
      <AdoptedSlot node={adoptedHeader} />
      <div class="flex flex-col gap-2">
        {props.controls}
        <Show when={props.onTrySample}>
          <div>
            <button
              type="button"
              onClick={() => props.onTrySample?.()}
              class="rounded-sm py-1 text-sm font-medium text-text-primary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {props.trySampleLabel}
            </button>
          </div>
        </Show>
      </div>
      <AdoptedSlot node={adoptedBody} />
    </div>
    <GuidePrevNextBar />
  </div>
);

const GuideApp = () => (
  <UnquoteApp
    initialMode={meta.defaultMode}
    changelogUrls={changelogPaths}
    chromeWebStoreUrl={CHROME_WEB_STORE_URL}
    edgeAddonsUrl={EDGE_ADDONS_URL}
    onAnalyticsEvent={(event) => trackAnalyticsEvent(event, `${pageLocale}:${slug}`)}
    renderWelcome={(controls, onSelectSample, samples) => {
      const featured = samples.find((sample) => sample.id === meta.sampleId);
      return (
        <GuideWelcome
          controls={controls}
          trySampleLabel={meta.trySampleLabel[pageLocale]}
          onTrySample={featured ? () => onSelectSample(featured) : undefined}
        />
      );
    }}
  />
);

// Clear remaining static no-JS wrapper before mounting the Solid app.
rootElement.replaceChildren();

render(
  () => (
    <I18nProvider initialLocale={pageLocale}>
      <GuideApp />
    </I18nProvider>
  ),
  rootElement,
);
