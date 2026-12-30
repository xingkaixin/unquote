import { themeBootstrapScript } from "./theme-bootstrap.ts";
import { guides } from "./guide-content.ts";
import { escapeHtml } from "./html.ts";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  GITHUB_URL,
  SITE_ORIGIN,
  guideLocales,
  guidePath,
  guideSlugs,
  homePath,
  isGuideLocale,
  isGuideSlug,
  type GuideLocale,
  type GuideSlug,
} from "./site-links.ts";

const chromeCopy = {
  en: {
    brand: "Unquote",
    guideCrumb: "Guide",
    otherLocaleLabel: "中文",
    changelogLabel: "Product updates",
    changelogHref: "/changelog/",
    openViewerLabel: "Open full viewer",
    enableJavaScript:
      "Enable JavaScript to paste JSON, JSONL, or SSE, drop local files, and inspect records directly on this page.",
    faqHeading: "Frequently asked questions",
    extensionHeading: "Inspect JSON directly in Chrome or Edge",
    extensionSummary:
      "Install the Unquote browser extension to open JSON responses, local files, or selected text in the same local viewer with one click.",
    chromeLabel: "Install Chrome Extension",
    edgeLabel: "Install Edge Extension",
    relatedTitle: "More guides & tools",
    footerPrivacy: "JSON, JSONL, and SSE contents stay in your browser.",
    sourceLabel: "View source on GitHub",
    ogLocale: "en_US",
    ogLocaleAlternate: "zh_CN",
  },
  "zh-CN": {
    brand: "Unquote",
    guideCrumb: "使用指南",
    otherLocaleLabel: "English",
    changelogLabel: "更新日志",
    changelogHref: "/zh-CN/changelog/",
    openViewerLabel: "打开完整查看器",
    enableJavaScript:
      "启用 JavaScript 后，即可在本页直接粘贴 JSON、JSONL 或 SSE、拖入本地文件并使用交互式查看器。",
    faqHeading: "常见问题",
    extensionHeading: "在 Chrome 或 Edge 中一键打开",
    extensionSummary:
      "安装 Unquote 浏览器扩展，直接在浏览器里打开接口 JSON 响应、本地文件或网页选中文本，同样完全本地解析。",
    chromeLabel: "安装 Chrome 扩展",
    edgeLabel: "安装 Edge 扩展",
    relatedTitle: "更多工具与指南",
    footerPrivacy: "JSON、JSONL 与 SSE 内容全部在本地浏览器中处理。",
    sourceLabel: "在 GitHub 查看源码",
    ogLocale: "zh_CN",
    ogLocaleAlternate: "en_US",
  },
} as const satisfies Record<GuideLocale, Record<string, string>>;

