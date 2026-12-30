import { parseInput } from "@unquote/core";
import { describe, expect, it } from "vitest";
import { createLocalFileAccess } from "../src/lib/local-file-source";
import { searchRecords } from "../src/lib/record-search";
import type { SearchOptions, SearchResultSet } from "../src/lib/record-search";

const makeStreamedFile = (contents: string, name = "payload.jsonl") => {
  const file = new File([contents], name, { type: "application/jsonl" });
  Object.defineProperty(file, "stream", {
    configurable: true,
    value: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(contents));
          controller.close();
        },
      }),
  });
  return file;
};

// Fixture covers: a stringified JSON field that gets recursively expanded, an
// object key with a dot that forces quoted-path serialization, array values
// and index paths, >=3 levels of nesting inside the stringified content,
// multi-byte (Chinese) text, and every scalar kind (string/number/boolean/null).
const line1 = {
  "a.b": "needle 一",
  payload: JSON.stringify({
    items: [
      {
        "x.y": "needle",
        deep: { deeper: { deepest: "needle-deep" } },
      },
    ],
    count: 3,
    active: true,
    missing: null,
  }),
  list: ["alpha", "needle-in-list", "gamma"],
  flag: false,
};

const line2 = {
  message: "hay 干草 Needle-marker",
  value: 42,
};

const escapedLine = String.raw`{"escaped":"quo\u0074e","solidus":"a\/b","lineBreak":"line\nbreak","tabbed":"pre\tval","cr":"pre\rval","ctrl":"a\u0001b","cjkEscaped":"\u4e2d\u6587","small":0.0000001,"left":true,"right":false}`;

const extraLine = JSON.stringify({
  path: "/Users/Kevin/api/v1/items",
  accent: "Café",
  cjk: "中文日志",
  status: 404,
  nestedSlash: JSON.stringify({ "a/b": "deep/path", traceId: "trace-99990" }),
  bigArray: Array.from({ length: 404 }, (_, index) => index),
});

const fixture = [JSON.stringify(line1), JSON.stringify(line2), escapedLine, extraLine].join("\n");

// SearchMatch order is not guaranteed to be identical between the two search
// paths, so compare after sorting by (recordId, pathText).
const normalize = (result: SearchResultSet | null) =>
  result === null
    ? null
    : [...result.window.matches].sort((a, b) =>
        a.recordId === b.recordId
          ? a.pathText.localeCompare(b.pathText)
          : a.recordId.localeCompare(b.recordId),
      );

const searchInMemory = (query: string, options: SearchOptions) =>
  searchRecords(parseInput(fixture, { forcedFormat: "jsonl" }).records, query, options);

const searchInFile = (query: string, options: SearchOptions) => {
  const controller = new AbortController();
  return createLocalFileAccess(makeStreamedFile(fixture)).search(query, options, controller.signal);
};

const expectParity = async (query: string, options: SearchOptions) => {
  const memoryResult = searchInMemory(query, options);
  const fileResult = await searchInFile(query, options);

  expect(fileResult?.total).toBe(memoryResult?.total);
  expect(fileResult?.matchLineNumbers).toEqual(memoryResult?.matchLineNumbers);
  expect(normalize(fileResult)).toEqual(normalize(memoryResult));
  return {
    memoryMatches: memoryResult?.window.matches ?? null,
    fileMatches: fileResult?.window.matches ?? null,
  };
};

