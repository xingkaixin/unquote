import { hasJsonNodeChildren, isStringifiedNode } from "@unquote/core";
import type { JsonNode, JsonlRecord, JsonlRecordPreview } from "@unquote/core";
import { getPreviewMaxDepth, getPreviewPath, getPreviewPathSegments } from "./record-preview";
import { formatJsonPath } from "./path-codec";
import type { TreePathSegment } from "./path-codec";
import { getPrimitiveValue, normalizeKey } from "./record-fields";

// Shared traversal for record-insight / file-overview field extraction. Both
// consumers classify keys differently (their own field enums, tables, and
// `name`-fallback rules), so this module only owns the "walk the record and
// hand back key/value candidates" plumbing, not the classification itself.

export interface FieldCandidate {
  key: string;
  // Walk-scoped for parsed nodes; copy before retaining the candidate.
  pathSegments: readonly TreePathSegment[];
  pathText: string;
  // null for object/array nodes; see ContainerCandidate for those.
  primitiveValue: string | null;
}

export interface ContainerCandidate {
  key: string;
  // Walk-scoped for parsed nodes; copy before retaining the candidate.
  pathSegments: readonly TreePathSegment[];
  pathText: string;
  kind: "object" | "array";
  // Returns the primitive value of the first direct child whose normalized
  // key is in `keys`, or null if none matches. Preview containers carry no
  // child data to inspect, so this always returns null for them. Consumers
  // own what they do with a miss (e.g. record-insight's error fallback
  // label); this module only exposes the data access.
  getChildValue: (keys: string[]) => string | null;
}

export interface FieldExtractionMetrics {
  maxDepth: number;
  nestedCount: number;
  precision: "exact" | "lower-bound";
}

export interface WalkRecordFieldsOptions {
  onField?: (candidate: FieldCandidate) => void;
  onContainer?: (candidate: ContainerCandidate) => void;
}

const getDirectChildValue = (node: JsonNode, keys: string[]) => {
  if (node.kind !== "object" || !hasJsonNodeChildren(node)) {
    return null;
  }

  for (const key in node.children) {
    if (!Object.hasOwn(node.children, key)) {
      continue;
    }
    if (keys.includes(normalizeKey(key))) {
      const value = getPrimitiveValue(node.children[key]!);
      if (value) {
        return value;
      }
    }
  }

  return null;
};

const walkMetricsOnly = (root: JsonNode, metrics: FieldExtractionMetrics) => {
  const nodes: JsonNode[] = [root];
  const depths: number[] = [0];
  let maxDepth = 0;
  let nestedCount = 0;

  while (nodes.length > 0) {
    const node = nodes.pop()!;
    const depth = depths.pop()!;
    if (depth > maxDepth) {
      maxDepth = depth;
    }
    if (isStringifiedNode(node)) {
      nestedCount += 1;
    }
    if (hasJsonNodeChildren(node)) {
      const nextDepth = depth + 1;
      if (node.kind === "array") {
        const children = node.children;
        for (let index = children.length - 1; index >= 0; index -= 1) {
          nodes.push(children[index]!);
          depths.push(nextDepth);
        }
      } else {
        const children = node.children;
        for (const key in children) {
          if (Object.hasOwn(children, key)) {
            nodes.push(children[key]!);
            depths.push(nextDepth);
          }
        }
      }
    }
  }

  metrics.maxDepth = maxDepth;
  metrics.nestedCount = nestedCount;
};

const walkNodeBranch = (
  root: JsonNode,
  metrics: FieldExtractionMetrics,
  onField?: (candidate: FieldCandidate) => void,
  onContainer?: (candidate: ContainerCandidate) => void,
) => {
  if (!onField && !onContainer) {
    walkMetricsOnly(root, metrics);
    return;
  }

  const pathSegments: TreePathSegment[] = [];

  const visit = (node: JsonNode, key: string | null) => {
    if (pathSegments.length > metrics.maxDepth) {
      metrics.maxDepth = pathSegments.length;
    }
    if (isStringifiedNode(node)) {
      metrics.nestedCount += 1;
    }

    if (key !== null) {
      const primitiveValue = getPrimitiveValue(node);
      let resolvedPathText: string | undefined;
      const getPathText = () => {
        resolvedPathText ??= formatJsonPath(pathSegments);
        return resolvedPathText;
      };

      if (onField) {
        onField({
          key,
          pathSegments,
          get pathText() {
            return getPathText();
          },
          primitiveValue,
        });
      }

      if (onContainer && (node.kind === "object" || node.kind === "array")) {
        onContainer({
          key,
          pathSegments,
          get pathText() {
            return getPathText();
          },
          kind: node.kind,
          getChildValue: (keys) => getDirectChildValue(node, keys),
        });
      }
    }

    if (!hasJsonNodeChildren(node)) {
      return;
    }

    if (Array.isArray(node.children)) {
      for (let index = 0; index < node.children.length; index += 1) {
        pathSegments.push({ kind: "index", value: String(index) });
        visit(node.children[index]!, null);
        pathSegments.pop();
      }
      return;
    }

    for (const childKey in node.children) {
      if (!Object.hasOwn(node.children, childKey)) {
        continue;
      }
      pathSegments.push({ kind: "key", value: childKey });
      visit(node.children[childKey]!, childKey);
      pathSegments.pop();
    }
  };

  visit(root, null);
};

const walkPreviewBranch = (
  preview: JsonlRecordPreview,
  metrics: FieldExtractionMetrics,
  onField?: (candidate: FieldCandidate) => void,
  onContainer?: (candidate: ContainerCandidate) => void,
) => {
  metrics.maxDepth = getPreviewMaxDepth(preview);
  metrics.nestedCount = (preview.nestedFieldKeys ?? []).length;

  if (onField) {
    const fields = preview.fields;
    for (const key in fields) {
      if (!Object.hasOwn(fields, key)) {
        continue;
      }
      onField({
        key,
        pathSegments: getPreviewPathSegments(key),
        pathText: getPreviewPath(key),
        primitiveValue: getPrimitiveValue(fields[key]!),
      });
    }
  }

  if (onContainer && preview.containers) {
    const containers = preview.containers;
    for (const key in containers) {
      if (!Object.hasOwn(containers, key)) {
        continue;
      }
      onContainer({
        key,
        pathSegments: getPreviewPathSegments(key),
        pathText: getPreviewPath(key),
        kind: containers[key]!,
        getChildValue: () => null,
      });
    }
  }
};

export const walkRecordFields = (
  record: JsonlRecord,
  options: WalkRecordFieldsOptions,
): FieldExtractionMetrics => {
  const metrics: FieldExtractionMetrics = {
    maxDepth: 0,
    nestedCount: 0,
    precision: record.status === "preview" ? "lower-bound" : "exact",
  };

  if (record.status === "preview" && record.preview) {
    walkPreviewBranch(record.preview, metrics, options.onField, options.onContainer);
  } else if (record.status !== "failed") {
    walkNodeBranch(record.node, metrics, options.onField, options.onContainer);
  }

  return metrics;
};
