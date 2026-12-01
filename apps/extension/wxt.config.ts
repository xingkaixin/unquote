import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";
import svgr from "vite-plugin-svgr";
import { createExtensionManifest } from "./src/distribution";

export default defineConfig({
  outDir: "../../dist",
  outDirTemplate: "extension",
  manifestVersion: 3,
  webExt: {
    disabled: true,
  },
  vite: () => ({
    build: {
      assetsInlineLimit: (filePath) => (filePath.endsWith(".woff2") ? false : undefined),
    },
    plugins: [
      svgr({
        svgrOptions: {
          plugins: ["@svgr/plugin-svgo", "@svgr/plugin-jsx"],
          svgoConfig: { plugins: ["preset-default", "removeXMLNS"] },
        },
      }),
      tailwindcss(),
    ],
  }),
  manifest: () => createExtensionManifest(),
});