export const renderGuidePage = (slugInput: string, localeInput: string = "en") => {
  if (!isGuideSlug(slugInput)) {
    throw new Error(`Unsupported guide: ${slugInput}`);
  }
  if (!isGuideLocale(localeInput)) {
    throw new Error(`Unsupported guide locale: ${localeInput}`);
  }

  const slug: GuideSlug = slugInput;
  const locale: GuideLocale = localeInput;
  const otherLocale: GuideLocale = locale === "en" ? "zh-CN" : "en";
  const guide = guides[slug][locale];
  const ui = chromeCopy[locale];
  const url = `${SITE_ORIGIN}${guidePath(slug, locale)}`;
  const enUrl = `${SITE_ORIGIN}${guidePath(slug, "en")}`;
  const homeHref = homePath(locale);
  const homeUrl = `${SITE_ORIGIN}${homeHref}`;
  const otherLocaleHref = guidePath(slug, otherLocale);

  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebPage",
        name: guide.title,
        description: guide.description,
        url,
        inLanguage: locale,
        isPartOf: { "@type": "WebSite", name: "Unquote", url: `${SITE_ORIGIN}/` },
      },
      {
        "@type": "SoftwareApplication",
        name: "Unquote",
        url: homeUrl,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web, Chrome, Edge",
        isAccessibleForFree: true,
        offers: {
          "@type": "Offer",
          price: "0",
          priceCurrency: "USD",
        },
        sameAs: [CHROME_WEB_STORE_URL, EDGE_ADDONS_URL, GITHUB_URL],
      },
      {
        "@type": "FAQPage",
        inLanguage: locale,
        mainEntity: guide.faqs.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Unquote", item: homeUrl },
          { "@type": "ListItem", position: 2, name: guide.heading, item: url },
        ],
      },
    ],
  };

  const alternateLinks = guideLocales
    .map(
      (altLocale) =>
        `<link rel="alternate" hreflang="${altLocale}" href="${escapeHtml(`${SITE_ORIGIN}${guidePath(slug, altLocale)}`)}"/>`,
    )
    .join("");

  const faqItems = guide.faqs
    .map(
      (item) =>
        `<div><dt class="font-semibold text-text-primary">${escapeHtml(item.question)}</dt><dd class="m-0 mt-1 text-text-secondary">${escapeHtml(item.answer)}</dd></div>`,
    )
    .join("");

  const relatedItems = guideSlugs
    .filter((relatedSlug) => relatedSlug !== slug)
    .map(
      (relatedSlug) =>
        `<li><a href="${escapeHtml(guidePath(relatedSlug, locale))}" hreflang="${locale}" class="text-text-secondary underline underline-offset-2 hover:text-accent">${escapeHtml(guides[relatedSlug][locale].heading)}</a></li>`,
    )
    .join("");

  const serializedSchema = JSON.stringify(schema).replace(/</g, "\\u003c");

  return `<!doctype html><html lang="${locale}" data-guide="${slug}" data-guide-locale="${locale}"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"/><title>${escapeHtml(guide.title)}</title><meta name="description" content="${escapeHtml(guide.description)}"/><meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1"/><meta name="application-name" content="Unquote"/><meta name="mobile-web-app-capable" content="yes"/><meta name="apple-mobile-web-app-title" content="Unquote"/><meta name="apple-mobile-web-app-status-bar-style" content="default"/><meta name="theme-color" media="(prefers-color-scheme: light)" content="#f3f5f8"/><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c0e12"/><meta name="color-scheme" content="light dark"/>${themeBootstrapScript}<link rel="manifest" href="/manifest.webmanifest"/><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"/><link rel="canonical" href="${escapeHtml(url)}"/>${alternateLinks}<link rel="alternate" hreflang="x-default" href="${escapeHtml(enUrl)}"/><link rel="icon" type="image/svg+xml" href="/favicon.svg"/><meta property="og:type" content="website"/><meta property="og:site_name" content="Unquote"/><meta property="og:locale" content="${ui.ogLocale}"/><meta property="og:locale:alternate" content="${ui.ogLocaleAlternate}"/><meta property="og:url" content="${escapeHtml(url)}"/><meta property="og:title" content="${escapeHtml(guide.title)}"/><meta property="og:description" content="${escapeHtml(guide.description)}"/><meta property="og:image" content="${escapeHtml(`${SITE_ORIGIN}/og-image.png`)}"/><meta property="og:image:alt" content="Unquote JSON, JSONL, and SSE viewer"/><meta property="og:image:width" content="1200"/><meta property="og:image:height" content="630"/><meta name="twitter:card" content="summary_large_image"/><meta name="twitter:title" content="${escapeHtml(guide.title)}"/><meta name="twitter:description" content="${escapeHtml(guide.description)}"/><meta name="twitter:image" content="${escapeHtml(`${SITE_ORIGIN}/og-image.png`)}"/><script type="application/ld+json">${serializedSchema}</script></head><body><div id="root"><main class="uq-shell" data-flow-scroll=""><div data-bottom-inset="" class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-6 py-10"><div class="my-auto flex w-full max-w-[660px] flex-col gap-6"><header data-guide-header="true" class="flex flex-col gap-2.5"><div class="flex flex-wrap items-center justify-between gap-2 text-xs text-text-secondary"><nav aria-label="Breadcrumb" class="flex items-center gap-2 font-mono"><a href="${escapeHtml(homeHref)}" data-umami-event="open-viewer" data-umami-event-guide="${slug}" class="text-accent hover:underline">${escapeHtml(ui.brand)}</a><span aria-hidden="true">/</span><span>${escapeHtml(ui.guideCrumb)}</span></nav><div class="flex items-center gap-3"><a href="${escapeHtml(ui.changelogHref)}" class="text-text-secondary hover:text-accent hover:underline">${escapeHtml(ui.changelogLabel)}</a><a href="${escapeHtml(otherLocaleHref)}" lang="${otherLocale}" hreflang="${otherLocale}" class="text-text-secondary hover:text-accent hover:underline">${escapeHtml(ui.otherLocaleLabel)}</a></div></div><h1 class="m-0 text-[28px] font-semibold tracking-[-0.02em] text-text-primary">${escapeHtml(guide.heading)}</h1><p class="m-0 text-[14px] leading-[23px] text-text-secondary">${escapeHtml(guide.summary)}</p></header><p class="m-0 rounded-md border border-border bg-surface-100 p-4 text-sm text-text-secondary">${escapeHtml(ui.enableJavaScript)} <a href="${escapeHtml(homeHref)}" data-umami-event="open-viewer" data-umami-event-guide="${slug}" class="font-medium text-text-primary underline underline-offset-2 hover:text-accent">${escapeHtml(ui.openViewerLabel)}</a></p><div data-guide-body="true" class="flex flex-col gap-6"><article class="flex flex-col gap-6">${guide.contentHtml}<section class="flex flex-col gap-4 border-t border-border pt-6"><h2 class="m-0 text-[16px] font-semibold text-text-primary">${escapeHtml(ui.faqHeading)}</h2><dl class="m-0 flex flex-col gap-4 text-sm leading-[23px]">${faqItems}</dl></section></article><section class="flex flex-col gap-2.5 rounded-md border border-border bg-surface-100 p-4 text-sm leading-[23px]"><h2 class="m-0 text-[15px] font-semibold text-text-primary">${escapeHtml(ui.extensionHeading)}</h2><p class="m-0 text-text-secondary">${escapeHtml(ui.extensionSummary)}</p><div class="flex flex-wrap gap-4 pt-1"><a href="${escapeHtml(CHROME_WEB_STORE_URL)}" target="_blank" rel="noreferrer" data-umami-event="install-extension" data-umami-event-store="chrome" data-umami-event-source="guide:${slug}" class="font-medium text-text-primary underline underline-offset-2 hover:text-accent">${escapeHtml(ui.chromeLabel)}</a><a href="${escapeHtml(EDGE_ADDONS_URL)}" target="_blank" rel="noreferrer" data-umami-event="install-extension" data-umami-event-store="edge" data-umami-event-source="guide:${slug}" class="font-medium text-text-primary underline underline-offset-2 hover:text-accent">${escapeHtml(ui.edgeLabel)}</a></div></section><nav aria-label="${escapeHtml(ui.relatedTitle)}" class="border-t border-border pt-4 text-sm leading-[23px]"><h2 class="m-0 text-[16px] font-semibold text-text-primary">${escapeHtml(ui.relatedTitle)}</h2><ul class="m-0 mt-2 flex list-none flex-wrap gap-4 p-0">${relatedItems}</ul></nav><footer class="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-xs text-text-secondary"><p class="m-0">${escapeHtml(ui.footerPrivacy)}</p><a href="${escapeHtml(GITHUB_URL)}" class="hover:text-accent hover:underline">${escapeHtml(ui.sourceLabel)}</a></footer></div></div></div></main></div><script type="module" src="/src/guide-main.tsx"></script></body></html>`;
};
