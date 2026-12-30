import {
  createTranslator,
  en,
  ja,
  zhCN,
  type Locale,
  type Messages,
} from "../../../packages/ui/src/i18n/index.ts";
import { changelogPaths } from "./changelog-routes.ts";
import { escapeHtml } from "./html.ts";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  GITHUB_URL,
  SITE_ORIGIN,
  guidePath,
  homeLocales,
  homePaths,
  localeMeta,
} from "./site-links.ts";
import { themeBootstrapScript } from "./theme-bootstrap.ts";
import { welcomeCopy, welcomeExample } from "./welcome-copy.ts";

interface HomepageMeta {
  title: string;
  description: string;
  socialDescription: string;
  socialImageAlt: string;
  alternateName: readonly string[];
  applicationSubCategory: string;
  browserRequirements: string;
  schemaDescription: string;
  featureList: readonly string[];
}

const localeMessages: Readonly<Record<Locale, Messages>> = {
  en,
  "zh-CN": zhCN,
  ja,
};

const homepageMeta: Readonly<Record<Locale, HomepageMeta>> = {
  en: {
    title: "JSON, JSONL & SSE Viewer - Expand Escaped JSON & Agent Logs | Unquote",
    description:
      "Local JSON, JSONL, and SSE viewer. Recursively expand escaped JSON strings, inspect Codex and Claude Code session logs, diff payloads, and export CSV in your browser.",
    socialDescription:
      "Expand escaped JSON strings, parse JSONL and SSE streams, and inspect Codex and Claude Code logs locally in your browser.",
    socialImageAlt: "Unquote product logo social preview",
    alternateName: ["Unquote JSONL Viewer", "Unquote JSON Unescape", "Unquote SSE Viewer"],
    applicationSubCategory: "JSON, JSONL and SSE viewer",
    browserRequirements: "Requires JavaScript and a modern browser.",
    schemaDescription:
      "Local JSON, JSONL, and SSE viewer that recursively expands stringified JSON, renders Agent and Trajectory views for Codex and Claude Code logs, and runs entirely in your browser.",
    featureList: [
      "Recursive expansion of stringified and escaped JSON",
      "JSON, JSONL / NDJSON, and WHATWG SSE (text/event-stream) parsing",
      "Codex rollout and Claude Code transcript Agent and Trajectory views",
      "Search across keys, values, regex, and jq-style paths",
      "Local structural JSON diff, record table filtering, field profiles, and CSV export",
      "Inline JWT and Unix/ISO timestamp decoding in the node inspector",
      "Lossless JSON number source lexeme preservation",
      "100% local browser processing with Chrome and Edge extensions",
    ],
  },
  "zh-CN": {
    title: "JSON / JSONL / SSE 在线查看器 - 递归展开转义 JSON 与 Agent 日志 | Unquote",
    description:
      "纯本地运行的 JSON、JSONL 与 SSE 在线查看器。递归展开多层转义 JSON 字符串，解析 Codex 与 Claude Code 会话日志，支持结构对比、字段筛选与 CSV 导出。",
    socialDescription:
      "递归展开转义 JSON 字符串，本地解析 JSONL 与 SSE 流式响应，查看 Codex 与 Claude Code 会话轨迹。",
    socialImageAlt: "Unquote 产品标志社交分享预览",
    alternateName: ["Unquote JSONL 查看器", "Unquote JSON 反转义", "Unquote SSE 查看器"],
    applicationSubCategory: "JSON、JSONL 与 SSE 查看器",
    browserRequirements: "需要启用 JavaScript 和现代浏览器。",
    schemaDescription:
      "纯本地运行的 JSON、JSONL 与 SSE 查看器，支持递归展开转义 JSON 字符串，为 Codex 与 Claude Code 日志提供 Agent 对话和 Trajectory 轨迹视图。",
    featureList: [
      "递归展开多层字符串化与转义 JSON",
      "支持 JSON、JSONL / NDJSON 与 WHATWG SSE（text/event-stream）解析",
      "识别 Codex rollout 与 Claude Code 日志并提供 Agent 和 Trajectory 视图",
      "支持键、值、正则表达式与 jq 风格路径搜索",
      "本地结构化 JSON Diff、记录表格筛选、字段体检与 CSV 导出",
      "检查器内联解码 JWT 与 Unix/ISO 时间戳",
      "无损保留 JSON 数字原始字面量精度",
      "100% 浏览器本地处理，提供 Chrome 与 Edge 扩展",
    ],
  },
  ja: {
    title: "JSON・JSONL・SSE ビューアー - エスケープ JSON 展開と Agent ログ解析 | Unquote",
    description:
      "ブラウザー内で完結するローカル JSON・JSONL・SSE ビューアー。エスケープされた JSON 文字列を再帰展開し、Codex や Claude Code のセッションログ閲覧、構造比較、CSV 出力に対応。",
    socialDescription:
      "エスケープされた JSON を再帰展開し、JSONL・SSE ストリームや Codex・Claude Code ログをブラウザー内でローカル解析します。",
    socialImageAlt: "Unquote 製品ロゴのソーシャルプレビュー",
    alternateName: [
      "Unquote JSONL ビューアー",
      "Unquote JSON アンエスケープ",
      "Unquote SSE ビューアー",
    ],
    applicationSubCategory: "JSON・JSONL・SSE ビューアー",
    browserRequirements: "JavaScript を有効にしたモダンブラウザーが必要です。",
    schemaDescription:
      "エスケープされた JSON 文字列を再帰展開し、Codex や Claude Code ログの Agent・Trajectory ビューを提供する完全ローカルの JSON・JSONL・SSE ビューアー。",
    featureList: [
      "文字列化・エスケープされた JSON の再帰的な展開",
      "JSON・JSONL / NDJSON・WHATWG SSE（text/event-stream）の解析",
      "Codex rollout と Claude Code ログの Agent・Trajectory ビュー",
      "キー・値・正規表現・jq 形式パスによる検索",
      "ローカル構造 Diff・レコード表の絞り込み・フィールド集計・CSV 出力",
      "インスペクターでの JWT と Unix / ISO タイムスタンプのデコード",
      "JSON 数値の元の字面と 64 ビット精度の保持",
      "ブラウザー内で完結するローカル処理と Chrome / Edge 拡張機能",
    ],
  },
};

