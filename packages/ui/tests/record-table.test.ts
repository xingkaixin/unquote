import { expect, it, vi } from "vitest";
import { parseInput, parseJsonlRecordLine, parsePreviewJsonlRecordLine } from "@unquote/core";
import { readJsonlLinesByNumber, SourceReadLimitError } from "../src/lib/local-file-reader";
import { compareTableNumbers, exportTableCsv, scanRecordTable } from "../src/lib/record-table";
import {
  createStreamingFileSourceRevision,
  createTextSourceRevision,
} from "../src/lib/published-source";
import { createLocalFileAccess, type LocalFileAccess } from "../src/lib/local-file-source";
import { createStreamFile } from "./helpers/stub-file";

const scan = (
  text: string,
  path: string,
  operator: "any" | "equals" | "greater" | "missing" = "any",
  value = "",
) =>
  scanRecordTable(
    createTextSourceRevision(1, text, "jsonl"),
    parseInput(text, { forcedFormat: "jsonl" }).records,
    [{ path, operator, value }],
    new AbortController().signal,
    () => {},
  );

it("filters nested stringified fields without rounding numbers", async () => {
  const text = '{"body":"{\\"id\\":9007199254740992}"}\n{"body":{"id":9007199254740993}}';
  const result = await scan(text, "$.body.id", "greater", "9007199254740992");
  expect(result.rows.map((row) => row.lineNumber)).toEqual([2]);
  expect(result.rows[0]?.cells[0]?.text).toBe("9007199254740993");
  expect(compareTableNumbers("1.00", "1e0")).toBe(0);
  expect(compareTableNumbers("-1e100000", "-9e99999")).toBe(-1);
  expect(compareTableNumbers("-0", "0.00")).toBe(0);
  expect(compareTableNumbers("0.00001", "0.0001")).toBe(-1);
});

it("distinguishes missing from null and ignores inherited properties", async () => {
  const result = await scan('{"v":null}\n{}\n{"v":""}\ninvalid', "$.v", "missing");
  expect(result.rows.map((row) => row.lineNumber)).toEqual([2]);
  expect(result.failed).toBe(1);
  expect(result.scanned).toBe(4);
  expect((await scan("{}", "$.constructor")).rows[0]?.cells[0]?.kind).toBe("missing");
  expect((await scan('{"v":1}', "$.v", "equals", "abc")).rows).toEqual([]);
});

it("exports complete escaped cells and protects spreadsheet formula strings", async () => {
  const result = await scan('{"v":"=1+1"}\n{"v":"a,\\"b\\"\\nc"}', "$.v");
  const text = (await exportTableCsv(result, new AbortController().signal)).join("");
  expect(text).toBe('"$.v"\r\n"\'=1+1"\r\n"a,""b""\nc"\r\n');
  await expect(scan(JSON.stringify({ v: "x".repeat(70_000) }), "$.v")).rejects.toThrow(RangeError);
});

it("hydrates preview records before filtering and rejects a cancelled scan", async () => {
  const records = parseInput('{"v":4}', { forcedFormat: "jsonl" }).records;
  const full = records[0]!;
  const resolveRecords = vi.fn(async () => [full]);
  const source = createStreamingFileSourceRevision(
    1,
    // SAFETY: This table fixture exercises record resolution only; other LocalFileAccess operations are outside this path.
    // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- Only record resolution is exercised through this partial LocalFileAccess fixture.
    { resolveRecords } as unknown as LocalFileAccess,
    "jsonl",
  );
  const preview = {
    id: full.id,
    lineNumber: full.lineNumber,
    summary: full.summary,
    status: "preview" as const,
    node: { kind: "object" as const, preview: true as const, childCount: 1 },
  };
  const result = await scanRecordTable(
    source,
    [preview],
    [{ path: "$.v", operator: "greater", value: "3" }],
    new AbortController().signal,
    () => {},
  );
  expect(result.rows[0]?.recordId).toBe(full.id);
  expect(result.rows[0]?.cells[0]?.text).toBe("4");
  expect(resolveRecords).toHaveBeenCalledOnce();
  const controller = new AbortController();
  controller.abort();
  await expect(
    scanRecordTable(
      source,
      [preview],
      [{ path: "$", operator: "any", value: "" }],
      controller.signal,
      () => {},
    ),
  ).rejects.toThrow();
});

