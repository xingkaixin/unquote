import { afterEach, describe, expect, it, vi } from "vitest";
import {
  formatResult,
  hasJsonNodeChildren,
  isStringifiedNode,
  isTruncatedJsonNode,
  materializeNode,
  MAX_SUPPORTED_DEPTH,
  parseInput,
  parseJsonlRecordLine,
  parsePreviewJsonlRecordLine,
  probeJsonl,
  restoreNode,
} from "../src";
import {
  parseInputForIngestion,
  parseJsonlRecordLineWithValue,
  parsePreviewJsonlRecordLineWithValue,
} from "../src/ingestion";
import { mightBeStringifiedJson } from "../src/json-probe";

afterEach(() => vi.restoreAllMocks());

describe("parseInput", () => {
  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_SUPPORTED_DEPTH + 1])(
    "rejects an unsupported maxDepth of %s",
    (maxDepth) => {
      expect(() => parseInput('{"value":1}', { maxDepth })).toThrow(RangeError);
      expect(() => parseJsonlRecordLine('{"value":1}', 1, { maxDepth })).toThrow(RangeError);
      expect(() => parseJsonlRecordLineWithValue('{"value":1}', 1, { maxDepth })).toThrow(
        RangeError,
      );
    },
  );

  it("parses json and expands stringified nodes", () => {
    const result = parseInput('{"payload":"{\\"user\\":{\\"id\\":42}}"}');
    expect(result.format).toBe("json");
    const children = result.records[0]?.node?.children;
    expect(
      children && !Array.isArray(children) && children.payload
        ? isStringifiedNode(children.payload)
        : false,
    ).toBe(true);
  });

  it("recursively expands consecutive stringified JSON layers", () => {
    const values = [{ answer: 42 }, [1, 2], true, null, 123, "plain"];

    for (const value of values) {
      const payload = JSON.stringify(JSON.stringify(JSON.stringify(value)));
      const result = parseInput(JSON.stringify({ payload }));
      const record = result.records[0];

      if (record?.status !== "full") {
        throw new Error("Expected a full record");
      }

      expect(materializeNode(record.node)).toEqual({ payload: value });
      expect(JSON.parse(formatResult(result))).toEqual({ payload: value });

      const restored = restoreNode(record.node, [["$", "payload"]]);
      expect(materializeNode(restored)).toEqual({ payload });
    }
  });

  it("stores only the facts required by each node shape", () => {
    const record = parseInput('{"object":{"value":1},"array":[true],"primitive":"text"}')
      .records[0];
    if (
      record?.status !== "full" ||
      !hasJsonNodeChildren(record.node) ||
      record.node.kind !== "object"
    ) {
      throw new Error("Expected a full object record");
    }

    expect(record.node).not.toHaveProperty("value");
    expect(record.node).not.toHaveProperty("path");
    expect(record.node).not.toHaveProperty("meta");
    expect(record.node.children.object).toMatchObject({ kind: "object" });
    expect(record.node.children.object).not.toHaveProperty("value");
    expect(record.node.children.array).toMatchObject({ kind: "array" });
    expect(record.node.children.primitive).toEqual({ kind: "string", value: "text" });
  });

  it("parses jsonl line by line", () => {
    const result = parseInput('{"event":"one"}\n{"event":"two"}', { forcedFormat: "jsonl" });
    expect(result.stats.total).toBe(2);
    expect(result.stats.success).toBe(2);
    expect(result.records[1]?.summary).toContain("event:two");
  });

  it("tracks jsonl failures", () => {
    const result = parseInput('{"ok":1}\n{bad}', { forcedFormat: "jsonl" });
    expect(result.stats.failed).toBe(1);
    expect(result.records[1]?.error).toBeTruthy();
  });

  it("does not split surrogate pairs in failed-record summaries", () => {
    const prefix = "a".repeat(71);
    const result = parseInput(`${prefix}😀{`, { forcedFormat: "jsonl" });

    expect(result.records[0]?.summary).toBe(prefix);
  });

  it("keeps forced json as a single error record for jsonl-shaped input", () => {
    const result = parseInput('{"a":1}\n{"a":2}', { forcedFormat: "json" });
    expect(result.format).toBe("json");
    expect(result.stats).toEqual({ total: 1, success: 0, failed: 1 });
    expect(result.records[0]?.error).toBeTruthy();
  });

  it("returns json parse error metadata", () => {
    const result = parseInput("{\n bad\n}");
    const record = result.records[0];

    expect(result.format).toBe("json");
    expect(record?.errorMeta).toMatchObject({
      line: 2,
      column: 2,
      rawLine: " bad",
    });
    expect(record?.rawLine).toBe(" bad");
    expect(record?.errorMeta?.context).toContain("2 |  bad");
    expect(record?.errorMeta?.context).toContain("^");
  });

  it("does not split surrogate pairs in parse-error context lines", () => {
    const prefix = "a".repeat(155);
    const previousLine = `"${prefix}😀tail",`;
    const result = parseInput(`[\n${previousLine}\n bad\n]`);

    expect(JSON.stringify(result.records[0]?.errorMeta?.context)).not.toContain("\\ud83d");
  });

  it("returns jsonl failure metadata and keeps valid records in auto mode", () => {
    const result = parseInput('{"ok":1}\n{bad}\n{"ok":2}');
    const failed = result.records[1];

    expect(result.format).toBe("jsonl");
    expect(result.stats).toEqual({ total: 3, success: 2, failed: 1 });
    expect(failed?.errorMeta).toMatchObject({
      line: 2,
      column: 2,
      rawLine: "{bad}",
    });
    expect(failed?.rawLine).toBe("{bad}");
    expect(failed?.errorMeta?.context).toContain("2 | {bad}");
  });

  it("locates the unexpected token when the engine omits a position and the token is unique", () => {
    // V8's "Unexpected token 'x'" message (no "position"/"line N column N") is the fallback
    // path getUnexpectedTokenPosition covers; 'u' occurs only once here, in "undefined".
    const input = '{"a": undefined}';
    const result = parseInput(input);
    const record = result.records[0];

    expect(record?.error).toContain("Unexpected token 'u'");
    expect(record?.errorMeta).toMatchObject({ line: 1, column: 7 });
    expect(record?.errorMeta?.context).toContain("  |       ^");
  });

  it("gives up on caret positioning when the unexpected token is ambiguous", () => {
    // 'u' also appears earlier inside the string value "contains letter u", so the first
    // occurrence found by a naive indexOf would point at the wrong place; the fallback
    // should refuse to guess instead of anchoring on that earlier, unrelated 'u'.
    const input = '{"a": "contains letter u", "b": undefined}';
    const result = parseInput(input);
    const record = result.records[0];
    const misleadingIndex = input.indexOf("u");

    expect(record?.error).toContain("Unexpected token 'u'");
    expect(record?.errorMeta?.column).not.toBe(misleadingIndex + 1);
    expect(record?.errorMeta).toMatchObject({ line: 1, column: input.length + 1 });
  });

  it("recovers loose jsonl when the first line is malformed without reparsing tested lines", () => {
    const lines = ["{bad}", "{also bad}", '{"ok":3}', '{"ok":4}'];
    const input = lines.join("\n");
    const expected = parseInput(input, { forcedFormat: "jsonl" });
    const parseSpy = vi.spyOn(JSON, "parse");

    const result = parseInput(input);

    expect(result).toEqual(expected);
    for (const line of lines) {
      const lineCalls = parseSpy.mock.calls.filter(([text]) => text === line);
      expect(lineCalls.length).toBeLessThanOrEqual(1);
    }
  });

  it("keeps malformed multi-line pretty JSON as a single JSON error without per-line parses", () => {
    const body = Array.from({ length: 50 }, (_, index) => `  "k${index}": ${index},`).join("\n");
    const input = `{\n${body}\n  "last": bad\n}`;
    const parseSpy = vi.spyOn(JSON, "parse");

    const result = parseInput(input);

    expect(result.format).toBe("json");
    expect(result.stats).toEqual({ total: 1, success: 0, failed: 1 });
    expect(result.records[0]?.errorMeta?.line).toBe(52);
    expect(parseSpy.mock.calls.filter(([text]) => text === input)).toHaveLength(1);
    expect(parseSpy.mock.calls).toHaveLength(1);
  });

  it("parses each physical line once when auto mode falls back to loose jsonl", () => {
    const lines = Array.from({ length: 5 }, (_, index) => `{"index":${index}}`);
    const invalidLine = "{bad}";
    const physicalLines = [...lines, invalidLine];
    const input = physicalLines.join("\n");
    const expected = parseInput(input, { forcedFormat: "jsonl" });
    const parseSpy = vi.spyOn(JSON, "parse");

    const result = parseInput(input);

    expect(result).toEqual(expected);
    for (const [index, line] of physicalLines.entries()) {
      const calls = parseSpy.mock.calls.filter(
        ([input]) =>
          input === line ||
          (line !== invalidLine &&
            typeof input === "string" &&
            !input.includes("\n") &&
            input.startsWith('{"index":') &&
            input.includes(`unquote:number${index}`)),
      );
      expect(calls).toHaveLength(1);
    }
  });

  it("defers parsed values and retains physical line numbers for JSONL ingestion", () => {
    const input = '{"event":"one"}\n\n{bad}\n{"count":2}';
    const parsed = parseInputForIngestion(input, { forcedFormat: "jsonl" });

    expect(parsed.format).toBe("jsonl");
    if (parsed.format !== "jsonl") {
      throw new Error("Expected JSONL ingestion lines");
    }

    expect(parsed.lines).toMatchObject([
      { record: { status: "full", lineNumber: 1 }, materializeValue: expect.any(Function) },
      { record: { status: "failed", lineNumber: 3 } },
      { record: { status: "full", lineNumber: 4 }, materializeValue: expect.any(Function) },
    ]);
    const first = parsed.lines[0];
    const last = parsed.lines[2];
    if (!first || !("materializeValue" in first) || !last || !("materializeValue" in last)) {
      throw new Error("Expected parsed ingestion lines");
    }
    expect(first.materializeValue()).toEqual({ event: "one" });
    expect(parsed.lines[1]).not.toHaveProperty("materializeValue");
    expect(last.materializeValue()).toEqual({ count: 2 });
    expect(parsed.lines.map(({ record }) => record)).toEqual(
      parseInput(input, { forcedFormat: "jsonl" }).records,
    );
  });

  it("keeps single-document JSON outside the line-ingestion seam", () => {
    const input = '{"ok":true}';

    expect(parseInputForIngestion(input)).toEqual({
      format: "json",
      result: parseInput(input),
    });
  });

  it("parses a jsonl line with record identity", () => {
    const record = parseJsonlRecordLine('{"event":"two"}', 7);
    expect(record.id).toBe("record-7");
    expect(record.lineNumber).toBe(7);
    expect(record.summary).toBe("event:two");
  });

  it("does not split surrogate pairs in record summaries", () => {
    const preferredPrefix = "a".repeat(47);
    const fallbackPrefix = "b".repeat(71);

    expect(
      parseJsonlRecordLine(JSON.stringify({ message: `${preferredPrefix}😀tail` }), 1).summary,
    ).toBe(`message:${preferredPrefix}`);
    expect(
      parseJsonlRecordLine(JSON.stringify({ description: `${fallbackPrefix}😀tail` }), 2).summary,
    ).toBe(`description:${fallbackPrefix}`);
    expect(parseJsonlRecordLine(JSON.stringify(`${fallbackPrefix}😀tail`), 3).summary).toBe(
      fallbackPrefix,
    );
  });

  it("bounds failed previews while preserving full error source and identity", () => {
    const line = '{"message":"' + "a".repeat(1024 * 1024) + '"';
    const full = parseJsonlRecordLine(line, 7);
    for (const preview of [
      parsePreviewJsonlRecordLine(line, 7),
      parsePreviewJsonlRecordLineWithValue(line, 7).record,
    ]) {
      expect(preview).toMatchObject({
        status: "failed",
        id: full.id,
        lineNumber: 7,
        rawLineTruncated: true,
      });
      expect(preview.errorMeta?.line).toBe(full.errorMeta?.line);
      expect(preview.errorMeta?.column).toBe(full.errorMeta?.column);
      expect(JSON.stringify(preview).length).toBeLessThan(2500);
    }
    expect(full.rawLine).toBe(line);
    expect(full).not.toHaveProperty("rawLineTruncated");
    expect(parsePreviewJsonlRecordLine("{bad}", 7)).toEqual(parseJsonlRecordLine("{bad}", 7));
  });

  it("returns parsed JSONL values with full and preview records", () => {
    const line = '{"event":"two","count":2}';
    const full = parseJsonlRecordLineWithValue(line, 7);
    const preview = parsePreviewJsonlRecordLineWithValue(line, 7);
    const failed = parseJsonlRecordLineWithValue("{bad}", 8);

    expect(full).toMatchObject({
      value: { event: "two", count: 2 },
      record: { status: "full", id: "record-7" },
    });
    expect(preview).toMatchObject({
      value: { event: "two", count: 2 },
      record: { status: "preview", id: "record-7" },
    });
    expect(failed).toMatchObject({
      record: { status: "failed", id: "record-8" },
    });
    expect(failed).not.toHaveProperty("value");
  });

  it("projects Preview Records from the same stringified JSON semantics", () => {
    const line = JSON.stringify({
      object: '{"ok":true}',
      array: "[1,2]",
      string: '"abc"',
      number: "123",
      true: "true",
      false: "false",
      null: "null",
      padded: ' \n {"ok":true} \t',
      invalid: "{not json",
      leadingZero: "01",
      literalPrefix: "trueX",
      sign: "-",
      fraction: "1.",
      exponent: "1e",
      bom: '﻿{"ok":true}',
      empty: "",
      whitespace: " \t ",
      container: {},
    });
    const preview = parsePreviewJsonlRecordLine(line, 7);
    const hydrated = parseJsonlRecordLine(line, 7);
    if (!hydrated.node?.children || Array.isArray(hydrated.node.children)) {
      throw new Error("Expected hydrated object children");
    }

    expect(preview).toMatchObject({
      status: "preview",
      preview: {
        containers: { container: "object" },
        nestedFieldKeys: [
          "object",
          "array",
          "string",
          "number",
          "true",
          "false",
          "null",
          "padded",
          "bom",
        ],
      },
    });
    expect(preview.node?.children).toBeUndefined();
    for (const [key, child] of Object.entries(hydrated.node.children)) {
      expect(isStringifiedNode(child), key).toBe(preview.preview?.nestedFieldKeys?.includes(key));
    }
  });

  it("does not split a surrogate pair in Preview Record fields", () => {
    const prefix = "a".repeat(159);
    const preview = parsePreviewJsonlRecordLine(JSON.stringify({ message: `${prefix}😀tail` }), 7);
    const message = preview.preview?.fields.message;
    if (typeof message !== "string") {
      throw new Error("Expected a string preview field");
    }

    expect(JSON.stringify(message)).not.toContain("\\ud83d");
    expect(message).toBe(prefix);
  });

  it("keeps Preview Record root string semantics aligned with Full Records", () => {
    for (const value of ['{"ok":true}', "true", "{not json"]) {
      const line = JSON.stringify(value);
      const preview = parsePreviewJsonlRecordLine(line, 3);
      const hydrated = parseJsonlRecordLine(line, 3);

      expect(isStringifiedNode(preview.node!)).toBe(isStringifiedNode(hydrated.node!));
    }
  });

  it("restores raw stringified value", () => {
    const result = parseInput('{"payload":"{\\"ok\\":true}"}');
    const root = result.records[0]?.node;
    expect(root).toBeTruthy();
    if (!root || !root.children || Array.isArray(root.children)) {
      return;
    }

    const restored = restoreNode(root, [["$", "payload"]]);
    if (!restored.children || Array.isArray(restored.children)) {
      return;
    }

    const payload = restored.children.payload;
    expect(payload).toBeTruthy();
    if (!payload) {
      return;
    }
    expect(payload.kind).toBe("string");
    expect(payload.value).toBe('{"ok":true}');
  });

  it("restores only the selected dotted key", () => {
    const result = parseInput('{"a.b":"{\\"flat\\":true}","a":{"b":"{\\"nested\\":true}"}}');
    const root = result.records[0]?.node;
    expect(root?.children).toBeTruthy();
    if (!root?.children || Array.isArray(root.children)) {
      throw new Error("Expected an object root");
    }

    const restored = restoreNode(root, [["$", "a.b"]]);
    if (!restored.children || Array.isArray(restored.children)) {
      throw new Error("Expected a restored object root");
    }

    const restoredNested = restored.children.a;
    if (!restoredNested?.children || Array.isArray(restoredNested.children)) {
      throw new Error("Expected nested object children");
    }

    expect(restored.children["a.b"]).toMatchObject({ kind: "string", value: '{"flat":true}' });
    expect(restoredNested.children.b?.kind).toBe("object");
    expect(isStringifiedNode(restoredNested.children.b!)).toBe(true);
  });

  it("matches special restore path segments exactly", () => {
    const escapedKey = 'quote"\\';
    const result = parseInput(
      JSON.stringify({
        "": JSON.stringify({ empty: true }),
        0: JSON.stringify({ numeric: true }),
        "items[0]": JSON.stringify({ flat: true }),
        [escapedKey]: JSON.stringify({ escaped: true }),
        items: [JSON.stringify({ indexed: true }), JSON.stringify({ sibling: true })],
      }),
    );
    const root = result.records[0]?.node;
    if (!root?.children || Array.isArray(root.children)) {
      throw new Error("Expected an object root");
    }

    const restored = restoreNode(root, [
      ["$", ""],
      ["$", "0"],
      ["$", "items[0]"],
      ["$", escapedKey],
    ]);
    if (!restored.children || Array.isArray(restored.children)) {
      throw new Error("Expected a restored object root");
    }

    expect(restored.children[""]).toMatchObject({ kind: "string", value: '{"empty":true}' });
    expect(restored.children["0"]).toMatchObject({ kind: "string", value: '{"numeric":true}' });
    expect(restored.children["items[0]"]).toMatchObject({ kind: "string", value: '{"flat":true}' });
    expect(restored.children[escapedKey]).toMatchObject({
      kind: "string",
      value: '{"escaped":true}',
    });

    const items = restored.children.items;
    if (!items?.children || !Array.isArray(items.children)) {
      throw new Error("Expected array children");
    }
    expect(items.children[0]?.kind).toBe("object");
    expect(isStringifiedNode(items.children[0]!)).toBe(true);

    const restoredArray = restoreNode(root, [["$", "items", "0"]]);
    if (!restoredArray.children || Array.isArray(restoredArray.children)) {
      throw new Error("Expected a restored object root");
    }
    const restoredItems = restoredArray.children.items;
    if (!restoredItems?.children || !Array.isArray(restoredItems.children)) {
      throw new Error("Expected array children");
    }
    expect(restoredItems.children[0]).toMatchObject({ kind: "string", value: '{"indexed":true}' });
    expect(restoredItems.children[1]?.kind).toBe("object");
    expect(isStringifiedNode(restoredItems.children[1]!)).toBe(true);
    expect(restoredArray.children["items[0]"]?.kind).toBe("object");
    expect(isStringifiedNode(restoredArray.children["items[0]"]!)).toBe(true);
  });

  it("shares untouched subtrees in restoreNode and ignores malformed array indices", () => {
    const result = parseInput(
      JSON.stringify({
        target: JSON.stringify({ restored: true }),
        untouched: { deep: [1, 2, 3] },
        items: [JSON.stringify({ a: 1 }), JSON.stringify({ b: 2 })],
      }),
    );
    const root = result.records[0]?.node;
    if (!root?.children || Array.isArray(root.children)) {
      throw new Error("Expected an object root");
    }

    expect(restoreNode(root, [])).toBe(root);
    expect(
      restoreNode(root, [
        ["$", "items", "01"],
        ["$", "items", "-1"],
        ["other", "target"],
      ]),
    ).toBe(root);

    const restored = restoreNode(root, [["$", "target"]]);
    if (!restored.children || Array.isArray(restored.children)) {
      throw new Error("Expected a restored object root");
    }
    expect(restored.children.target).toEqual({ kind: "string", value: '{"restored":true}' });
    expect(restored.children.untouched).toBe(root.children.untouched);
    expect(restored.children.items).toBe(root.children.items);

    const restoredAll = restoreNode(root);
    if (!restoredAll.children || Array.isArray(restoredAll.children)) {
      throw new Error("Expected a restored object root");
    }
    expect(restoredAll.children.untouched).toBe(root.children.untouched);
    expect(restoredAll.children.target).toEqual({ kind: "string", value: '{"restored":true}' });
  });

  it("formats back to json", () => {
    const result = parseInput('{"payload":"{\\"ok\\":true}"}');
    expect(formatResult(result)).toContain('"ok": true');
  });

  it("formats each JSONL record as one parseable physical line", () => {
    const result = parseInput('{"a":1}\n[1,2]\ntrue\n"text"', { forcedFormat: "jsonl" });
    const lines = formatResult(result).split("\n");

    expect(lines).toHaveLength(4);
    expect(lines.map((line) => JSON.parse(line))).toEqual([{ a: 1 }, [1, 2], true, "text"]);
  });

  it("ignores indentation for JSONL output", () => {
    const result = parseInput('{"a":{"b":1}}\n{"c":2}', { forcedFormat: "jsonl" });

    expect(formatResult(result, { indent: 8 })).toBe('{"a":{"b":1}}\n{"c":2}');
  });

  it("serializes failed JSONL records as parseable null placeholders", () => {
    const result = parseInput('{"ok":1}\n{bad}', { forcedFormat: "jsonl" });
    const lines = formatResult(result).split("\n");

    expect(lines.map((line) => JSON.parse(line))).toEqual([{ ok: 1 }, null]);
  });

  it("round-trips successful JSONL record values", () => {
    const source = '{"a":1}\n[1,2]\nfalse';
    const formatted = formatResult(parseInput(source, { forcedFormat: "jsonl" }));
    const reparsed = parseInput(formatted, { forcedFormat: "jsonl" });

    expect(reparsed.stats).toEqual({ total: 3, success: 3, failed: 0 });
    expect(reparsed.records.map((record) => materializeNode(record.node!))).toEqual([
      { a: 1 },
      [1, 2],
      false,
    ]);
  });

  it("truncates deep native containers without reporting a parse failure", () => {
    const input = `${'{"value":'.repeat(3_000)}null${"}".repeat(3_000)}`;
    const result = parseInput(input, { maxDepth: 10 });

    expect(result.stats).toEqual({ total: 1, success: 1, failed: 0 });
    let node = result.records[0]?.node;
    for (let depth = 0; depth < 10; depth += 1) {
      if (!node?.children || Array.isArray(node.children)) {
        throw new Error(`Expected object children at depth ${depth}`);
      }
      node = node.children.value;
    }
    expect(node).toMatchObject({
      kind: "object",
      truncated: true,
    });
    expect(isTruncatedJsonNode(node!)).toBe(true);
    expect(node?.children).toBeUndefined();
  });

  it("protects deep native containers with the default depth budget", () => {
    const input = `${'{"value":'.repeat(3_000)}null${"}".repeat(3_000)}`;

    expect(parseInput(input).stats).toEqual({ total: 1, success: 1, failed: 0 });
  });

  it("preserves truncated container values for materialization", () => {
    const result = parseInput('{"items":[[{"value":1}]]}', { maxDepth: 1 });
    const root = result.records[0]?.node;
    if (!root) {
      throw new Error("Expected a root node");
    }

    expect(materializeNode(root)).toEqual({ items: [[{ value: 1 }]] });
    expect(JSON.parse(formatResult(result))).toEqual({ items: [[{ value: 1 }]] });
  });

  it("applies the depth budget to stringified JSON", () => {
    const result = parseInput('{"payload":"{\\"nested\\":{\\"value\\":1}}"}', { maxDepth: 1 });
    const root = result.records[0]?.node;
    if (!root?.children || Array.isArray(root.children)) {
      throw new Error("Expected object children");
    }

    expect(root.children.payload).toMatchObject({
      kind: "object",
      truncated: true,
    });
    expect(isStringifiedNode(root.children.payload!)).toBe(true);
    expect(materializeNode(root)).toEqual({ payload: { nested: { value: 1 } } });
  });

  it("protects deep native containers in JSONL records", () => {
    const deepRecord = `${"[".repeat(3_000)}null${"]".repeat(3_000)}`;
    const result = parseInput(deepRecord, { forcedFormat: "jsonl", maxDepth: 8 });

    expect(result.stats).toEqual({ total: 1, success: 1, failed: 0 });
    expect(result.records[0]?.node?.kind).toBe("array");
  });
});

