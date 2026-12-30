import { describe, expect, it } from "vitest";
import type { JsonNode } from "../src";
import {
  materializeNode,
  parseInput,
  stringifyJsonNode,
  stringifyJsonNodeBounded,
  stringifyJsonNodeWithLimits,
} from "../src";
import { tryExpandCanonicalStringLayer, tryParseCanonicalExpandedJson } from "../src/ingestion";

describe("stringifyJsonNodeBounded", () => {
  it("matches full serialization below the limit", () => {
    const node: JsonNode = {
      kind: "object",
      children: { message: { kind: "string", value: "hello" } },
    };

    expect(stringifyJsonNodeBounded(node, 100, { indent: 2 })).toEqual({
      text: stringifyJsonNode(node, { indent: 2 }),
      truncated: false,
    });
  });

  it("stops reading the tree once the output limit is reached", () => {
    // oxlint-disable-next-line anti-slop/no-known-value-widening -- The fixture adds throwing child getters after initialization to verify bounded traversal.
    const children: Record<string, JsonNode> = {
      payload: { kind: "string", value: "x".repeat(1_000) },
    };
    Object.defineProperty(children, "unreachable", {
      enumerable: true,
      get() {
        throw new Error("read beyond output budget");
      },
    });
    const node: JsonNode = { kind: "object", children };

    expect(stringifyJsonNodeBounded(node, 50, { indent: 2 })).toEqual({
      text: expect.any(String),
      truncated: true,
    });
  });

  it("does not split a Unicode code point at the boundary", () => {
    const node: JsonNode = { kind: "string", value: "😀" };
    const result = stringifyJsonNodeBounded(node, 2);

    expect(result.text).toBe('"');
    expect(result.truncated).toBe(true);
  });
});