const renderHomepageMain = (locale: Locale) => {
  const t = createTranslator(localeMessages[locale]);
  const copy = welcomeCopy[locale];

  const featureItems = (["formatting", "jsonl", "sse", "local"] as const)
    .map(
      (topic) =>
        `<div class="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-100 p-4"><dt class="font-semibold text-text-primary">${escapeHtml(copy[`${topic}Title`])}</dt><dd class="m-0 text-xs leading-5 text-text-secondary">${escapeHtml(copy[`${topic}Description`])}</dd></div>`,
    )
    .join("");

  const faqItems = copy.faqs
    .map(
      (item) =>
        `<div class="rounded-lg border border-border bg-surface-100 p-4"><dt class="font-semibold text-text-primary">${escapeHtml(item.question)}</dt><dd class="m-0 mt-1 text-xs leading-5 text-text-secondary">${escapeHtml(item.answer)}</dd></div>`,
    )
    .join("");

  const guideItems = (
    [
      ["jsonl-viewer", copy.jsonlGuide],
      ["json-unescape", copy.unescapeGuide],
      ["agent-log-viewer", copy.agentGuide],
      ["sse-viewer", copy.sseGuide],
    ] as const
  )
    .map(
      ([slug, label]) =>
        `<li><a href="${escapeHtml(guidePath(slug, copy.guidesLocale))}" hreflang="${escapeHtml(copy.guidesLocale)}" class="text-xs text-text-secondary underline underline-offset-2 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">${escapeHtml(label)}</a></li>`,
    )
    .join("");

  const localeLinks = homeLocales
    .map((candidate) => {
      const currentAttr = candidate === locale ? ' aria-current="page"' : "";
      const linkClass =
        candidate === locale
          ? "font-semibold text-text-primary hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          : "hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
      return `<a href="${escapeHtml(homePaths[candidate])}" lang="${candidate}" hreflang="${candidate}"${currentAttr} class="${linkClass}">${escapeHtml(localeMeta[candidate].languageLabel)}</a>`;
    })
    .join("");

  return `<div data-home-shell="true" class="uq-shell" data-flow-scroll=""><main id="main-content" tabindex="-1" class="flex min-h-0 flex-1 flex-col focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"><div class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-6 py-10"><div class="my-auto flex w-full max-w-[1100px] flex-col gap-6"><div class="grid gap-6 lg:grid-cols-2 lg:items-start"><div class="flex min-w-0 flex-col gap-4"><div data-home-hero="true" class="flex flex-col gap-2"><h1 class="m-0 text-[28px] font-semibold tracking-[-0.02em] text-text-primary">${escapeHtml(t("empty.headline"))}</h1><p class="m-0 text-[14px] leading-[23px] text-text-secondary">${escapeHtml(t("empty.subtitle"))}</p></div><div data-home-controls="true"><p class="rounded-lg border border-border bg-surface-100 p-4 text-sm text-text-secondary">${escapeHtml(copy.enableJavaScript)}</p></div></div><section data-home-example="true" aria-labelledby="example-title" class="uq-shadow-sm flex min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-100"><div data-home-example-header="true" class="flex items-center justify-between gap-3 border-b border-border bg-surface-50 px-4 py-2.5"><h2 id="example-title" class="m-0 text-xs font-semibold text-text-primary">${escapeHtml(copy.exampleTitle)}</h2></div><div class="border-b border-border bg-surface-50 px-4 py-3"><figure class="m-0 min-w-0"><figcaption class="mb-2 text-xs font-medium text-text-tertiary">${escapeHtml(copy.before)}</figcaption><pre class="m-0 whitespace-pre-wrap break-all font-mono text-xs leading-5 text-text-secondary"><code>${escapeHtml(welcomeExample.input)}</code></pre></figure></div><div class="border-b border-unquote bg-unquote-soft px-4 py-2 font-mono text-xs text-unquote">${escapeHtml(copy.exampleDescription)}</div><div class="px-4 py-3"><figure class="m-0 min-w-0"><figcaption class="mb-2 text-xs font-medium text-text-tertiary">${escapeHtml(copy.after)}</figcaption><pre class="m-0 rounded-sm border-l-2 border-unquote bg-unquote-soft px-3 py-2.5 font-mono text-xs leading-5 whitespace-pre-wrap break-all text-text-primary"><code>${escapeHtml(welcomeExample.output)}</code></pre></figure></div></section></div><div data-home-sections="true" class="flex flex-col gap-6"><dl class="m-0 grid gap-4 text-sm leading-[23px] sm:grid-cols-2 lg:grid-cols-4">${featureItems}</dl><section aria-labelledby="extensions-title" class="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface-100 p-4 text-sm leading-[23px]"><div class="flex flex-col gap-1"><h2 id="extensions-title" class="m-0 text-[15px] font-semibold text-text-primary">${escapeHtml(copy.extensionTitle)}</h2><p class="m-0 text-xs text-text-secondary">${escapeHtml(copy.extensionDescription)}</p></div><div class="flex shrink-0 flex-wrap items-center gap-2"><a href="${escapeHtml(CHROME_WEB_STORE_URL)}" target="_blank" rel="noreferrer" data-umami-event="install-extension" data-umami-event-store="chrome" data-umami-event-source="welcome" class="inline-flex h-8 items-center rounded-sm border border-accent bg-accent px-3.5 text-xs font-medium text-accent-ink hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">${escapeHtml(copy.chromeLink)}</a><a href="${escapeHtml(EDGE_ADDONS_URL)}" target="_blank" rel="noreferrer" data-umami-event="install-extension" data-umami-event-store="edge" data-umami-event-source="welcome" class="inline-flex h-8 items-center rounded-sm border border-border-medium bg-surface-100 px-3.5 text-xs font-medium text-text-primary hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">${escapeHtml(copy.edgeLink)}</a><a href="${escapeHtml(GITHUB_URL)}" target="_blank" rel="noreferrer" class="inline-flex h-8 items-center rounded-sm px-2.5 text-xs font-medium text-text-secondary hover:bg-surface-200 hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">${escapeHtml(copy.githubLink)}</a></div></section><section aria-labelledby="faq-title" class="border-t border-border pt-4"><h2 id="faq-title" class="m-0 text-[16px] font-semibold text-text-primary">${escapeHtml(copy.faqTitle)}</h2><dl class="m-0 mt-3 grid gap-4 text-sm leading-[23px] lg:grid-cols-3">${faqItems}</dl></section><nav aria-label="${escapeHtml(copy.guidesTitle)}" class="border-t border-border pt-4 text-sm leading-[23px]"><h2 class="m-0 text-[16px] font-semibold text-text-primary">${escapeHtml(copy.guidesTitle)}</h2><ul class="m-0 mt-2 flex list-none flex-wrap gap-4 p-0">${guideItems}</ul></nav><div class="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-xs text-text-secondary"><a href="${escapeHtml(changelogPaths[locale])}" hreflang="${locale}" class="hover:text-accent hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">${escapeHtml(t("app.changelog"))}</a><nav aria-label="${escapeHtml(t("locale.toggle"))}" class="flex flex-wrap items-center gap-3">${localeLinks}</nav></div></div></div></div></main></div>`;
};

