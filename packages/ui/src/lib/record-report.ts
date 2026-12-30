import { SourceReadLimitError } from "./local-file-reader";
import { hasJsonNodeChildren, stringifyJsonNodeWithLimits } from "@unquote/core";
import type { FullJsonlRecord, JsonNode, JsonlRecord } from "@unquote/core";
import { utf8ByteLength } from "./copy-limits";
import {
  buildPathTrie,
  formatJsonPath,
  isPathWithin,
  parseTreePath,
  type PathTrieNode,
} from "./path-codec";
import type { PublishedSourceRevision } from "./published-source";
import { createYieldController, type YieldController } from "./yield-controller";

export const reportBytesLimit = 8 * 1024 * 1024;

export const reportRecordLimit = 1000;

export const reportNodeLimit = 50_000;

export interface RecordReport {
  markdown: string;
  jsonl: string;
  lineNumbers: number[];
  redacted: number;
}

export const selectReportRecords = (records: JsonlRecord[], selection: string) => {
  const requested = new Set<number>();
  for (const token of selection.split(",").map((part) => part.trim())) {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(token);
    if (!match) throw new Error("invalid-lines");
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 1 ||
      end < start ||
      end - start >= reportRecordLimit
    )
      throw new RangeError("report-lines-limit");
    for (let line = start; line <= end; line++) {
      requested.add(line);
      if (requested.size > reportRecordLimit) throw new RangeError("report-lines-limit");
    }
  }
  const selected = records.filter((record) => requested.has(record.lineNumber));
  if (selected.length !== requested.size) throw new Error("missing-lines");
  return selected;
};

export const parseRedactedPaths = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const segments = parseTreePath(line);
      if (!segments) throw new Error("invalid-path");
      return formatJsonPath(segments);
    });

export const reportRedactionPaths = (text: string) =>
  parseRedactedPaths(text).filter(
    (path, index, all) =>
      !all.some((other, i) => i !== index && other !== path && isPathWithin(path, other)),
  );

const isIncompleteReportNode = (node: JsonNode) =>
  Boolean(
    node.preview ||
    node.truncated ||
    (node.kind === "string" &&
      (node.stringifiedPreview ||
        (node.valueLength !== undefined && node.valueLength > node.value.length))),
  );

interface RedactState {
  visits: number;
  redacted: number;
}

const validateReportSubtree = async (
  root: JsonNode,
  state: RedactState,
  signal: AbortSignal,
  yielder: YieldController,
) => {
  const stack: JsonNode[] = [root];
  while (stack.length > 0) {
    if ((state.visits & 255) === 0) {
      signal.throwIfAborted();
      if (yielder.shouldYield()) {
        await yielder.yieldNow(signal);
      }
    }
    const node = stack.pop()!;
    if (++state.visits > reportNodeLimit) throw new RangeError("report-node-limit");
    if (isIncompleteReportNode(node)) throw new RangeError("report-incomplete");
    if (hasJsonNodeChildren(node)) {
      if (node.kind === "array") {
        const children = node.children;
        for (let index = children.length - 1; index >= 0; index -= 1) {
          stack.push(children[index]!);
        }
      } else {
        const children = node.children;
        for (const key in children) {
          if (Object.hasOwn(children, key)) {
            stack.push(children[key]!);
          }
        }
      }
    }
  }
};

// Path-guided copy-on-write redaction: only containers on the path to a
// redaction target are cloned; untouched subtrees are validated in place.
const redactNodeWithTrieInternal = async (
  node: JsonNode,
  trie: PathTrieNode | null,
  state: RedactState,
  signal: AbortSignal,
  yielder: YieldController,
): Promise<JsonNode> => {
  if ((state.visits & 255) === 0) {
    signal.throwIfAborted();
    if (yielder.shouldYield()) {
      await yielder.yieldNow(signal);
    }
  }
  if (trie === null) {
    await validateReportSubtree(node, state, signal, yielder);
    return node;
  }
  if (++state.visits > reportNodeLimit) throw new RangeError("report-node-limit");
  if (trie.terminal) {
    state.redacted += 1;
    return { kind: "string", value: "[REDACTED]" };
  }
  if (isIncompleteReportNode(node)) throw new RangeError("report-incomplete");
  if (!hasJsonNodeChildren(node)) {
    return node;
  }

  if (node.kind === "array") {
    const children = node.children;
    const trieIndices = trie.indices;
    if (!trieIndices || trieIndices.size === 0) {
      for (let index = 0; index < children.length; index += 1) {
        await validateReportSubtree(children[index]!, state, signal, yielder);
      }
      return node;
    }
    const output: JsonNode[] = [];
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!;
      const childTrie = trieIndices.get(index) ?? null;
      output.push(await redactNodeWithTrieInternal(child, childTrie, state, signal, yielder));
    }
    return { kind: "array", children: output };
  }

  const children = node.children;
  const trieKeys = trie.keys;
  if (!trieKeys || trieKeys.size === 0) {
    for (const key in children) {
      if (Object.hasOwn(children, key)) {
        await validateReportSubtree(children[key]!, state, signal, yielder);
      }
    }
    return node;
  }
  // SAFETY: A fresh null-prototype dictionary has no inherited fields and is populated only with validated or redacted JsonNodes.
  const output = Object.create(null) as Record<string, JsonNode>;
  for (const key in children) {
    if (!Object.hasOwn(children, key)) {
      continue;
    }
    const child = children[key]!;
    const childTrie = trieKeys.get(key) ?? null;
    output[key] = await redactNodeWithTrieInternal(child, childTrie, state, signal, yielder);
  }
  return { kind: "object", children: output };
};

