import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { addAnalytics, appendAnalyticsScript, scheduleAnalytics } from "../src/analytics";
import { renderChangelogPage } from "../src/changelog-page";
import { changelogLocales } from "../src/changelog-routes";
import { renderGuidePage } from "../src/guide-page";
import { renderHomepagePage } from "../src/homepage";
import { guideLocales, guideSlugs, homeLocales } from "../src/site-links";
import { addThemeBootstrap, themeBootstrapCode } from "../src/theme-bootstrap";

const readWebFile = (relativePath: string) =>
  readFileSync(fileURLToPath(new URL(`../${relativePath}`, import.meta.url)), "utf8");

const collectScriptSources = (html: string) =>
  [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']*)["']/gi)].map((match) => match[1] ?? "");

const collectExecutableInlineScripts = (document: Document) =>
  [...document.querySelectorAll("script")]
    .filter((script) => !script.hasAttribute("src") && script.type !== "application/ld+json")
    .map((script) => script.textContent ?? "");

// Protocol-relative sources start with "//", so a leading slash alone is not same-origin.
const isCrossOrigin = (source: string) => !source.startsWith("/") || source.startsWith("//");

const expectedThemeBootstrapHash = `'sha256-${createHash("sha256")
  .update(themeBootstrapCode)
  .digest("base64")}'`;

const parseContentSecurityPolicy = (headers: string) => {
  const marker = "Content-Security-Policy:";
  const line = headers.split("\n").find((entry) => entry.includes(marker));
  if (!line) {
    throw new Error("apps/web/public/_headers must declare a Content-Security-Policy");
  }

  return new Map(
    line
      .slice(line.indexOf(marker) + marker.length)
      .split(";")
      .map((directive) => directive.trim().split(/\s+/))
      .flatMap(([name, ...sources]) => (name ? [[name, sources] as const] : [])),
  );
};

describe("web privacy boundary", () => {
  it.each([
    ...homeLocales.map((locale) => [`home ${locale}`, renderHomepagePage(locale)]),
    ...changelogLocales.map((locale) => [`changelog ${locale}`, renderChangelogPage(locale)]),
    ...guideSlugs.flatMap((slug) =>
      guideLocales.map((locale) => [`${locale}/${slug}`, renderGuidePage(slug, locale)]),
    ),
  ])(
    "keeps %s free of blocking third-party scripts and uses only the hashed theme bootstrap",
    (_page, source) => {
      const html = addAnalytics(source!);
      const sources = collectScriptSources(html);
      const { document } = new JSDOM(html).window;

      expect(sources.filter(isCrossOrigin)).toEqual([]);
      expect(
        document.querySelector('script[type="module"][src="/src/analytics-bootstrap.ts"]'),
      ).not.toBeNull();
      expect(collectExecutableInlineScripts(document)).toEqual([themeBootstrapCode]);
    },
  );

  it("defers Umami injection until after load with strict privacy attributes", () => {
    vi.useFakeTimers();
    try {
      const dom = new JSDOM("<!doctype html><html><head></head><body></body></html>");
      const { document, window } = dom.window;
      Object.defineProperty(document, "readyState", { value: "interactive", configurable: true });

      scheduleAnalytics(document, window);

      expect(document.querySelector("script")).toBeNull();

      window.dispatchEvent(new window.Event("load"));
      expect(document.querySelector("script")).toBeNull();

      vi.runAllTimers();
      const tracker = document.querySelector('script[src="https://umami.xingkaixin.me/script.js"]');
      expect(tracker).not.toBeNull();
      expect(tracker?.hasAttribute("async")).toBe(true);
      expect(tracker?.hasAttribute("defer")).toBe(false);
      expect(tracker?.getAttribute("data-website-id")).toBe("65b7d2aa-b029-43fc-8a87-a62ca0f3f23d");
      expect(tracker?.getAttribute("data-domains")).toBe("unquote.xingkaixin.me");
      expect(tracker?.getAttribute("data-exclude-hash")).toBe("true");
      expect(tracker?.getAttribute("data-performance")).toBe("true");
      expect(tracker?.hasAttribute("data-replay")).toBe(false);

      expect(appendAnalyticsScript(document)).toBeNull();
      expect(document.querySelectorAll("script")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps 404.html aligned with the hashed theme bootstrap and free of analytics", () => {
    const html = addThemeBootstrap(readWebFile("404.html"));
    const { document } = new JSDOM(html).window;

    expect(collectScriptSources(html).filter(isCrossOrigin)).toEqual([]);
    expect(collectExecutableInlineScripts(document)).toEqual([themeBootstrapCode]);
  });

  it("allows only Umami for remote scripts and the hashed theme bootstrap inline", () => {
    const policy = parseContentSecurityPolicy(readWebFile("public/_headers"));

    expect(policy.get("script-src")).toEqual([
      "'self'",
      "https://umami.xingkaixin.me",
      expectedThemeBootstrapHash,
    ]);
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.get("connect-src")).toEqual(["'self'", "https://umami.xingkaixin.me"]);
    expect(policy.get("style-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(policy.get("font-src")).toEqual(["'self'"]);
    expect(policy.get("worker-src")).toEqual(["'self'"]);
  });
});