const localTableSource = (lines: string[]) => {
  const file = new File([lines.join("\n")], "table.jsonl");
  const resolveRecords = vi.fn<LocalFileAccess["resolveRecords"]>(
    async (records, signal, maxBytes) => {
      const selected = await readJsonlLinesByNumber(
        file,
        new Set(records.map((record) => record.lineNumber)),
        signal,
        maxBytes,
      );
      return [...selected].map(([lineNumber, line]) => parseJsonlRecordLine(line, lineNumber));
    },
  );
  return {
    source: createStreamingFileSourceRevision(
      1,
      // SAFETY: This table fixture exercises record resolution only; other LocalFileAccess operations are outside this path.
      // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- Only record resolution is exercised through this partial LocalFileAccess fixture.
      { resolveRecords } as unknown as LocalFileAccess,
      "jsonl",
    ),
    records: lines.map((line, index) => parsePreviewJsonlRecordLine(line, index + 1)),
    resolveRecords,
  };
};

it("shrinks oversized hydration batches without losing rows or double-counting profiles", async () => {
  const lines = Array.from({ length: 64 }, (_, id) =>
    JSON.stringify({ id, padding: "x".repeat(70 * 1024) }),
  );
  lines.push("invalid");
  const { source, records } = localTableSource(lines);
  const progress: number[] = [];
  const result = await scanRecordTable(
    source,
    records,
    [{ path: "$.id", operator: "any", value: "" }],
    new AbortController().signal,
    (count) => progress.push(count),
  );
  expect(result).toEqual(await scan(lines.join("\n"), "$.id"));
  expect(result.rows).toHaveLength(64);
  expect(result.profiles[0]?.total).toBe(64);
  expect(result.failed).toBe(1);
  expect(progress).toEqual([32, 64, 65]);
});

it("reports a limit when a single local record cannot fit the read budget", async () => {
  const { source, records } = localTableSource([
    JSON.stringify({ id: 1, padding: "x".repeat(4 * 1024 * 1024) }),
  ]);
  await expect(
    scanRecordTable(
      source,
      records,
      [{ path: "$.id", operator: "any", value: "" }],
      new AbortController().signal,
      () => {},
    ),
  ).rejects.toThrow(RangeError);
});

it.each(["cancel", "read-error"])("does not retry hydration after %s", async (kind) => {
  const { source, records, resolveRecords } = localTableSource(['{"id":1}', '{"id":2}']);
  const controller = new AbortController();
  const failure = new Error("read failed");
  resolveRecords.mockImplementation(async () => {
    if (kind === "cancel") {
      controller.abort();
      throw new SourceReadLimitError();
    }
    throw failure;
  });
  const pending = scanRecordTable(
    source,
    records,
    [{ path: "$.id", operator: "any", value: "" }],
    controller.signal,
    () => {},
  );
  await expect(pending).rejects.toBe(kind === "cancel" ? controller.signal.reason : failure);
  expect(resolveRecords).toHaveBeenCalledOnce();
});

it("filters before formatting oversized cells while profiling all records", async () => {
  const text = [
    { level: "debug", payload: "x".repeat(70_000) },
    { level: "error", payload: "small" },
  ]
    .map((record) => JSON.stringify(record))
    .join("\n");
  const result = await scanRecordTable(
    createTextSourceRevision(1, text, "jsonl"),
    parseInput(text, { forcedFormat: "jsonl" }).records,
    [
      { path: "$.payload", operator: "any", value: "" },
      { path: "$.level", operator: "equals", value: "error" },
    ],
    new AbortController().signal,
    () => {},
  );
  expect(result.rows.map((row) => row.lineNumber)).toEqual([2]);
  expect(result.rows[0]?.cells[0]?.text).toBe("small");
  expect(result.profiles[0]?.counts.string).toBe(2);
});

it.each([
  ["equals", "small"],
  ["contains", "small"],
  ["empty", ""],
  ["missing", ""],
  ["kind", "number"],
] as const)("evaluates %s without formatting an oversized string", async (operator, value) => {
  const text = JSON.stringify({ payload: "x".repeat(70_000) });
  const result = await scanRecordTable(
    createTextSourceRevision(1, text, "jsonl"),
    parseInput(text).records,
    [{ path: "$.payload", operator, value }],
    new AbortController().signal,
    () => {},
  );
  expect(result.rows).toEqual([]);
  expect(result.profiles[0]?.counts.string).toBe(1);
});

it("compares containers without imposing the display byte limit", async () => {
  const result = await scan(
    JSON.stringify({ v: { payload: "x".repeat(70_000) } }),
    "$.v",
    "equals",
    "{}",
  );
  expect(result.rows).toEqual([]);
  expect(result.profiles[0]?.counts.object).toBe(1);
  expect((await scan('{"v":{"a":1}}', "$.v", "equals", '{"a":1}')).rows).toHaveLength(1);
});

