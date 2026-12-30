import type { JsonlRecord } from "@unquote/core";
import { isParsed, truncateAtCodePointBoundary } from "@unquote/core";
import type { TreePathSegment } from "./path-codec";
import type {
  ContainerCandidate,
  FieldCandidate,
  FieldExtractionMetrics,
} from "./field-extraction";
import { walkRecordFields } from "./field-extraction";
import { isToolContext, normalizeKey } from "./record-fields";

export type RecordInsightKind = "error" | "tool" | "message" | "event";

export type RecordInsightField =
  | "timestamp"
  | "level"
  | "status"
  | "role"
  | "event"
  | "tool"
  | "error"
  | "message";

interface RecordInsightHit {
  field: RecordInsightField;
  key: string;
  value: string;
  inputLength: number;
  pathText: string;
  keyDepth: number;
}

export interface RecordInsight {
  recordId: string;
  lineNumber: number;
  kind: RecordInsightKind;
  title: string;
  nestedJsonCount: number;
  timestamp?: string;
  level?: string;
  status?: string;
  role?: string;
  event?: string;
  tool?: string;
  error?: string;
  message?: string;
}

const maxInsightValueLength = 160;

const maxInsightTitleLength = 96;

const errorLikePattern =
  /(^|[-_\s.])(error|exception|failed|failure|fatal|panic|timeout)([-_\s.]|$)/i;

const truncateText = (value: string, maxLength: number) =>
  value.length <= maxLength ? value : `${truncateAtCodePointBoundary(value, maxLength)}...`;

// Keys inspected for a container's fallback text when it has no usable
// primitive value of its own (e.g. `{"error": {"message": "boom"}}`). This is
// insight-specific display logic, so it lives here rather than in the shared
// field-extraction traversal.
const errorContainerFallbackKeys = ["message", "msg", "name", "type", "code"];

const getErrorContainerFallback = (candidate: ContainerCandidate) => {
  const detail = candidate.getChildValue(errorContainerFallbackKeys);
  if (detail) {
    return detail;
  }

  return candidate.kind === "array" ? "error array" : "error object";
};

const insightFieldByNormalizedKey = new Map<string, RecordInsightField>([
  ["timestamp", "timestamp"],
  ["time", "timestamp"],
  ["ts", "timestamp"],
  ["createdat", "timestamp"],
  ["created", "timestamp"],
  ["date", "timestamp"],
  ["datetime", "timestamp"],
  ["occurredat", "timestamp"],
  ["level", "level"],
  ["severity", "level"],
  ["status", "status"],
  ["state", "status"],
  ["role", "role"],
  ["speaker", "role"],
  ["author", "role"],
  ["event", "event"],
  ["type", "event"],
  ["action", "event"],
  ["operation", "event"],
  ["tool", "tool"],
  ["toolname", "tool"],
  ["functionname", "tool"],
  ["error", "error"],
  ["exception", "error"],
  ["err", "error"],
  ["stack", "error"],
  ["message", "message"],
  ["msg", "message"],
  ["content", "message"],
  ["text", "message"],
  ["summary", "message"],
]);

const normalizedKeyCache = new Map<string, string>();

const normalizedKeyCacheLimit = 2048;

const cachedNormalizeKey = (key: string): string => {
  const cached = normalizedKeyCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  const normalized = normalizeKey(key);
  if (normalizedKeyCache.size < normalizedKeyCacheLimit) {
    normalizedKeyCache.set(key, normalized);
  }
  return normalized;
};

const classifyInsightField = (
  key: string,
  pathSegments: readonly TreePathSegment[],
): RecordInsightField | null => {
  const direct = insightFieldByNormalizedKey.get(key);
  if (direct !== undefined) {
    return direct;
  }
  if (key === "name") {
    return pathSegments.length > 1 && isToolContext(pathSegments.slice(0, -1)) ? "tool" : "event";
  }

  const normalized = cachedNormalizeKey(key);
  const mapped = insightFieldByNormalizedKey.get(normalized);
  if (mapped !== undefined) {
    return mapped;
  }

  if (normalized === "name") {
    return pathSegments.length > 1 && isToolContext(pathSegments.slice(0, -1)) ? "tool" : "event";
  }

  return null;
};

const isErrorLikeValue = (value: string) => errorLikePattern.test(value);

const getKeyDepth = (pathSegments: readonly TreePathSegment[]) => {
  let depth = 0;
  for (const segment of pathSegments) {
    if (segment.kind === "key") {
      depth += 1;
    }
  }
  return depth;
};

const addHit = (
  hits: RecordInsightHit[],
  field: RecordInsightField,
  key: string,
  value: string,
  pathText: string,
  keyDepth: number,
) => {
  const trimmed = value.trim();
  if (!trimmed) {
    return;
  }

  hits.push({
    field,
    key,
    value: truncateText(trimmed, maxInsightValueLength),
    inputLength: trimmed.length,
    pathText,
    keyDepth,
  });
};

const addPrimitiveInsightHits = (
  hits: RecordInsightHit[],
  candidate: FieldCandidate,
  value: string,
) => {
  const field = classifyInsightField(candidate.key, candidate.pathSegments);
  if (!field) {
    return;
  }

  const keyDepth = getKeyDepth(candidate.pathSegments);
  const pathText = candidate.pathText;
  addHit(hits, field, candidate.key, value, pathText, keyDepth);
  if (
    (field === "level" ||
      field === "status" ||
      (field === "event" && cachedNormalizeKey(candidate.key) !== "name")) &&
    isErrorLikeValue(value)
  ) {
    addHit(hits, "error", candidate.key, value, pathText, keyDepth);
  }
};

