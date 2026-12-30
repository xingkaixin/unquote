import {
  hasJsonNodeChildren,
  stringifyJsonNodeWithLimits,
  truncateAtCodePointBoundary,
} from "@unquote/core";
import type { JsonNode } from "@unquote/core";
import {
  appendJsonPathSegment,
  buildPathTrie,
  formatJsonPath,
  parseTreePath,
  type PathTrieNode,
} from "./path-codec";
import { createYieldController } from "./yield-controller";

export const diffInputBytes = 512 * 1024;

const diffNodeLimit = 50_000;

const diffChangeLimit = 5_000;

// Worst-case JSON escape expands each UTF-16 code unit to 6 ASCII bytes (\uXXXX)
// plus 2 quotes; strings below this threshold cannot exceed diffInputBytes.
const safeIdenticalStringLength = Math.floor((diffInputBytes - 2) / 6);

interface DiffValue {
  text: string;
  truncated: boolean;
}

export interface JsonDifference {
  path: string;
  kind: "added" | "removed" | "changed" | "type";
  before: DiffValue;
  after: DiffValue;
}

interface LazyPathNode {
  readonly parent: LazyPathNode | null;
  readonly key: string | null;
  readonly index: number;
}

interface DiffWorkItem {
  readonly before: JsonNode | undefined;
  readonly after: JsonNode | undefined;
  readonly parent: LazyPathNode | null;
  readonly key: string | null;
  readonly index: number;
  readonly trie: PathTrieNode | null;
}

const materializeLazyPath = (
  parent: LazyPathNode | null,
  key: string | null,
  index: number,
): string => {
  if (parent === null && key === null && index < 0) {
    return "$";
  }
  const segments: Array<{ kind: "key" | "index"; value: string }> = [];
  if (key !== null) {
    segments.push({ kind: "key", value: key });
  } else if (index >= 0) {
    segments.push({ kind: "index", value: String(index) });
  }
  let cursor = parent;
  while (cursor !== null) {
    if (cursor.key !== null) {
      segments.push({ kind: "key", value: cursor.key });
    } else if (cursor.index >= 0) {
      segments.push({ kind: "index", value: String(cursor.index) });
    }
    cursor = cursor.parent;
  }
  let path = "$";
  for (let i = segments.length - 1; i >= 0; i -= 1) {
    path = appendJsonPathSegment(path, segments[i]!);
  }
  return path;
};

export const parseIgnoredPaths = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const path = parseTreePath(line);
      if (!path) throw new Error("invalid-path");
      return formatJsonPath(path);
    });

export const formatDiffInput = (node: JsonNode) => {
  const result = stringifyJsonNodeWithLimits(node, {
    maxBytes: diffInputBytes,
    maxNodes: diffNodeLimit,
  });
  if (!result.complete) throw new RangeError("diff-limit");
  return result.text;
};

const describeNode = (node: JsonNode | undefined): DiffValue => {
  if (!node) return { text: "", truncated: false };
  if (node.kind === "null") return { text: "null", truncated: false };
  if (node.kind === "boolean") return { text: node.value ? "true" : "false", truncated: false };
  if (node.kind === "number" && node.rawValue !== undefined && node.rawValue.length <= 1000) {
    return { text: node.rawValue, truncated: false };
  }
  const result = stringifyJsonNodeWithLimits(node, {
    maxCharacters: 1000,
    maxNodes: diffNodeLimit,
  });
  return { text: result.text, truncated: !result.complete };
};

const describeText = (text: string, start: number): DiffValue => {
  if (start > 0 && text.codePointAt(start - 1)! > 0xffff) start--;
  const excerpt = truncateAtCodePointBoundary(text.slice(start), 1000);
  const omittedEnd = start + excerpt.length < text.length;
  return {
    text: `${start ? "…" : ""}${excerpt}${omittedEnd ? "…" : ""}`,
    truncated: start > 0 || omittedEnd,
  };
};

