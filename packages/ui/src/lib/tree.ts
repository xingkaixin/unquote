import type { JsonNode, JsonlRecord } from "@unquote/core";
import {
  hasJsonNodeChildren,
  isParsed,
  isPreviewRecord,
  isStringifiedNode,
  materializeNode,
} from "@unquote/core";
import { appendJsonPathKey } from "./path-codec";
import { getPreviewPath } from "./record-preview";
import { formatJsonValueLabel, maxStringValueLabelLength, walkJsonNode } from "./json-walk";

export interface TreeRow {
  id: string;
  pathText: string;
  depth: number;
  keyLabel: string;
  isArrayElement?: boolean | undefined;
  kind: JsonNode["kind"];
  valueLabel: string;
  wasStringified: boolean;
  insideStringified: boolean;
  stringifiedDepth: number;
  expanded: boolean;
  node: JsonNode;
}

export const buildRecordRows = (
  record: JsonlRecord,
  expandedStringifiedPaths: ReadonlySet<string>,
) => {
  if (!isParsed(record)) {
    return [];
  }

  const rows: TreeRow[] = [];
  walkJsonNode(record.node, (ctx) => {
    const lastSegment = ctx.pathSegments.at(-1);
    const wasStringified = isStringifiedNode(ctx.node);
    const expanded = !wasStringified || expandedStringifiedPaths.has(ctx.jsonPath);
    rows.push({
      id: `${record.id}:${ctx.jsonPath}`,
      pathText: ctx.jsonPath,
      depth: ctx.pathSegments.length,
      keyLabel: lastSegment?.value ?? "$",
      isArrayElement: lastSegment?.kind === "index",
      kind: ctx.node.kind,
      valueLabel: formatJsonValueLabel(ctx, maxStringValueLabelLength),
      wasStringified,
      // The chain ends with the row's own path when the row *is* a boundary, so
      // anything beyond that means the row was unwrapped out of a parent string.
      insideStringified: ctx.stringifiedChain.length > (wasStringified ? 1 : 0),
      stringifiedDepth: ctx.stringifiedChain.length,
      expanded,
      node: ctx.node,
    });
    return expanded;
  });
  return rows;
};

export const materializeRecord = (record: JsonlRecord) => {
  if (isPreviewRecord(record)) {
    throw new TypeError("Cannot materialize a preview record; load the full record first");
  }
  if (!isParsed(record)) {
    return null;
  }

  return materializeNode(record.node);
};

// Walk only containers and stringified leaves, skipping plain primitives and
// per-node walk contexts to keep 86K-node collection fast.
const collectPathsFromNode = (
  node: JsonNode,
  path: string,
  expandedStringifiedPaths: ReadonlySet<string> | null,
  output: Set<string>,
) => {
  if (isStringifiedNode(node)) {
    output.add(path);
    if (expandedStringifiedPaths !== null && !expandedStringifiedPaths.has(path)) {
      return;
    }
  }
  if (!hasJsonNodeChildren(node)) {
    return;
  }

  const children = node.children;
  if (Array.isArray(children)) {
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      if (hasJsonNodeChildren(child) || isStringifiedNode(child)) {
        collectPathsFromNode(child, `${path}[${index}]`, expandedStringifiedPaths, output);
      }
    }
    return;
  }

  for (const key in children) {
    if (!Object.hasOwn(children, key)) {
      continue;
    }
    const child = children[key]!;
    if (hasJsonNodeChildren(child) || isStringifiedNode(child)) {
      collectPathsFromNode(child, appendJsonPathKey(path, key), expandedStringifiedPaths, output);
    }
  }
};

const collectRecordStringifiedPaths = (
  record: JsonlRecord,
  expandedStringifiedPaths: ReadonlySet<string> | null,
) => {
  // A Preview Record's projected node carries no children, so walking it finds
  // nothing. Its preview already records which top-level fields hold nested
  // JSON. Deeper levels surface once the Full Record resolves and the walk below
  // takes over.
  if (record.status === "preview" && record.preview) {
    return (record.preview.nestedFieldKeys ?? []).map(getPreviewPath);
  }

  if (!isParsed(record)) {
    return [];
  }

  const output = new Set<string>();
  collectPathsFromNode(record.node, "$", expandedStringifiedPaths, output);
  return [...output];
};

export const collectStringifiedPaths = (
  record: JsonlRecord,
  expandedStringifiedPaths: ReadonlySet<string>,
) => collectRecordStringifiedPaths(record, expandedStringifiedPaths);

export const collectAllStringifiedPaths = (record: JsonlRecord) =>
  collectRecordStringifiedPaths(record, null);