describe("search parity between memory and file search paths", () => {
  it("matches a case-insensitive substring across nested and stringified fields", async () => {
    const { memoryMatches } = await expectParity("needle", {
      syntax: "text",
      caseSensitive: false,
    });

    expect(memoryMatches?.length).toBeGreaterThan(3);
  });

  it("matches case-sensitively when caseSensitive is true", async () => {
    const { memoryMatches } = await expectParity("Needle", {
      syntax: "text",
      caseSensitive: true,
    });

    expect(memoryMatches).toEqual([expect.objectContaining({ recordId: "record-2" })]);
  });

  it("matches case-insensitively for the same query when caseSensitive is false", async () => {
    const { memoryMatches } = await expectParity("Needle", {
      syntax: "text",
      caseSensitive: false,
    });

    expect(memoryMatches?.length).toBeGreaterThan(1);
  });

  it("matches a regex pattern spanning multiple records", async () => {
    const { memoryMatches } = await expectParity("needle[-\\w]*", {
      syntax: "regex",
      caseSensitive: false,
    });

    expect(memoryMatches?.length).toBeGreaterThan(3);
  });

  it("matches jq path text for a stringified-expanded prefix", async () => {
    const { memoryMatches } = await expectParity("$.payload", {
      syntax: "jq",
      caseSensitive: true,
    });

    expect(memoryMatches?.length).toBeGreaterThan(1);
  });

  it("matches a query inside deeply nested stringified content", async () => {
    const { memoryMatches } = await expectParity("deepest", {
      syntax: "text",
      caseSensitive: true,
    });

    expect(memoryMatches).toEqual([
      {
        recordId: "record-1",
        pathText: "$.payload.items[0].deep.deeper.deepest",
        keyRanges: [{ start: 0, end: 7 }],
        valueRanges: [],
        pathRanges: [],
        stringifiedPathChain: ["$.payload"],
      },
    ]);
  });

  it("does not treat record roots or array indexes as searchable keys", async () => {
    const options: SearchOptions = { syntax: "text", caseSensitive: true };

    const indexMatches = await expectParity("[0]", options);
    const rootMatches = await expectParity("$", options);

    expect(indexMatches.memoryMatches).toEqual([]);
    expect(rootMatches.memoryMatches).toEqual([]);
  });

  it("returns no matches on both paths for a non-matching query", async () => {
    const { memoryMatches, fileMatches } = await expectParity("zzz-not-present", {
      syntax: "text",
      caseSensitive: false,
    });

    expect(memoryMatches).toEqual([]);
    expect(fileMatches).toEqual([]);
  });

  it.each([
    ["quote", "a Unicode-escaped string"],
    ["a/b", "an escaped solidus"],
    ["/Users/", "a slash-delimited path"],
    ["/", "a bare slash"],
    [String.raw`\n`, "an escaped control character"],
    ["nbreak", "an escape letter adjacent to text"],
    ["tval", "a tab escape letter adjacent to text"],
    ["rval", "a carriage-return escape letter adjacent to text"],
    ["0001", "a hex escape sequence"],
    ["0.0000001", "a source number label"],
    ["10", "a synthesized container-count label"],
    ["404", "a digits-only query matching numbers and container counts"],
    ["中文", "non-ASCII literal and Unicode-escaped text"],
  ])("preserves parity for %s in %s", async (query) => {
    const { memoryMatches } = await expectParity(query, {
      syntax: "text",
      caseSensitive: true,
    });

    expect(memoryMatches?.length).toBeGreaterThan(0);
  });

  it.each([
    ["/users/", { syntax: "text", caseSensitive: false }, "case-insensitive slash query"],
    ["café", { syntax: "text", caseSensitive: false }, "case-insensitive accented non-ASCII"],
    ["Nbreak", { syntax: "text", caseSensitive: false }, "case-insensitive escape suffix"],
    ["Nbreak", { syntax: "text", caseSensitive: true }, "case-sensitive uppercase escape suffix"],
    ["trace-9999\\d", { syntax: "regex", caseSensitive: false }, "regex with literal anchor"],
    ["needle|StoreScan|Café", { syntax: "regex", caseSensitive: false }, "regex alternation"],
    ["^$|needle", { syntax: "regex", caseSensitive: false }, "regex alternation with empty branch"],
    ["tr?ace-9999\\d", { syntax: "regex", caseSensitive: false }, "regex with optional char"],
    ["(foo)?deepest", { syntax: "regex", caseSensitive: false }, "regex with optional group"],
    [
      "a{0,2}needle",
      { syntax: "regex", caseSensitive: false },
      "regex with zero-min brace quantifier",
    ],
    ["ne+dle", { syntax: "regex", caseSensitive: false }, "regex with plus quantifier"],
    ["a\\.b", { syntax: "regex", caseSensitive: true }, "regex with escaped punctuation"],
    [
      "(?=needle)needle-deep",
      { syntax: "regex", caseSensitive: true },
      "regex with positive lookahead",
    ],
    ["(?!nope)deepest", { syntax: "regex", caseSensitive: true }, "regex with negative lookahead"],
    ["404\\b", { syntax: "regex", caseSensitive: false }, "digits-only anchored regex"],
    ["$.payload.items[0].deep", { syntax: "jq", caseSensitive: false }, "case-insensitive jq path"],
    [
      "$.nestedSlash.traceId",
      { syntax: "jq", caseSensitive: true },
      "jq path inside stringified JSON",
    ],
    ['$["a.b"]', { syntax: "jq", caseSensitive: true }, "jq quoted key path"],
    [
      '$.nestedSlash["a/b"]',
      { syntax: "path", caseSensitive: true },
      "exact path with slash key inside stringified JSON",
    ],
    [
      "$.bigArray[403]",
      { syntax: "path", caseSensitive: true },
      "exact path with high array index",
    ],
    ["$", { syntax: "path", caseSensitive: true }, "exact root path"],
    ["$", { syntax: "jq", caseSensitive: true }, "jq root path"],
    ["0", { syntax: "text", caseSensitive: true }, "zero digit matching container counts"],
    ["05", { syntax: "text", caseSensitive: true }, "leading-zero digits"],
    ["0\\b", { syntax: "regex", caseSensitive: false }, "zero-digit regex"],
    ["(?<hit>needle)+", { syntax: "regex", caseSensitive: false }, "regex named capture group"],
    ["(?:deep)(?:est)", { syntax: "regex", caseSensitive: false }, "regex non-capturing groups"],
    ["[^x]+deepest", { syntax: "regex", caseSensitive: false }, "regex negated character class"],
    ["a\\/b", { syntax: "regex", caseSensitive: true }, "regex with escaped solidus"],
    ["\\d+?", { syntax: "regex", caseSensitive: false }, "lazy quantifier without literal anchor"],
    ["a{1,3}?b", { syntax: "regex", caseSensitive: false }, "lazy brace quantifier"],
  ] as const)("preserves parity for %s (%s)", async (query, options, _description) => {
    await expectParity(query, options);
  });

  it("preserves parity for exact path search across nested and stringified paths", async () => {
    const { memoryMatches } = await expectParity("$.payload.items[0].deep.deeper.deepest", {
      syntax: "path",
      caseSensitive: false,
    });

    expect(memoryMatches).toEqual([
      {
        recordId: "record-1",
        pathText: "$.payload.items[0].deep.deeper.deepest",
        keyRanges: [],
        valueRanges: [],
        pathRanges: [],
        stringifiedPathChain: ["$.payload"],
      },
    ]);
  });

  it("records separate memory and file search timings", async () => {
    performance.clearMeasures("unquote:search:memory");
    performance.clearMeasures("unquote:search:file");

    await expectParity("needle", {
      syntax: "text",
      caseSensitive: false,
    });

    expect(performance.getEntriesByName("unquote:search:memory")).toHaveLength(1);
    expect(performance.getEntriesByName("unquote:search:file")).toHaveLength(1);
  });
});

describe("search parity for the empty query", () => {
  it("returns null on both search paths", async () => {
    const options: SearchOptions = { syntax: "text", caseSensitive: false };

    expect(searchInMemory("", options)).toBeNull();
    await expect(searchInFile("", options)).resolves.toBeNull();
  });
});