describe("stringifyJsonNodeWithLimits", () => {
  it("finishes measuring bytes after the character preview is full", () => {
    const node: JsonNode = { kind: "string", value: "hello" };

    expect(stringifyJsonNodeWithLimits(node, { maxCharacters: 2, maxBytes: 100 })).toEqual({
      text: '"h',
      complete: true,
      characterLimitExceeded: true,
      byteLimitExceeded: false,
      nodeLimitExceeded: false,
    });
  });

  it("measures the UTF-8 output budget", () => {
    const node: JsonNode = { kind: "string", value: "😀" };
    const result = stringifyJsonNodeWithLimits(node, { maxBytes: 4 });

    expect(result.text).toBe('"');
    expect(new TextEncoder().encode(result.text).byteLength).toBeLessThanOrEqual(4);
    expect(result.complete).toBe(false);
    expect(result.byteLimitExceeded).toBe(true);
    expect(result.nodeLimitExceeded).toBe(false);
  });

  it("does not append a number lexeme past the byte budget", () => {
    const node: JsonNode = {
      kind: "number",
      value: 1,
      rawValue: "12345678901234567890",
    };

    expect(stringifyJsonNodeWithLimits(node, { maxBytes: 8 })).toEqual({
      text: "12345678",
      complete: false,
      characterLimitExceeded: false,
      byteLimitExceeded: true,
      nodeLimitExceeded: false,
    });
  });

  it("stops before reading a child beyond the node budget", () => {
    let reads = 0;
    const children = new Proxy<JsonNode[]>(
      [
        { kind: "number", value: 1, rawValue: "1" },
        { kind: "number", value: 2, rawValue: "2" },
      ],
      {
        get(target, property, receiver) {
          if (typeof property === "string" && /^\d+$/.test(property)) {
            reads += 1;
          }
          // oxlint-disable-next-line anti-slop/no-reflect-get -- Forward Proxy property access with the original receiver so getters preserve their semantics.
          return Reflect.get(target, property, receiver);
        },
      },
    );

    const result = stringifyJsonNodeWithLimits({ kind: "array", children }, { maxNodes: 2 });

    expect(result.nodeLimitExceeded).toBe(true);
    expect(reads).toBe(1);
  });

  it.each<{ name: string; node: JsonNode; opening: string }>([
    { name: "empty array", node: { kind: "array", children: [] }, opening: "[" },
    { name: "empty object", node: { kind: "object", children: {} }, opening: "{" },
  ])("marks $name incomplete when its closing bracket exceeds limits", ({ node, opening }) => {
    expect(stringifyJsonNodeWithLimits(node, { maxBytes: 1 })).toEqual({
      text: opening,
      complete: false,
      characterLimitExceeded: false,
      byteLimitExceeded: true,
      nodeLimitExceeded: false,
    });
    expect(stringifyJsonNodeWithLimits(node, { maxCharacters: 1 })).toEqual({
      text: opening,
      complete: false,
      characterLimitExceeded: true,
      byteLimitExceeded: false,
      nodeLimitExceeded: false,
    });
    expect(stringifyJsonNodeWithLimits(node, { maxBytes: 2 })).toEqual({
      text: opening === "[" ? "[]" : "{}",
      complete: true,
      characterLimitExceeded: false,
      byteLimitExceeded: false,
      nodeLimitExceeded: false,
    });
  });

  it("measures multi-byte UTF-8 widths accurately without splitting code points", () => {
    // 1-byte quote + 2-byte 'é' + 3-byte '中' + 4-byte '😀' + 1-byte quote = 11 bytes.
    const node: JsonNode = { kind: "string", value: "é中😀" };

    expect(stringifyJsonNodeWithLimits(node, { maxBytes: 11 })).toEqual({
      text: '"é中😀"',
      complete: true,
      characterLimitExceeded: false,
      byteLimitExceeded: false,
      nodeLimitExceeded: false,
    });
    expect(stringifyJsonNodeWithLimits(node, { maxBytes: 9 })).toEqual({
      text: '"é中',
      complete: false,
      characterLimitExceeded: false,
      byteLimitExceeded: true,
      nodeLimitExceeded: false,
    });
    expect(stringifyJsonNodeWithLimits(node, { maxBytes: 5 })).toEqual({
      text: '"é',
      complete: false,
      characterLimitExceeded: false,
      byteLimitExceeded: true,
      nodeLimitExceeded: false,
    });
  });

  it("preserves exact number lexemes and truncated containers with and without JSON.rawJSON", () => {
    const source =
      '{"big":1234567890123456789,"negZero":-0,"decimal":1.0,"exp":1e5,"trailing":0.100,"proto":{"__proto__":"ok"},"text":"line\\n\\"quote\\"😀"}';
    const record = parseInput(source, { forcedFormat: "json" }).records[0];
    if (record?.status !== "full") throw new Error("expected full record");

    const expectedCompact = stringifyJsonNode(record.node);
    const expectedPretty = stringifyJsonNode(record.node, { indent: 2 });
    expect(expectedCompact).toBe(source);
    expect(expectedPretty).toContain('"big": 1234567890123456789');
    expect(expectedPretty).toContain('"negZero": -0');
    expect(expectedPretty).toContain('"decimal": 1.0');
    expect(expectedPretty).toContain('"exp": 1e5');
    expect(expectedPretty).toContain('"trailing": 0.100');

    expect(stringifyJsonNodeWithLimits(record.node, { maxBytes: 1024 })).toEqual({
      text: source,
      complete: true,
      characterLimitExceeded: false,
      byteLimitExceeded: false,
      nodeLimitExceeded: false,
    });

    interface JsonWithRawJson extends JSON {
      rawJSON?: unknown;
    }

    const jsonRecord: JsonWithRawJson = JSON;
    const originalRawJson = jsonRecord.rawJSON;
    try {
      jsonRecord.rawJSON = undefined;
      expect(stringifyJsonNode(record.node)).toBe(expectedCompact);
      expect(stringifyJsonNode(record.node, { indent: 2 })).toBe(expectedPretty);
    } finally {
      jsonRecord.rawJSON = originalRawJson;
    }

    const truncated = parseInput('{"deep":{"big":1234567890123456789,"trail":1.0}}', {
      forcedFormat: "json",
      maxDepth: 1,
    }).records[0];
    if (truncated?.status !== "full") throw new Error("expected truncated record");
    expect(stringifyJsonNode(truncated.node)).toBe(
      '{"deep":{"big":1234567890123456789,"trail":1.0}}',
    );
    expect(
      stringifyJsonNodeWithLimits(truncated.node, { maxBytes: 256 }, { indent: 2 }).text,
    ).toContain('"big": 1234567890123456789');
  });

  it("materializes fast-path numbers identically to safe and approximate rules", () => {
    const safeSource = '{"zero":0,"negZero":-0,"int":123456789012345,"dec":12.345,"neg":-0.125}';
    const safeRecord = parseInput(safeSource, { forcedFormat: "json" }).records[0];
    if (safeRecord?.status !== "full") throw new Error("expected full record");
    const materialized = materializeNode(safeRecord.node);
    expect(materialized).toEqual({
      zero: 0,
      negZero: -0,
      int: 123456789012345,
      dec: 12.345,
      neg: -0.125,
    });
    expect(
      typeof materialized === "object" &&
        materialized !== null &&
        "negZero" in materialized &&
        Object.is(materialized.negZero, -0),
    ).toBe(true);

    const unsafeRecord = parseInput('{"big":1234567890123456789}', { forcedFormat: "json" })
      .records[0];
    if (unsafeRecord?.status !== "full") throw new Error("expected full record");
    expect(() => materializeNode(unsafeRecord.node)).toThrow(RangeError);
    expect(materializeNode(unsafeRecord.node, { numbers: "approximate" })).toEqual({
      big: 1234567890123456800,
    });
  });

  it("expands canonical JSON in place and bails on non-canonical numbers or syntax errors", () => {
    const canonical = tryParseCanonicalExpandedJson(
      '{"id":42,"arr":["{\\"x\\":1}"],"nested":"{\\"ok\\":true,\\"__proto__\\":\\"kept\\"}"}',
      100,
    );
    expect(canonical?.value).toMatchObject({ id: 42, arr: [{ x: 1 }], nested: { ok: true } });
    const value = canonical?.value;
    expect(
      typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        typeof value.nested === "object" &&
        value.nested !== null &&
        Object.hasOwn(value.nested, "__proto__"),
    ).toBe(true);
    expect(tryParseCanonicalExpandedJson('{"n":1.0}', 100)).toBeNull();
    expect(tryParseCanonicalExpandedJson('{"n":-0}', 100)).toBeNull();
    expect(tryParseCanonicalExpandedJson('{"n":1e5}', 100)).toBeNull();
    expect(
      tryParseCanonicalExpandedJson('{"nested":"{\\"big\\":9007199254740993}"}', 100),
    ).toBeNull();
    expect(tryParseCanonicalExpandedJson('["{\\"big\\":9007199254740993}"]', 100)).toBeNull();
    expect(tryParseCanonicalExpandedJson('{"a":{"b":"{\\"c\\":1}"}}', 1)?.value).toEqual({
      a: { b: '{"c":1}' },
    });
    expect(tryParseCanonicalExpandedJson("{bad}", 100)).toBeNull();
    expect(() => materializeNode({ kind: "number", value: 1, rawValue: "1." })).toThrow(TypeError);
    expect(() => materializeNode({ kind: "number", value: 1, rawValue: "" })).toThrow(TypeError);
    expect(() => materializeNode({ kind: "number", value: 1, rawValue: "-" })).toThrow(TypeError);
    expect(() => materializeNode({ kind: "number", value: 1, rawValue: "1e" })).toThrow(TypeError);
    expect(
      stringifyJsonNodeWithLimits(
        parseInput('{"a":[1,2,3],"b":{"c":true,"d":null,"e":"hi"}}', {
          forcedFormat: "json",
          maxDepth: 0,
        }).records[0]!.node!,
        { maxBytes: 12 },
        { indent: 2 },
      ).complete,
    ).toBe(false);
    expect(
      stringifyJsonNodeWithLimits(
        parseInput("[[1,2],[3,4]]", { forcedFormat: "json", maxDepth: 0 }).records[0]!.node!,
        { maxNodes: 3 },
      ).nodeLimitExceeded,
    ).toBe(true);
    expect(
      stringifyJsonNodeWithLimits(
        parseInput('{"a":{"b":"hello"}}', { forcedFormat: "json", maxDepth: 0 }).records[0]!.node!,
        { maxBytes: 100 },
      ).text,
    ).toBe('{"a":{"b":"hello"}}');

    expect(tryExpandCanonicalStringLayer("plain text")).toEqual({ expanded: false });
    expect(tryExpandCanonicalStringLayer('{"ok":true}')).toEqual({
      expanded: true,
      native: true,
      value: { ok: true },
    });
    expect(tryExpandCanonicalStringLayer('{"big":9007199254740993}')).toEqual({
      expanded: true,
      native: false,
    });
  });

  it("handles deep nesting fallback, long escaped strings, combined limits, and special number nodes", () => {
    let deep: JsonNode = { kind: "number", value: 1, rawValue: "1" };
    for (let index = 0; index < 520; index += 1) {
      deep = { kind: "array", children: [deep] };
    }
    const deepText = stringifyJsonNode(deep);
    expect(deepText.startsWith("[".repeat(520))).toBe(true);
    expect(deepText.endsWith("]".repeat(520))).toBe(true);

    expect(
      stringifyJsonNode({
        kind: "object",
        children: {
          negZero: { kind: "number", value: -0 },
          inf: { kind: "number", value: Number.POSITIVE_INFINITY },
          emptyArr: { kind: "array", children: [] },
          emptyObj: { kind: "object", children: {} },
        },
      }),
    ).toBe('{"negZero":0,"inf":null,"emptyArr":[],"emptyObj":{}}');

    const longStr = `${"a".repeat(16_383)}😀${'"'.repeat(20)}${"中".repeat(100)}`;
    const chunkedLimited = stringifyJsonNodeWithLimits(
      { kind: "string", value: longStr },
      { maxBytes: 16_400 },
    );
    expect(chunkedLimited.byteLimitExceeded).toBe(true);
    expect(chunkedLimited.complete).toBe(false);

    const combined = stringifyJsonNodeWithLimits(
      { kind: "object", children: { a: { kind: "string", value: "你好世界😀" } } },
      { maxCharacters: 10, maxBytes: 100 },
    );
    expect(combined.characterLimitExceeded).toBe(true);
    expect(combined.byteLimitExceeded).toBe(false);

    const byteTighter = stringifyJsonNodeWithLimits(
      { kind: "object", children: { a: { kind: "string", value: "你好世界😀" } } },
      { maxCharacters: 100, maxBytes: 12 },
    );
    expect(byteTighter.byteLimitExceeded).toBe(true);

    const prettyEmpty = stringifyJsonNodeWithLimits(
      {
        kind: "object",
        children: {
          arr: { kind: "array", children: [] },
          nested: { kind: "array", children: [{ kind: "boolean", value: false }] },
        },
      },
      { maxBytes: 18 },
      { indent: 2 },
    );
    expect(prettyEmpty.byteLimitExceeded).toBe(true);

    const truncRecord = parseInput('{"a":[null,true,false,1.0,"x",[],{}],"b":{}}', {
      forcedFormat: "json",
      maxDepth: 0,
    }).records[0]!;
    expect(
      stringifyJsonNodeWithLimits(truncRecord.node!, { maxBytes: 200 }, { indent: 2 }).complete,
    ).toBe(true);
    expect(stringifyJsonNodeWithLimits(truncRecord.node!, { maxBytes: 16 }).byteLimitExceeded).toBe(
      true,
    );
    expect(stringifyJsonNodeWithLimits(truncRecord.node!, { maxNodes: 2 }).nodeLimitExceeded).toBe(
      true,
    );
    expect(
      stringifyJsonNodeWithLimits(
        {
          kind: "object",
          children: {
            a: { kind: "number", value: 1 },
            b: { kind: "number", value: Number.NaN },
          },
        },
        { maxNodes: 1 },
      ).nodeLimitExceeded,
    ).toBe(true);
  });
});