it("streams real local-file table scans with mixed valid, invalid, lossless, and nested records", async () => {
  const lines = [
    '{"id":1,"level":"warn","payload":"{\\"score\\":10,\\"tag\\":\\"a\\"}"}',
    '{"id":9007199254740993,"level":"warn","payload":"{\\"score\\":20,\\"tag\\":\\"b\\"}"}',
    "not json",
    '{"id":3,"level":"info","payload":{"score":30,"tag":"c"}}',
    '{"id":4,"level":"warn","payload":{"score":5}}',
  ];
  const text = lines.join("\n");
  const { file } = createStreamFile(text, "table.jsonl");
  const access = createLocalFileAccess(file);
  const columns = [
    { path: "$.level", operator: "equals" as const, value: "warn" },
    { path: "$.id", operator: "greater" as const, value: "0" },
    { path: "$.payload.score", operator: "greater" as const, value: "8" },
  ];
  try {
    const streamed = await scanRecordTable(
      createStreamingFileSourceRevision(1, access, "jsonl"),
      lines.map((line, index) => parsePreviewJsonlRecordLine(line, index + 1)),
      columns,
      new AbortController().signal,
      () => {},
    );
    const inMemory = await scanRecordTable(
      createTextSourceRevision(1, text, "jsonl"),
      parseInput(text, { forcedFormat: "jsonl" }).records,
      columns,
      new AbortController().signal,
      () => {},
    );
    expect(streamed).toEqual(inMemory);
    expect(streamed.rows.map((row) => row.cells[1]?.text)).toEqual(["1", "9007199254740993"]);
    expect(streamed.failed).toBe(1);
    expect(streamed.scanned).toBe(5);
  } finally {
    access.dispose();
  }
});