export const renderHomepage = (locale: Locale = "en") => renderHomepageMain(locale);

export const renderHomepagePage = (locale: Locale = "en") => {
  const meta = homepageMeta[locale];
  const copy = welcomeCopy[locale];
  const canonicalUrl = `${SITE_ORIGIN}${homePaths[locale]}`;
  const enUrl = `${SITE_ORIGIN}${homePaths.en}`;

  const schema = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "SoftwareApplication",
        name: "Unquote",
        alternateName: meta.alternateName,
        url: canonicalUrl,
        image: `${SITE_ORIGIN}/og-image.png`,
        applicationCategory: "DeveloperApplication",
        applicationSubCategory: meta.applicationSubCategory,
        operatingSystem: "Web, Chrome, Edge",
        browserRequirements: meta.browserRequirements,
        releaseNotes: `${SITE_ORIGIN}${changelogPaths[locale]}`,
        inLanguage: homeLocales,
        isAccessibleForFree: true,
        description: meta.schemaDescription,
        featureList: meta.featureList,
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
        mainEntity: copy.faqs.map((item) => ({
          "@type": "Question",
          name: item.question,
          acceptedAnswer: {
            "@type": "Answer",
            text: item.answer,
          },
        })),
      },
    ],
  };

  const alternateLinks = homeLocales
    .map(
      (altLocale) =>
        `<link rel="alternate" hreflang="${altLocale}" href="${escapeHtml(`${SITE_ORIGIN}${homePaths[altLocale]}`)}"/>`,
    )
    .join("");

  const ogAlternates = homeLocales
    .filter((candidate) => candidate !== locale)
    .map(
      (candidate) =>
        `<meta property="og:locale:alternate" content="${localeMeta[candidate].ogLocale}"/>`,
    )
    .join("");

  const serializedSchema = JSON.stringify(schema).replaceAll("<", "\\u003c");

  return `<!doctype html><html lang="${locale}" data-home-locale="${locale}"><head><meta charset="UTF-8"/><meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"/><meta name="description" content="${escapeHtml(meta.description)}"/><meta name="robots" content="index, follow"/><meta name="googlebot" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1"/><meta name="application-name" content="Unquote"/><meta name="mobile-web-app-capable" content="yes"/><meta name="apple-mobile-web-app-title" content="Unquote"/><meta name="apple-mobile-web-app-status-bar-style" content="default"/><meta name="theme-color" media="(prefers-color-scheme: light)" content="#f3f5f8"/><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0c0e12"/><meta name="color-scheme" content="light dark"/>${themeBootstrapScript}<link rel="manifest" href="/manifest.webmanifest"/><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"/><link rel="canonical" href="${escapeHtml(canonicalUrl)}"/>${alternateLinks}<link rel="alternate" hreflang="x-default" href="${escapeHtml(enUrl)}"/><meta property="og:type" content="website"/><meta property="og:url" content="${escapeHtml(canonicalUrl)}"/><meta property="og:site_name" content="Unquote"/><meta property="og:title" content="${escapeHtml(meta.title)}"/><meta property="og:description" content="${escapeHtml(meta.socialDescription)}"/><meta property="og:image" content="${escapeHtml(`${SITE_ORIGIN}/og-image.png`)}"/><meta property="og:image:alt" content="${escapeHtml(meta.socialImageAlt)}"/><meta property="og:image:type" content="image/png"/><meta property="og:image:width" content="1200"/><meta property="og:image:height" content="630"/><meta property="og:locale" content="${localeMeta[locale].ogLocale}"/>${ogAlternates}<meta name="twitter:card" content="summary_large_image"/><meta name="twitter:title" content="${escapeHtml(meta.title)}"/><meta name="twitter:description" content="${escapeHtml(meta.socialDescription)}"/><meta name="twitter:image" content="${escapeHtml(`${SITE_ORIGIN}/og-image.png`)}"/><meta name="twitter:image:alt" content="${escapeHtml(meta.socialImageAlt)}"/><link rel="icon" type="image/svg+xml" href="/favicon.svg"/><title>${escapeHtml(meta.title)}</title><script type="application/ld+json">${serializedSchema}</script></head><body><div id="root">${renderHomepageMain(locale)}</div><script type="module" src="/src/main.tsx"></script></body></html>`;
};
