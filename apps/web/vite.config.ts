import { defineConfig, type Plugin } from "vite";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { solidSvg } from "../../tools/vite/solid-svg.ts";
import { addAnalytics } from "./src/analytics.ts";
import { renderChangelogPage } from "./src/changelog-page.ts";
import { isChangelogLocale } from "./src/changelog-routes.ts";
import { renderGuidePage } from "./src/guide-page.ts";
import { renderHomepagePage } from "./src/homepage.ts";
import { isHomeLocale } from "./src/site-links.ts";
import { addThemeBootstrap } from "./src/theme-bootstrap.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const homeLocalePattern = /\sdata-home-locale="([^"]+)"/;

const changelogLocalePattern = /\sdata-changelog-locale="([^"]+)"/;

const homePagesPlugin = {
  name: "unquote-homepage",
  transformIndexHtml: {
    order: "pre",
    handler(html) {
      const locale = html.match(homeLocalePattern)?.[1];
      if (!locale) return html;
      if (!isHomeLocale(locale)) {
        throw new Error(`Unsupported home locale: ${locale}`);
      }
      return renderHomepagePage(locale);
    },
  },
} satisfies Plugin;

const changelogPagesPlugin = {
  name: "unquote-changelog-pages",
  transformIndexHtml: {
    order: "pre",
    handler(html) {
      const locale = html.match(changelogLocalePattern)?.[1];
      if (!locale) return html;
      if (!isChangelogLocale(locale)) {
        throw new Error(`Unsupported changelog locale: ${locale}`);
      }
      return renderChangelogPage(locale);
    },
  },
} satisfies Plugin;

export default defineConfig({
  plugins: [
    homePagesPlugin,
    changelogPagesPlugin,
    {
      name: "unquote-guide-pages",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          const slug = html.match(/\sdata-guide="([^"]+)"/)?.[1];
          if (!slug) return html;
          const locale = html.match(/\sdata-guide-locale="([^"]+)"/)?.[1] ?? "en";
          return renderGuidePage(slug, locale);
        },
      },
    },
    {
      name: "unquote-analytics",
      transformIndexHtml: {
        order: "pre",
        handler(html, context) {
          const withTheme = addThemeBootstrap(html);
          return context.path === "/404.html" ? withTheme : addAnalytics(withTheme);
        },
      },
    },
    solidSvg(),
    solid(),
    tailwindcss(),
  ],
  build: {
    assetsInlineLimit: (filePath) => (filePath.endsWith(".woff2") ? false : undefined),
    outDir: "../../dist/web",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        app: path.resolve(__dirname, "./index.html"),
        appZhCN: path.resolve(__dirname, "./zh-CN/index.html"),
        appJa: path.resolve(__dirname, "./ja/index.html"),
        changelog: path.resolve(__dirname, "./changelog/index.html"),
        changelogZhCN: path.resolve(__dirname, "./zh-CN/changelog/index.html"),
        changelogJa: path.resolve(__dirname, "./ja/changelog/index.html"),
        jsonlViewer: path.resolve(__dirname, "./jsonl-viewer/index.html"),
        jsonUnescape: path.resolve(__dirname, "./json-unescape/index.html"),
        agentLogViewer: path.resolve(__dirname, "./agent-log-viewer/index.html"),
        sseViewer: path.resolve(__dirname, "./sse-viewer/index.html"),
        jsonlViewerZhCN: path.resolve(__dirname, "./zh-CN/jsonl-viewer/index.html"),
        jsonUnescapeZhCN: path.resolve(__dirname, "./zh-CN/json-unescape/index.html"),
        agentLogViewerZhCN: path.resolve(__dirname, "./zh-CN/agent-log-viewer/index.html"),
        sseViewerZhCN: path.resolve(__dirname, "./zh-CN/sse-viewer/index.html"),
        notFound: path.resolve(__dirname, "./404.html"),
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
