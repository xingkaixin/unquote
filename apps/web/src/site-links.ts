import type { Locale } from "@unquote/ui/i18n";

export const SITE_ORIGIN = "https://unquote.xingkaixin.me";

export const CHROME_WEB_STORE_URL =
  "https://chromewebstore.google.com/detail/unquote/ohcepfneflaihakpkkgmnbdgjhnmcjeg";

export const EDGE_ADDONS_URL =
  "https://microsoftedge.microsoft.com/addons/detail/amdbhljchamjbhknbamkcemccmelegdp";

export const GITHUB_URL = "https://github.com/xingkaixin/unquote";

export const homePaths = {
  en: "/",
  "zh-CN": "/zh-CN/",
  ja: "/ja/",
} as const satisfies Readonly<Record<Locale, string>>;

// SAFETY: homePaths is a closed local literal checked against every Locale above.
export const homeLocales: readonly Locale[] = Object.keys(homePaths) as Locale[];

export const isHomeLocale = (value: string): value is Locale => Object.hasOwn(homePaths, value);

export const homePath = (locale: Locale = "en") => homePaths[locale];

export const resolveHomeRuntime = (
  rawLocale: string | undefined,
): { initialLocale?: Locale; analyticsPage: string } =>
  rawLocale && isHomeLocale(rawLocale) && rawLocale !== "en"
    ? { initialLocale: rawLocale, analyticsPage: `${rawLocale}:home` }
    : { analyticsPage: "home" };

export const localeMeta = {
  en: { ogLocale: "en_US", languageLabel: "English" },
  "zh-CN": { ogLocale: "zh_CN", languageLabel: "简体中文" },
  ja: { ogLocale: "ja_JP", languageLabel: "日本語" },
} as const satisfies Readonly<Record<Locale, { ogLocale: string; languageLabel: string }>>;

export const guideSlugs = [
  "jsonl-viewer",
  "json-unescape",
  "agent-log-viewer",
  "sse-viewer",
] as const;

export type GuideSlug = (typeof guideSlugs)[number];

export const guideLocales = ["en", "zh-CN"] as const;

export type GuideLocale = (typeof guideLocales)[number];

export const isGuideSlug = (value: string): value is GuideSlug =>
  guideSlugs.some((slug) => slug === value);

export const isGuideLocale = (value: string): value is GuideLocale =>
  guideLocales.some((locale) => locale === value);

export const guidePath = (slug: GuideSlug, locale: GuideLocale = "en") =>
  locale === "en" ? `/${slug}/` : `/${locale}/${slug}/`;
