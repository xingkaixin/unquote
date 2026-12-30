import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { formatResult, parseInput } from "../../../packages/core/src/index";
import { en, ja, zhCN, type Locale } from "../../../packages/ui/src/i18n/index";
import { changelogPaths } from "../src/changelog-routes";
import { renderHomepagePage } from "../src/homepage";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  SITE_ORIGIN,
  guidePath,
  guideSlugs,
  homeLocales,
  homePaths,
  resolveHomeRuntime,
} from "../src/site-links";
import { welcomeCopy } from "../src/welcome-copy";

const sitemap = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");

const expectedHeadlines: Readonly<Record<Locale, string>> = {
  en: en["empty.headline"],
  "zh-CN": zhCN["empty.headline"],
  ja: ja["empty.headline"],
};

describe("homepage static content", () => {
  it.each(homeLocales)(
    "renders %s homepage with localized metadata, hreflang, FAQs, and internal links",
    (locale) => {
      const html = renderHomepagePage(locale);
      const document = new JSDOM(html).window.document;
      const copy = welcomeCopy[locale];
      const canonicalUrl = `${SITE_ORIGIN}${homePaths[locale]}`;

      expect(document.documentElement.lang).toBe(locale);
      expect(document.documentElement.dataset.homeLocale).toBe(locale);
      expect(document.querySelectorAll("h1")).toHaveLength(1);
      expect(document.querySelector("h1")?.textContent).toBe(expectedHeadlines[locale]);
      expect(document.querySelector("[data-home-shell]")).not.toBeNull();
      expect(document.querySelector("[data-home-hero]")).not.toBeNull();
      expect(document.querySelector("[data-home-controls]")).not.toBeNull();
      expect(document.querySelector("[data-home-example]")).not.toBeNull();
      expect(document.querySelector("[data-home-example-header]")).not.toBeNull();
      expect(document.querySelector("[data-home-sections]")).not.toBeNull();
      expect(document.querySelectorAll("dt")).toHaveLength(4 + copy.faqs.length);
      expect(document.body.textContent).toContain(copy.enableJavaScript);

      const code = [...document.querySelectorAll("pre code")].map((node) => node.textContent ?? "");
      expect(code).toHaveLength(2);
      expect(JSON.parse(formatResult(parseInput(code[0]!)))).toEqual(JSON.parse(code[1]!));
      expect(document.querySelector("button")).toBeNull();
      expect(document.querySelector(`a[href="${CHROME_WEB_STORE_URL}"]`)).not.toBeNull();
      expect(document.querySelector(`a[href="${EDGE_ADDONS_URL}"]`)).not.toBeNull();
      expect(document.querySelector(`a[href="${changelogPaths[locale]}"]`)).not.toBeNull();

      for (const slug of guideSlugs) {
        expect(
          document.querySelector(`a[href="${guidePath(slug, copy.guidesLocale)}"]`),
        ).not.toBeNull();
      }

      for (const candidate of homeLocales) {
        const link = document.querySelector(
          `nav a[href="${homePaths[candidate]}"][lang="${candidate}"][hreflang="${candidate}"]`,
        );
        expect(link).not.toBeNull();
        expect(link?.getAttribute("aria-current")).toBe(candidate === locale ? "page" : null);
      }

      expect(document.querySelector('meta[name="viewport"]')?.getAttribute("content")).toContain(
        "viewport-fit=cover",
      );
      expect(document.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
        "/manifest.webmanifest",
      );
      expect(document.querySelector('link[rel="apple-touch-icon"]')?.getAttribute("href")).toBe(
        "/apple-touch-icon.png",
      );
      expect(document.querySelectorAll('meta[name="theme-color"]')).toHaveLength(2);
      expect(document.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
        canonicalUrl,
      );
      expect(document.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe(
        canonicalUrl,
      );
      expect(document.querySelectorAll('link[rel="alternate"]')).toHaveLength(4);
      expect(
        document.querySelector('link[rel="alternate"][hreflang="x-default"]')?.getAttribute("href"),
      ).toBe(`${SITE_ORIGIN}${homePaths.en}`);
      expect(document.querySelector('script[type="module"]')?.getAttribute("src")).toBe(
        "/src/main.tsx",
      );
      expect(sitemap).toContain(`<loc>${canonicalUrl}</loc>`);

      const schemaText = document.querySelector('script[type="application/ld+json"]')?.textContent;
      // SAFETY: renderHomepagePage embeds a JSON-LD @graph fixture validated below.
      const schema = JSON.parse(schemaText ?? "") as {
        "@graph": Array<{
          "@type": string;
          url?: string;
          releaseNotes?: string;
          inLanguage?: string | string[];
          mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }>;
        }>;
      };
      const appNode = schema["@graph"].find((entry) => entry["@type"] === "SoftwareApplication");
      expect(appNode?.url).toBe(canonicalUrl);
      expect(appNode?.releaseNotes).toBe(`${SITE_ORIGIN}${changelogPaths[locale]}`);

      const faqNode = schema["@graph"].find((entry) => entry["@type"] === "FAQPage");
      expect(faqNode?.inLanguage).toBe(locale);
      expect(faqNode?.mainEntity?.map((item) => item.name)).toEqual(
        copy.faqs.map((item) => item.question),
      );
    },
  );

  it("uses a unique title per homepage locale and preserves PWA manifest launch_handler", () => {
    const titles = homeLocales.map(
      (locale) => new JSDOM(renderHomepagePage(locale)).window.document.title,
    );
    expect(new Set(titles)).toHaveLength(homeLocales.length);

    // SAFETY: manifest.webmanifest is a tracked JSON manifest whose launch_handler is asserted below.
    const manifest = JSON.parse(
      readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"),
    ) as { launch_handler?: { client_mode?: string[] } };
    expect(manifest.launch_handler?.client_mode?.[0]).toBe("navigate-new");
  });

  it("pins initialLocale on localized home routes while preserving auto-detection on root", () => {
    expect(resolveHomeRuntime(undefined)).toEqual({ analyticsPage: "home" });
    expect(resolveHomeRuntime("en")).toEqual({ analyticsPage: "home" });
    expect(resolveHomeRuntime("fr")).toEqual({ analyticsPage: "home" });
    expect(resolveHomeRuntime("zh-CN")).toEqual({
      initialLocale: "zh-CN",
      analyticsPage: "zh-CN:home",
    });
    expect(resolveHomeRuntime("ja")).toEqual({
      initialLocale: "ja",
      analyticsPage: "ja:home",
    });
  });
});
