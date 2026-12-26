import { renderToStaticMarkup } from "react-dom/server";
import {
  createTranslator,
  en,
  ja,
  zhCN,
  type Locale,
  type Messages,
} from "../../../packages/ui/src/i18n/index.ts";
import { changelogPaths } from "./changelog-routes.ts";
import { ImportWelcome } from "./import-welcome.tsx";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  GITHUB_URL,
  SITE_ORIGIN,
  homeLocales,
  homePaths,
  localeMeta,
} from "./site-links.ts";
import { welcomeCopy } from "./welcome-copy.ts";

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
  return (
    <main className="uq-shell" data-flow-scroll="">
      <ImportWelcome locale={locale} t={t} copy={copy}>
        <p className="rounded-md border border-border bg-surface-100 p-4 text-sm text-text-secondary">
          {copy.enableJavaScript}
        </p>
      </ImportWelcome>
    </main>
  );
};

export const renderHomepage = (locale: Locale = "en") =>
  renderToStaticMarkup(renderHomepageMain(locale));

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

  return `<!doctype html>${renderToStaticMarkup(
    <html lang={locale} data-home-locale={locale}>
      <head>
        <meta charSet="UTF-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content"
        />
        <meta name="description" content={meta.description} />
        <meta name="robots" content="index, follow" />
        <meta
          name="googlebot"
          content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1"
        />
        <meta name="application-name" content="Unquote" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="Unquote" />
        <meta name="apple-mobile-web-app-status-bar-style" content="default" />
        <meta name="theme-color" media="(prefers-color-scheme: light)" content="#f4f5f6" />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0d0f11" />
        <meta name="color-scheme" content="light dark" />
        <link rel="manifest" href="/manifest.webmanifest" />
        <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
        <link rel="canonical" href={canonicalUrl} />
        {homeLocales.map((altLocale) => (
          <link
            key={altLocale}
            rel="alternate"
            hrefLang={altLocale}
            href={`${SITE_ORIGIN}${homePaths[altLocale]}`}
          />
        ))}
        <link rel="alternate" hrefLang="x-default" href={enUrl} />
        <meta property="og:type" content="website" />
        <meta property="og:url" content={canonicalUrl} />
        <meta property="og:site_name" content="Unquote" />
        <meta property="og:title" content={meta.title} />
        <meta property="og:description" content={meta.socialDescription} />
        <meta property="og:image" content={`${SITE_ORIGIN}/og-image.png`} />
        <meta property="og:image:alt" content={meta.socialImageAlt} />
        <meta property="og:image:type" content="image/png" />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:locale" content={localeMeta[locale].ogLocale} />
        {homeLocales
          .filter((candidate) => candidate !== locale)
          .map((candidate) => (
            <meta
              key={candidate}
              property="og:locale:alternate"
              content={localeMeta[candidate].ogLocale}
            />
          ))}
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={meta.title} />
        <meta name="twitter:description" content={meta.socialDescription} />
        <meta name="twitter:image" content={`${SITE_ORIGIN}/og-image.png`} />
        <meta name="twitter:image:alt" content={meta.socialImageAlt} />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <title>{meta.title}</title>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify(schema).replaceAll("<", "\\u003c"),
          }}
        />
      </head>
      <body>
        <div id="root">{renderHomepageMain(locale)}</div>
        <script type="module" src="/src/main.tsx" />
      </body>
    </html>,
  )}`;
};