export const redactReportNodeWithTrie = async (
  root: JsonNode,
  trie: PathTrieNode | null,
  signal: AbortSignal,
  yielder = createYieldController(),
) => {
  signal.throwIfAborted();
  const state: RedactState = { visits: 0, redacted: 0 };
  const node = await redactNodeWithTrieInternal(root, trie, state, signal, yielder);
  signal.throwIfAborted();
  return { node, redacted: state.redacted };
};

export const redactReportNode = async (
  root: JsonNode,
  paths: readonly string[],
  signal: AbortSignal,
) => redactReportNodeWithTrie(root, buildPathTrie(paths), signal);

export const fenced = (text: string, language: string) => {
  if (!text.includes("`")) {
    return `\`\`\`${language}\n${text}\n\`\`\``;
  }
  let length = 3;
  for (const match of text.matchAll(/`+/g)) length = Math.max(length, match[0].length + 1);
  const fence = "`".repeat(length);
  return `${fence}${language}\n${text}\n${fence}`;
};

// Delivers each selected Record in source order as a Full Record. Local files are
// re-read line by line so selected Records never require bulk hydration.
export const streamReportRecords = async (
  source: PublishedSourceRevision,
  selected: readonly JsonlRecord[],
  consume: (record: FullJsonlRecord) => Promise<void>,
  signal: AbortSignal,
) => {
  const yielder = createYieldController();
  let delivered = 0;
  const accept = async (record: JsonlRecord) => {
    signal.throwIfAborted();
    const expected = selected[delivered];
    if (
      record.status !== "full" ||
      record.id !== expected?.id ||
      record.lineNumber !== expected.lineNumber
    )
      throw new Error("invalid-record");
    delivered++;
    await consume(record);
    if (yielder.shouldYield()) {
      await yielder.yieldNow(signal);
    }
  };
  if (source.kind === "local-file") {
    try {
      await source.access.streamRecords(
        new Set(selected.map((record) => record.lineNumber)),
        accept,
        signal,
        reportBytesLimit,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof SourceReadLimitError) throw new RangeError("report-limit");
      throw error;
    }
  } else {
    for (const record of selected) await accept(record);
  }
  signal.throwIfAborted();
  if (delivered !== selected.length) throw new Error("missing-lines");
};

export const buildRecordReport = async (
  source: PublishedSourceRevision,
  records: JsonlRecord[],
  selection: string,
  redactions: string,
  notes: string,
  signal: AbortSignal,
): Promise<RecordReport> => {
  signal.throwIfAborted();
  const selected = selectReportRecords(records, selection);
  const paths = reportRedactionPaths(redactions);
  const trie = buildPathTrie(paths);
  let bytes = utf8ByteLength(notes);
  if (bytes > reportBytesLimit) throw new RangeError("report-limit");
  const bodies: string[] = [];
  const sections: string[] = [];
  let redacted = 0;
  const yielder = createYieldController();
  await streamReportRecords(
    source,
    selected,
    async (record) => {
      const sanitized = await redactReportNodeWithTrie(record.node, trie, signal, yielder);
      const body = stringifyJsonNodeWithLimits(sanitized.node, {
        maxBytes: reportBytesLimit - bytes,
        maxNodes: reportNodeLimit,
      });
      if (!body.complete) throw new RangeError("report-limit");
      bytes += utf8ByteLength(body.text);
      redacted += sanitized.redacted;
      bodies.push(body.text);
      sections.push(`## Line ${record.lineNumber}\n\n${fenced(body.text, "json")}`);
    },
    signal,
  );
  return {
    markdown: `# Unquote report\n\n${notes ? `## Notes\n\n${fenced(notes, "text")}\n\n` : ""}${sections.join("\n\n")}\n`,
    jsonl: bodies.join("\n") + "\n",
    lineNumbers: selected.map((record) => record.lineNumber),
    redacted,
  };
};
