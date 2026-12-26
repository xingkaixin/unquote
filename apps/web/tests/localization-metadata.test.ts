import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { renderHomepagePage } from "../src/homepage";
import { SITE_ORIGIN, homeLocales, homePaths, localeMeta } from "../src/site-links";

describe("web localization metadata", () => {
  it.each(homeLocales)(
    "advertises every supported product locale and reciprocal hreflang on %s",
    (locale) => {
      const document = new JSDOM(renderHomepagePage(locale)).window.document;

      expect(document.querySelector('meta[property="og:locale"]')?.getAttribute("content")).toBe(
        localeMeta[locale].ogLocale,
      );

      const ogAlternates = [
        ...document.querySelectorAll('meta[property="og:locale:alternate"]'),
      ].map((node) => node.getAttribute("content"));
      expect(ogAlternates).toEqual(
        homeLocales
          .filter((candidate) => candidate !== locale)
          .map((candidate) => localeMeta[candidate].ogLocale),
      );

      for (const candidate of homeLocales) {
        expect(
          document
            .querySelector(`link[rel="alternate"][hreflang="${candidate}"]`)
            ?.getAttribute("href"),
        ).toBe(`${SITE_ORIGIN}${homePaths[candidate]}`);
      }
      expect(
        document.querySelector('link[rel="alternate"][hreflang="x-default"]')?.getAttribute("href"),
      ).toBe(`${SITE_ORIGIN}${homePaths.en}`);

      const schemaText = document.querySelector('script[type="application/ld+json"]')?.textContent;
      // SAFETY: renderHomepagePage emits a JSON-LD @graph fixture validated below.
      const schema = JSON.parse(schemaText ?? "") as {
        "@graph": Array<{ "@type": string; inLanguage?: string | string[] }>;
      };
      const appNode = schema["@graph"].find((entry) => entry["@type"] === "SoftwareApplication");
      expect(appNode?.inLanguage).toEqual(["en", "zh-CN", "ja"]);
    },
  );
});
