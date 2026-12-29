import { defineProject } from "vitest/config";
import solid from "@solidjs/vite-plugin";
import { solidSvg } from "../../tools/vite/solid-svg";

export default defineProject({
  plugins: [solidSvg(), solid({ refresh: false })],
  test: {
    name: "ui-agent-domain",
    environment: "node",
    include: ["tests/**/*.test.ts"],
    maxWorkers: "25%",
    sequence: { groupOrder: 1 },
  },
});
