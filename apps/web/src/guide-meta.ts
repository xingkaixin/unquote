import type { SourceMode } from "@unquote/ui";
import type { GuideLocale, GuideSlug } from "./site-links";

export interface GuideRuntimeMeta {
  defaultMode: SourceMode;
  sampleId: string;
  shortTitle: Readonly<Record<GuideLocale, string>>;
  trySampleLabel: Readonly<Record<GuideLocale, string>>;
}

export const guideNavLabels: Readonly<
  Record<GuideLocale, { nav: string; prev: string; next: string }>
> = {
  en: { nav: "Guide navigation", prev: "Previous guide", next: "Next guide" },
  "zh-CN": { nav: "指南导航", prev: "上一篇指南", next: "下一篇指南" },
};

export const guideRuntimeMeta: Readonly<Record<GuideSlug, GuideRuntimeMeta>> = {
  "jsonl-viewer": {
    defaultMode: "jsonl",
    sampleId: "mixed-valid-invalid-jsonl",
    shortTitle: { en: "JSONL Viewer", "zh-CN": "JSONL 查看器" },
    trySampleLabel: {
      en: "Load mixed valid/invalid JSONL sample",
      "zh-CN": "载入有效/无效混合 JSONL 示例",
    },
  },
  "json-unescape": {
    defaultMode: "auto",
    sampleId: "escaped-api-response",
    shortTitle: { en: "JSON Unescape", "zh-CN": "JSON 反转义" },
    trySampleLabel: {
      en: "Load escaped JSON API sample",
      "zh-CN": "载入转义 JSON API 示例",
    },
  },
  "agent-log-viewer": {
    defaultMode: "jsonl",
    sampleId: "codex-rollout-jsonl",
    shortTitle: { en: "Agent Logs", "zh-CN": "Agent 日志" },
    trySampleLabel: {
      en: "Load Codex rollout session sample",
      "zh-CN": "载入 Codex rollout 会话示例",
    },
  },
  "sse-viewer": {
    defaultMode: "sse",
    sampleId: "sse-stream",
    shortTitle: { en: "SSE Viewer", "zh-CN": "SSE 流查看器" },
    trySampleLabel: {
      en: "Load LLM SSE stream sample",
      "zh-CN": "载入大模型 SSE 流式示例",
    },
  },
};