// The record traversal itself lives in record-derivation.ts, which drives this
// collector and file-overview's side by side over a single walk. This module
// only classifies the candidates it is handed and derives its own
// error-fallback display text (see getErrorContainerFallback above).
export interface InsightCollector {
  onField: (candidate: FieldCandidate) => void;
  onContainer: (candidate: ContainerCandidate) => void;
  build: (record: JsonlRecord, metrics: FieldExtractionMetrics) => RecordInsight;
}

export const createInsightCollector = (): InsightCollector => {
  const hits: RecordInsightHit[] = [];

  return {
    onField: (candidate) => {
      if (candidate.primitiveValue !== null) {
        addPrimitiveInsightHits(hits, candidate, candidate.primitiveValue);
      }
    },
    onContainer: (candidate) => {
      if (classifyInsightField(candidate.key, candidate.pathSegments) === "error") {
        addHit(
          hits,
          "error",
          candidate.key,
          getErrorContainerFallback(candidate),
          candidate.pathText,
          getKeyDepth(candidate.pathSegments),
        );
      }
    },
    build: (record, metrics) => createRecordInsightFromHits(record, hits, metrics.nestedCount),
  };
};

const compareHits = (left: RecordInsightHit, right: RecordInsightHit) =>
  left.keyDepth - right.keyDepth ||
  left.inputLength - right.inputLength ||
  left.pathText.localeCompare(right.pathText);

const getErrorHitPriority = (hit: RecordInsightHit) => {
  const key = normalizeKey(hit.key);
  if (
    key === "error" ||
    key === "exception" ||
    key === "err" ||
    key === "stack" ||
    key === "stderr"
  ) {
    return 0;
  }
  if (key === "level" || key === "severity" || key === "status" || key === "state") {
    return 1;
  }
  return 2;
};

const compareFieldHits = (
  field: RecordInsightField,
  left: RecordInsightHit,
  right: RecordInsightHit,
) =>
  field === "error"
    ? getErrorHitPriority(left) - getErrorHitPriority(right) || compareHits(left, right)
    : compareHits(left, right);

// One pass keeping the minimum per field, replacing eight filter+sort passes
// over the same array. The strict `<` keeps the previous stable sort's
// tie-break: among equal hits the earliest one wins.
const pickBestHits = (hits: RecordInsightHit[]) => {
  const best = new Map<RecordInsightField, RecordInsightHit>();

  for (const hit of hits) {
    const current = best.get(hit.field);
    if (!current || compareFieldHits(hit.field, hit, current) < 0) {
      best.set(hit.field, hit);
    }
  }

  return best;
};

const getKind = (values: {
  event: string | undefined;
  role: string | undefined;
  tool: string | undefined;
  error: string | undefined;
  message: string | undefined;
}) => {
  if (values.error) {
    return "error";
  }

  if (values.tool || (values.event && /tool|function/i.test(values.event))) {
    return "tool";
  }

  if (values.role && /assistant|model|agent/i.test(values.role)) {
    return "message";
  }

  if (values.message) {
    return "message";
  }

  return "event";
};

const getTitle = (
  summary: string,
  values: {
    kind: RecordInsightKind;
    event: string | undefined;
    role: string | undefined;
    tool: string | undefined;
    error: string | undefined;
    message: string | undefined;
    status: string | undefined;
    level: string | undefined;
  },
) => {
  if (values.kind === "error") {
    return truncateText(
      values.error ?? values.status ?? values.level ?? "Error",
      maxInsightTitleLength,
    );
  }

  if (values.kind === "tool") {
    return truncateText(
      [values.event, values.tool].filter(Boolean).join(" - "),
      maxInsightTitleLength,
    );
  }

  if (values.kind === "message") {
    return truncateText(
      [values.role, values.message].filter(Boolean).join(" - "),
      maxInsightTitleLength,
    );
  }

  return truncateText(
    values.event ?? values.status ?? values.level ?? summary,
    maxInsightTitleLength,
  );
};

const createRecordInsightFromHits = (
  record: JsonlRecord,
  hits: RecordInsightHit[],
  nestedJsonCount: number,
): RecordInsight => {
  const best = pickBestHits(hits);
  const timestamp = best.get("timestamp")?.value;
  const level = best.get("level")?.value;
  const status = best.get("status")?.value;
  const role = best.get("role")?.value;
  const event = best.get("event")?.value;
  const tool = best.get("tool")?.value;
  const error = best.get("error")?.value;
  const message = best.get("message")?.value;
  const kind = getKind({ event, role, tool, error, message });
  const title = getTitle(record.summary, {
    kind,
    event,
    role,
    tool,
    error,
    message,
    status,
    level,
  });

  return {
    recordId: record.id,
    lineNumber: record.lineNumber,
    kind,
    title,
    nestedJsonCount,
    ...(timestamp ? { timestamp } : {}),
    ...(level ? { level } : {}),
    ...(status ? { status } : {}),
    ...(role ? { role } : {}),
    ...(event ? { event } : {}),
    ...(tool ? { tool } : {}),
    ...(error ? { error } : {}),
    ...(message ? { message } : {}),
  };
};

export const createRecordInsight = (record: JsonlRecord): RecordInsight | null => {
  if (!isParsed(record)) {
    return null;
  }

  const collector = createInsightCollector();
  const metrics = walkRecordFields(record, {
    onField: collector.onField,
    onContainer: collector.onContainer,
  });
  return collector.build(record, metrics);
};

export const createRecordInsightMap = (records: JsonlRecord[]) => {
  const insights = new Map<string, RecordInsight>();
  for (const record of records) {
    const insight = createRecordInsight(record);
    if (insight) {
      insights.set(record.id, insight);
    }
  }
  return insights;
};