describe("probeJsonl", () => {
  it("accepts multi-line valid jsonl", () => {
    const probe = probeJsonl('{"a":1}\n{"a":2}\n{"a":3}');
    expect(probe).toEqual({ sampledLines: 3, isLikelyJsonl: true });
  });

  it("rejects a single json document without parsing it", () => {
    const parse = vi.spyOn(JSON, "parse");
    const probe = probeJsonl('{"a":1}');
    expect(probe).toEqual({ sampledLines: 1, isLikelyJsonl: false });
    expect(parse).not.toHaveBeenCalled();
    parse.mockRestore();
  });

  it("rejects mixed valid and invalid lines", () => {
    const probe = probeJsonl('{"a":1}\nnot-json\n{"a":2}');
    expect(probe).toEqual({ sampledLines: 3, isLikelyJsonl: false });
  });

  it("handles crlf line endings and skips blank lines", () => {
    const probe = probeJsonl('{"a":1}\r\n\r\n{"a":2}\r\n');
    expect(probe).toEqual({ sampledLines: 2, isLikelyJsonl: true });
  });

  it("samples only the first lines, so later garbage is not seen", () => {
    const valid = Array.from({ length: 8 }, (_, index) => `{"line":${index}}`).join("\n");
    const probe = probeJsonl(`${valid}\nnot-json`);
    expect(probe).toEqual({ sampledLines: 8, isLikelyJsonl: true });
  });

  it("respects a custom sample limit", () => {
    const probe = probeJsonl('{"a":1}\nnot-json\n{"a":2}', 2);
    expect(probe).toEqual({ sampledLines: 2, isLikelyJsonl: false });
  });

  it("returns empty counts for empty input", () => {
    expect(probeJsonl("")).toEqual({ sampledLines: 0, isLikelyJsonl: false });
  });
});