it("rejects an oversized 4 MiB single local record during single-pass local-file scan", async () => {
  const oversizedLine = JSON.stringify({ id: 1, padding: "x".repeat(4 * 1024 * 1024 + 16) });
  const { file } = createStreamFile(oversizedLine, "oversized.jsonl");
  const access = createLocalFileAccess(file);
  try {
    await expect(
      scanRecordTable(
        createStreamingFileSourceRevision(1, access, "jsonl"),
        [parsePreviewJsonlRecordLine(oversizedLine, 1)],
        [{ path: "$.id", operator: "any", value: "" }],
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow(RangeError);
  } finally {
    access.dispose();
  }
});

it("covers all table operators and mixed native/container/stringified values identically", async () => {
  const lines = [
    '{"s":"hello","n":10,"b":true,"z":null,"arr":[1,2],"obj":{"a":1},"str":"{\\"x\\":5}"}',
    '{"s":"","n":2.5,"b":false,"z":null,"arr":[],"obj":{"a":2}}',
    '{"s":"world","n":10,"b":true}',
  ];
  const text = lines.join("\n");
  const { file } = createStreamFile(text, "ops.jsonl");
  const access = createLocalFileAccess(file);
  const previews = lines.map((l, i) => parsePreviewJsonlRecordLine(l, i + 1));
  const fulls = parseInput(text, { forcedFormat: "jsonl" }).records;
  const cases: Array<Parameters<typeof scanRecordTable>[2]> = [
    [{ path: "$.s", operator: "contains", value: "ell" }],
    [{ path: "$.s", operator: "empty", value: "" }],
    [{ path: "$.n", operator: "less", value: "5" }],
    [{ path: "$.n", operator: "equals", value: "10" }],
    [{ path: "$.b", operator: "equals", value: "true" }],
    [{ path: "$.z", operator: "equals", value: "null" }],
    [{ path: "$.z", operator: "missing", value: "" }],
    [{ path: "$.arr", operator: "kind", value: "array" }],
    [{ path: "$.arr[1]", operator: "equals", value: "2" }],
    [{ path: "$.obj", operator: "equals", value: '{"a":1}' }],
    [{ path: "$.str.x", operator: "equals", value: "5" }],
    [{ path: "$.str", operator: "kind", value: "object" }],
  ];
  try {
    for (const cols of cases) {
      const streamed = await scanRecordTable(
        createStreamingFileSourceRevision(1, access, "jsonl"),
        previews,
        cols,
        new AbortController().signal,
        () => {},
      );
      const mem = await scanRecordTable(
        createTextSourceRevision(1, text, "jsonl"),
        fulls,
        cols,
        new AbortController().signal,
        () => {},
      );
      expect(streamed).toEqual(mem);
    }

    const mixed = await scanRecordTable(
      createStreamingFileSourceRevision(1, access, "jsonl"),
      [fulls[0]!, previews[1]!, fulls[2]!],
      [{ path: "$.n", operator: "greater", value: "2.1" }],
      new AbortController().signal,
      () => {},
    );
    expect(mixed.rows.map((row) => row.lineNumber)).toEqual([1, 2, 3]);
    expect(mixed.scanned).toBe(3);

    const empty = await scanRecordTable(
      createStreamingFileSourceRevision(1, access, "jsonl"),
      [],
      [{ path: "$.n", operator: "any", value: "" }],
      new AbortController().signal,
      () => {},
    );
    expect(empty.rows).toEqual([]);

    const allFull = await scanRecordTable(
      createStreamingFileSourceRevision(1, access, "jsonl"),
      fulls,
      [{ path: "$.s", operator: "any", value: "" }],
      new AbortController().signal,
      () => {},
    );
    expect(allFull.rows).toHaveLength(3);

    const bigCsv = await exportTableCsv(
      {
        columns: [{ path: "$.v", operator: "any", value: "" }],
        rows: Array.from({ length: 1000 }, (_, i) => ({
          recordId: `record-${i + 1}`,
          lineNumber: i + 1,
          cells: [{ kind: "string", text: `${i === 0 ? "+1" : "a".repeat(80)}` }],
        })),
        profiles: [],
        scanned: 1000,
        failed: 0,
      },
      new AbortController().signal,
    );
    expect(bigCsv.length).toBeGreaterThan(1);
    expect(bigCsv.join("")).toContain('"\'+1"');

    const edgeLines = [
      '{"arr":["{\\"a\\":1}"],"__proto__":"{\\"p\\":2}","big":"{\\"id\\":9007199254740993}","obj":{"x":1},"n":5,"long":"' +
        "中".repeat(12_000) +
        '"}',
      '{"arr":[1],"obj":[2],"n":"text","long":"' + "x".repeat(70_000) + '"}',
    ];
    const edgeText = edgeLines.join("\n");
    const { file: edgeFile } = createStreamFile(edgeText, "edge.jsonl");
    const edgeAccess = createLocalFileAccess(edgeFile);
    const edgePreviews = edgeLines.map((l, i) => parsePreviewJsonlRecordLine(l, i + 1));
    const edgeFulls = parseInput(edgeText, { forcedFormat: "jsonl" }).records;
    let tick = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (tick += 100));
    const progress = vi.fn();
    try {
      for (const cols of [
        [{ path: "$.arr[0].a", operator: "equals" as const, value: "1" }],
        [{ path: "$.__proto__.p", operator: "equals" as const, value: "2" }],
        [{ path: "$.big.id", operator: "equals" as const, value: "9007199254740993" }],
        [{ path: "$.big", operator: "kind" as const, value: "object" }],
        [{ path: "$.obj[0]", operator: "any" as const, value: "" }],
        [{ path: "$.arr.foo", operator: "any" as const, value: "" }],
        [{ path: "$.n.foo", operator: "any" as const, value: "" }],
        [
          { path: "$.n", operator: "equals" as const, value: "5" },
          { path: "$.long", operator: "any" as const, value: "" },
        ],
      ]) {
        const s = await scanRecordTable(
          createStreamingFileSourceRevision(1, edgeAccess, "jsonl"),
          edgePreviews,
          cols,
          new AbortController().signal,
          progress,
        );
        const m = await scanRecordTable(
          createTextSourceRevision(1, edgeText, "jsonl"),
          edgeFulls,
          cols,
          new AbortController().signal,
          () => {},
        );
        expect(s).toEqual(m);
      }
      expect(progress).toHaveBeenCalled();

      await expect(
        scanRecordTable(
          createStreamingFileSourceRevision(1, edgeAccess, "jsonl"),
          edgePreviews,
          [{ path: "$.long", operator: "any", value: "" }],
          new AbortController().signal,
          () => {},
        ),
      ).rejects.toThrow(RangeError);
    } finally {
      clock.mockRestore();
      edgeAccess.dispose();
    }

    await expect(scan("{}", "$.v", "equals", "")).resolves.toBeDefined();
    await expect(
      scanRecordTable(
        createTextSourceRevision(1, "{}", "json"),
        parseInput("{}").records,
        [],
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow(RangeError);
    await expect(
      scanRecordTable(
        createTextSourceRevision(1, "{}", "json"),
        parseInput("{}").records,
        [{ path: "bad", operator: "any", value: "" }],
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow("invalid-path");
    await expect(
      scanRecordTable(
        createTextSourceRevision(1, "{}", "json"),
        parseInput("{}").records,
        [{ path: "$.a", operator: "kind", value: "bogus" }],
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow("invalid-kind");
    await expect(
      scanRecordTable(
        createTextSourceRevision(1, "{}", "json"),
        parseInput("{}").records,
        [{ path: "$.a", operator: "greater", value: "notnum" }],
        new AbortController().signal,
        () => {},
      ),
    ).rejects.toThrow("invalid-number");
    expect(compareTableNumbers("-5", "5")).toBe(-1);
    expect(compareTableNumbers("5", "5")).toBe(0);
    expect(compareTableNumbers("10", "2")).toBe(1);
    expect(compareTableNumbers("100", "20")).toBe(1);
  } finally {
    access.dispose();
  }
});
