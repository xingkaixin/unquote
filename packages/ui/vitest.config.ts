import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { solidSvg } from "../../tools/vite/solid-svg";

export default defineConfig({
  plugins: [solidSvg(), solid({ refresh: false })],
  resolve: {
    conditions: ["browser", "development"],
  },
  test: {
    name: "ui-browser",
    environment: "jsdom",
    include: ["tests/**/*.test.tsx"],
    maxWorkers: "25%",
    sequence: { groupOrder: 1 },
    server: {
      deps: {
        inline: ["@solidjs/testing-library"],
      },
    },
    setupFiles: ["./tests/setup.ts"],
  },
});