export const compareJsonNodes = async (
  before: JsonNode,
  after: JsonNode,
  ignored: readonly string[] = [],
  signal?: AbortSignal,
): Promise<JsonDifference[]> => {
  signal?.throwIfAborted();
  const rootTrie = buildPathTrie(ignored);
  const yielder = createYieldController();
  const changes: JsonDifference[] = [];
  const pending: DiffWorkItem[] = [
    { before, after, parent: null, key: null, index: -1, trie: rootTrie },
  ];
  let visited = 0;

  while (pending.length > 0) {
    if ((visited & 255) === 0) {
      signal?.throwIfAborted();
      if (yielder.shouldYield()) {
        await yielder.yieldNow(signal);
      }
    }
    if (++visited > diffNodeLimit || changes.length >= diffChangeLimit) {
      throw new RangeError("diff-limit");
    }
    const item = pending.pop()!;
    const trie = item.trie;
    if (trie?.terminal) {
      continue;
    }

    const left = item.before;
    const right = item.after;
    if (
      (left !== undefined && (left.truncated || left.preview)) ||
      (right !== undefined && (right.truncated || right.preview))
    ) {
      throw new RangeError("diff-limit");
    }

    let beforeValue: DiffValue | undefined;
    let afterValue: DiffValue | undefined;
    if (left && right && left.kind === right.kind) {
      if (hasJsonNodeChildren(left) && hasJsonNodeChildren(right)) {
        const pathNode: LazyPathNode | null =
          item.parent === null && item.key === null && item.index < 0
            ? null
            : { parent: item.parent, key: item.key, index: item.index };

        if (left.kind === "array" && right.kind === "array") {
          const leftChildren = left.children;
          const rightChildren = right.children;
          const maxLen = Math.max(leftChildren.length, rightChildren.length);
          const trieIndices = trie?.indices ?? null;
          for (let index = maxLen - 1; index >= 0; index -= 1) {
            pending.push({
              before: index < leftChildren.length ? leftChildren[index] : undefined,
              after: index < rightChildren.length ? rightChildren[index] : undefined,
              parent: pathNode,
              key: null,
              index,
              trie: trieIndices?.get(index) ?? null,
            });
          }
          continue;
        }

        if (left.kind === "object" && right.kind === "object") {
          const leftChildren = left.children;
          const rightChildren = right.children;
          const leftKeys = Object.keys(leftChildren);
          const rightKeys = Object.keys(rightChildren);
          const trieKeys = trie?.keys ?? null;
          for (let i = rightKeys.length - 1; i >= 0; i -= 1) {
            const key = rightKeys[i]!;
            if (!Object.hasOwn(leftChildren, key)) {
              pending.push({
                before: undefined,
                after: rightChildren[key],
                parent: pathNode,
                key,
                index: -1,
                trie: trieKeys?.get(key) ?? null,
              });
            }
          }
          for (let i = leftKeys.length - 1; i >= 0; i -= 1) {
            const key = leftKeys[i]!;
            pending.push({
              before: leftChildren[key],
              after: Object.hasOwn(rightChildren, key) ? rightChildren[key] : undefined,
              parent: pathNode,
              key,
              index: -1,
              trie: trieKeys?.get(key) ?? null,
            });
          }
          continue;
        }
      }

      if (left.kind === "null") {
        continue;
      }
      if (left.kind === "boolean" && right.kind === "boolean") {
        if (left.value === right.value) {
          continue;
        }
        beforeValue = { text: left.value ? "true" : "false", truncated: false };
        afterValue = { text: right.value ? "true" : "false", truncated: false };
      } else if (left.kind === "number" && right.kind === "number") {
        const leftRaw =
          left.rawValue !== undefined
            ? left.rawValue
            : Number.isFinite(left.value)
              ? String(left.value)
              : "null";
        const rightRaw =
          right.rawValue !== undefined
            ? right.rawValue
            : Number.isFinite(right.value)
              ? String(right.value)
              : "null";
        if (leftRaw === rightRaw && leftRaw.length <= diffInputBytes) {
          continue;
        }
        if (leftRaw.length <= 1000 && rightRaw.length <= 1000) {
          beforeValue = { text: leftRaw, truncated: false };
          afterValue = { text: rightRaw, truncated: false };
        }
      } else if (
        left.kind === "string" &&
        right.kind === "string" &&
        !left.stringifiedPreview &&
        !right.stringifiedPreview &&
        (left.valueLength === undefined || left.valueLength <= left.value.length) &&
        (right.valueLength === undefined || right.valueLength <= right.value.length) &&
        left.value === right.value
      ) {
        if (left.value.length <= safeIdenticalStringLength) {
          continue;
        }
        formatDiffInput(left);
        continue;
      }

      if (beforeValue === undefined) {
        const beforeText = formatDiffInput(left);
        const afterText = formatDiffInput(right);
        if (beforeText === afterText) continue;
        let firstDifference = 0;
        while (beforeText[firstDifference] === afterText[firstDifference]) firstDifference++;
        const start =
          Math.max(beforeText.length, afterText.length) > 1000
            ? Math.max(0, firstDifference - 100)
            : 0;
        beforeValue = describeText(beforeText, start);
        afterValue = describeText(afterText, start);
      }
    }

    changes.push({
      path: materializeLazyPath(item.parent, item.key, item.index),
      kind: !left ? "added" : !right ? "removed" : left.kind !== right.kind ? "type" : "changed",
      before: beforeValue ?? describeNode(left),
      after: afterValue ?? describeNode(right),
    });
  }
  signal?.throwIfAborted();
  return changes;
};
