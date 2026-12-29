import { defineConfig } from "wxt";
import solid from "@solidjs/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { solidSvg } from "../../tools/vite/solid-svg";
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
    plugins: [solidSvg(), solid(), tailwindcss()],
  }),
  manifest: () => createExtensionManifest(),
});