describe("mightBeStringifiedJson", () => {
  it("requires matching closing delimiters for containers and strings", () => {
    expect(mightBeStringifiedJson("[2026-11-19] INFO starting server")).toBe(false);
    expect(mightBeStringifiedJson("[tool_result] ok")).toBe(false);
    expect(mightBeStringifiedJson("{note} trailing text")).toBe(false);
    expect(mightBeStringifiedJson("{ user: 'alice', action: 'login' }")).toBe(false);
    expect(mightBeStringifiedJson("{ return x + y; }")).toBe(false);
    expect(mightBeStringifiedJson("{ 1: 2 }")).toBe(false);
    expect(mightBeStringifiedJson('"quoted" trailing')).toBe(false);
    expect(mightBeStringifiedJson("{")).toBe(false);
    expect(mightBeStringifiedJson("[")).toBe(false);
    expect(mightBeStringifiedJson('"')).toBe(false);

    expect(mightBeStringifiedJson("{}")).toBe(true);
    expect(mightBeStringifiedJson("{  \n }")).toBe(true);
    expect(mightBeStringifiedJson('  {"a":1} \n')).toBe(true);
    expect(mightBeStringifiedJson("[1, 2]")).toBe(true);
    expect(mightBeStringifiedJson('""')).toBe(true);
  });
});

describe("createPreviewJsonlRecord root stringified JSON", () => {
  it("marks root stringified JSON as a stringified preview without expanding", () => {
    const inner = JSON.stringify({ payload: "x".repeat(200) });
    const line = JSON.stringify(inner);
    const record = parsePreviewJsonlRecordLine(line, 1);

    expect(record.status).toBe("preview");
    expect(record.node).toEqual({
      kind: "string",
      value: inner.slice(0, 160),
      stringifiedPreview: true,
      valueLength: inner.length,
    });
  });
});
