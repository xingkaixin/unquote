import { defineConfig } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { solidSvg } from "../../tools/vite/solid-svg";

export default defineConfig({
  plugins: [solidSvg(), solid({ refresh: false })],
  resolve: {
    conditions: ["browser", "development"],
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
  },
});
