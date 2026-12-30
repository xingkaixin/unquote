import { utf8ByteLength } from "../src/lib/copy-limits";
import { SourceReadLimitError } from "../src/lib/local-file-reader";
import {
  formatResolvedRecordsForCopy,
  formatStreamedRecordsForCopy,
} from "../src/lib/record-export";
import { parseInput, parseJsonlRecordLine, parsePreviewJsonlRecordLine } from "@unquote/core";
import type { JsonNode, JsonlRecord } from "@unquote/core";
import { exportSelectedLinesFromFile } from "../src/lib/record-export-core";
import { createStreamFile } from "./helpers/stub-file";
import { describe, expect, it, vi } from "vitest";
import {
  addRecordsToBuilder,
  copyRecordLimit,
  createExportFilename,
  ExportSizeLimitError,
  createJsonPartsBuilder,
  createJsonlPartsBuilder,
  downloadBlob,
  isCopyRecordCountAboveThreshold,
  isCopyTextAboveThreshold,
} from "../src/lib/record-export";
import type { ExportPartsBuilder } from "../src/lib/record-export";

const recordsFrom = (text: string, format?: "json" | "jsonl") =>
  parseInput(text, format ? { forcedFormat: format } : {}).records;

const buildJsonlParts = (records: JsonlRecord[]) =>
  addRecordsToBuilder(createJsonlPartsBuilder(), records);

const buildJsonParts = (records: JsonlRecord[], format: "json" | "jsonl") =>
  addRecordsToBuilder(createJsonPartsBuilder(format), records);

describe("record-export", () => {
  it.each(['{"value":1}', "[]", '"hello"', "1", "true", "null"])(
    "rejects unresolved previews of %s in copy and export formats",
    async (source) => {
      const record = parsePreviewJsonlRecordLine(source, 1);
      await expect(
        formatResolvedRecordsForCopy(
          [record],
          "json",
          async (record) => record,
          new AbortController().signal,
        ),
      ).rejects.toThrow(TypeError);
      await expect(buildJsonParts([record], "jsonl")).rejects.toThrow(TypeError);
      await expect(buildJsonlParts([record])).rejects.toThrow(TypeError);
    },
  );

  it("blocks copy only above the record threshold", () => {
    expect(isCopyRecordCountAboveThreshold(copyRecordLimit)).toBe(false);
    expect(isCopyRecordCountAboveThreshold(copyRecordLimit + 1)).toBe(true);
  });

  it("preserves failed-record diagnostics in copy payloads", async () => {
    const records = recordsFrom('{"a":1}\n{bad}', "jsonl");
    const failed = records[1]!;
    const text = await formatResolvedRecordsForCopy(
      records,
      "array",
      async (record) => record,
      new AbortController().signal,
    );
    expect(JSON.parse(text!)).toEqual([
      { a: 1 },
      {
        lineNumber: 2,
        error: failed.error,
        line: failed.errorMeta!.line,
        column: failed.errorMeta!.column,
        rawLine: "{bad}",
        context: failed.errorMeta!.context,
        summary: failed.summary,
      },
    ]);
  });

  it("checks the final UTF-8 payload at an inclusive byte limit", async () => {
    const records = recordsFrom('{"emoji":"😀"}', "json");
    const text = JSON.stringify({ emoji: "😀" }, null, 2);
    const byteLength = new TextEncoder().encode(text).byteLength;

    await expect(
      formatResolvedRecordsForCopy(
        records,
        "json",
        async (record) => record,
        new AbortController().signal,
        byteLength,
      ),
    ).resolves.toBe(text);
    await expect(
      formatResolvedRecordsForCopy(
        records,
        "json",
        async (record) => record,
        new AbortController().signal,
        byteLength - 1,
      ),
    ).resolves.toBeNull();
    expect(isCopyTextAboveThreshold(text, byteLength)).toBe(false);
    expect(isCopyTextAboveThreshold(text, byteLength - 1)).toBe(true);
  });

  it("stops serializing a Record when the copy budget is exhausted", async () => {
    // oxlint-disable-next-line anti-slop/no-known-value-widening -- The fixture adds child getters after initialization to verify cooperative export traversal.
    const children: Record<string, JsonNode> = {
      payload: { kind: "string", value: "x".repeat(100) },
    };
    Object.defineProperty(children, "unreachable", {
      enumerable: true,
      get() {
        throw new Error("read beyond copy budget");
      },
    });
    const record: JsonlRecord = {
      id: "record-1",
      lineNumber: 1,
      summary: "large",
      status: "full",
      node: { kind: "object", children },
    };

    await expect(
      formatResolvedRecordsForCopy(
        [record],
        "jsonl",
        async (record) => record,
        new AbortController().signal,
        20,
      ),
    ).resolves.toBeNull();
  });

  it("preserves unsafe number lexemes in every export shape", async () => {
    const records = recordsFrom('{"large":9007199254740993}\n{"exponent":1e400}', "jsonl");

    const copied = await formatResolvedRecordsForCopy(
      records,
      "array",
      async (record) => record,
      new AbortController().signal,
    );
    expect(copied).toContain("9007199254740993");
    expect(copied).toContain("1e400");
    await expect(buildJsonlParts(records)).resolves.toEqual([
      '{"large":9007199254740993}',
      "\n",
      '{"exponent":1e400}',
    ]);
  });

  it.each([
    ["json", "null"],
    ["jsonl", ""],
    ["array", "[]"],
  ] as const)("copies an empty %s collection", async (format, expected) => {
    await expect(
      formatResolvedRecordsForCopy(
        [],
        format,
        async (record) => record,
        new AbortController().signal,
      ),
    ).resolves.toBe(expected);
  });

  it("formats empty JSON and JSONL collections", async () => {
    await expect(buildJsonParts([], "json")).resolves.toEqual(["null"]);
    await expect(buildJsonParts([], "jsonl")).resolves.toEqual(["[]"]);
  });

  it("builds JSONL parts with newline separators", async () => {
    const records = recordsFrom('{"a":1}\n{"a":2}', "jsonl");
    const parts = await buildJsonlParts(records);
    expect(parts.join("")).toBe('{"a":1}\n{"a":2}');
  });

  it("builds JSON array parts with formatted records", async () => {
    const records = recordsFrom('{"a":1}\n{"a":2}', "jsonl");
    const parts = await buildJsonParts(records, "jsonl");
    expect(parts.join("")).toBe(JSON.stringify([{ a: 1 }, { a: 2 }], null, 2));
  });

  it("chunks large JSONL and JSON-array exports", async () => {
    const [record] = recordsFrom('{"a":1}', "jsonl");
    const records = Array.from({ length: 201 }, () => record!);

    const jsonlParts = await buildJsonlParts(records);
    const jsonParts = await buildJsonParts(records, "jsonl");

    expect(jsonlParts.join("").split("\n")).toHaveLength(201);
    expect(JSON.parse(jsonParts.join(""))).toHaveLength(201);
  });

  it("stops a builder at its first yield after cancellation", async () => {
    vi.useFakeTimers();
    const [record] = recordsFrom('{"a":1}', "jsonl");
    const records = Array.from({ length: 401 }, () => record!);
    const builder: ExportPartsBuilder = {
      bodyFor: vi.fn(() => "{}"),
      addBody: vi.fn(),
      finish: vi.fn(() => []),
    };
    const controller = new AbortController();

    try {
      const parts = addRecordsToBuilder(builder, records, controller.signal);
      const rejected = expect(parts).rejects.toMatchObject({ name: "AbortError" });
      expect(builder.bodyFor).toHaveBeenCalledTimes(201);

      controller.abort();
      await vi.runAllTimersAsync();
      await rejected;

      expect(builder.bodyFor).toHaveBeenCalledTimes(201);
      expect(builder.finish).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("createExportFilename produces a timestamped name without colons or dots", () => {
    const name = createExportFilename("jsonl");
    expect(name).toMatch(/^unquote-visible-[\dTZ-]+\.jsonl$/);
  });

  it("defers download cleanup until a later task", () => {
    vi.useFakeTimers();
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:export"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: revokeObjectURL,
    });

    try {
      downloadBlob(["payload"], "payload.jsonl", "application/jsonl");

      expect(click).toHaveBeenCalledOnce();
      expect(revokeObjectURL).not.toHaveBeenCalled();
      expect(document.querySelector('a[download="payload.jsonl"]')).toBeInTheDocument();

      vi.runAllTimers();

      expect(revokeObjectURL).toHaveBeenCalledWith("blob:export");
      expect(document.querySelector('a[download="payload.jsonl"]')).not.toBeInTheDocument();
    } finally {
      document.querySelector('a[download="payload.jsonl"]')?.remove();
      vi.useRealTimers();
    }
  });
});

describe("bounded copy hydration", () => {
  it("stops copying when the output exceeds the budget", async () => {
    const records = recordsFrom('"first"\n"second"\n"third"', "jsonl");
    const resolved: string[] = [];
    const text = await formatResolvedRecordsForCopy(
      records,
      "jsonl",
      async (batch) => {
        resolved.push(...batch.map((record) => record.id));
        return batch;
      },
      new AbortController().signal,
      8,
    );
    expect(text).toBeNull();
    expect(resolved).toEqual(records.map((record) => record.id));
  });

  it("handles cancellation from a browser task between copy slices", async () => {
    vi.useFakeTimers();
    const clock = vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValue(20);
    const controller = new AbortController();
    const records = recordsFrom("1\n2\n3", "jsonl");
    try {
      setTimeout(() => controller.abort(), 0);
      const copying = formatResolvedRecordsForCopy(
        records,
        "jsonl",
        async (batch) => batch,
        controller.signal,
      );
      const rejected = expect(copying).rejects.toMatchObject({ name: "AbortError" });
      await vi.runAllTimersAsync();
      await rejected;
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("preserves exact output across multiple browser-task yields", async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (elapsed += 10));
    const records = recordsFrom('{"n":9007199254740993}\n{"s":"中文"}', "jsonl");
    try {
      const copying = formatResolvedRecordsForCopy(
        records,
        "jsonl",
        async (batch) => batch,
        new AbortController().signal,
      );
      await vi.runAllTimersAsync();
      await expect(copying).resolves.toBe('{"n":9007199254740993}\n{"s":"中文"}');
    } finally {
      clock.mockRestore();
      vi.useRealTimers();
    }
  });

  it("splits oversized reads and preserves every record in order", async () => {
    const records = recordsFrom("1\n2\n3", "jsonl");
    const result = await formatResolvedRecordsForCopy(
      records,
      "jsonl",
      async (batch) => {
        if (batch.length > 1) throw new SourceReadLimitError();
        return batch;
      },
      new AbortController().signal,
    );
    expect(result).toBe("1\n2\n3");
  });

  it("stops before requesting another batch after exceeding the output limit", async () => {
    const records = recordsFrom(Array.from({ length: 100 }, () => '"payload"').join("\n"), "jsonl");
    const resolve = vi.fn(async (batch: JsonlRecord[]) => batch);
    await expect(
      formatResolvedRecordsForCopy(records, "jsonl", resolve, new AbortController().signal, 10),
    ).resolves.toBeNull();
    expect(resolve).toHaveBeenCalledOnce();
  });

  it.each(["jsonl", "array", "json"] as const)("preserves %s formatting", async (format) => {
    const records = recordsFrom('{"n":9007199254740993}\n{"s":"中文"}', "jsonl");
    const expected = {
      jsonl: '{"n":9007199254740993}\n{"s":"中文"}',
      array: '[\n  {\n    "n": 9007199254740993\n  },\n  {\n    "s": "中文"\n  }\n]',
      json: '{\n  "n": 9007199254740993\n}',
    }[format];
    await expect(
      formatResolvedRecordsForCopy(
        records,
        format,
        async (record) => record,
        new AbortController().signal,
      ),
    ).resolves.toBe(expected);
  });
});

describe("export byte budget", () => {
  it.each(["json", "jsonl", "array"] as const)(
    "counts Unicode and formatting in %s exports",
    async (format) => {
      const records = recordsFrom('{"text":"中文"}\n{"n":9007199254740993}', "jsonl");
      const input = format === "json" ? records.slice(0, 1) : records;
      const create = (limit: number) =>
        format === "jsonl"
          ? createJsonlPartsBuilder(limit)
          : createJsonPartsBuilder(format === "json" ? "json" : "jsonl", limit);
      const text = (await addRecordsToBuilder(create(1000), input)).join("");
      const bytes = new TextEncoder().encode(text).length;
      await expect(addRecordsToBuilder(create(bytes), input)).resolves.toEqual(expect.any(Array));
      await expect(addRecordsToBuilder(create(bytes - 1), input)).rejects.toBeInstanceOf(
        ExportSizeLimitError,
      );
    },
  );

  it("rejects a single oversized value during bounded serialization", () => {
    const record = recordsFrom('"' + "x".repeat(1000) + '"', "json")[0]!;
    expect(() => createJsonlPartsBuilder(10).bodyFor(record)).toThrow(ExportSizeLimitError);
  });

  it("streams multi-record copy in a single pass with exact byte and record limits", async () => {
    const records = recordsFrom('{"n":9007199254740993}\n{"s":"中文"}', "jsonl");
    const stream = vi.fn(
      async (
        _lines: ReadonlySet<number>,
        onRecord: (record: JsonlRecord) => void | Promise<void>,
      ) => {
        for (const record of records) {
          await onRecord(record);
        }
      },
    );

    const jsonl = await formatStreamedRecordsForCopy(
      records,
      "jsonl",
      stream,
      new AbortController().signal,
    );
    expect(jsonl).toBe('{"n":9007199254740993}\n{"s":"中文"}');

    const arrayText = await formatStreamedRecordsForCopy(
      records,
      "array",
      stream,
      new AbortController().signal,
    );
    expect(arrayText).toBe('[\n  {\n    "n": 9007199254740993\n  },\n  {\n    "s": "中文"\n  }\n]');

    const blocked = await formatStreamedRecordsForCopy(
      records,
      "jsonl",
      stream,
      new AbortController().signal,
      10,
    );
    expect(blocked).toBeNull();

    const truncatedFailed = parsePreviewJsonlRecordLine("x".repeat(1024), 1);
    await expect(
      formatStreamedRecordsForCopy(
        [truncatedFailed],
        "jsonl",
        async (_lines, onRecord) => {
          await onRecord(truncatedFailed);
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(TypeError);

    expect(
      await formatStreamedRecordsForCopy([], "json", stream, new AbortController().signal),
    ).toBe("null");
    expect(
      await formatStreamedRecordsForCopy([], "array", stream, new AbortController().signal),
    ).toBe("[]");

    const encoder = new TextEncoder();
    for (const sample of ["ascii", "café", "中文", "😀🎉", "\ud800", "aé中😀"]) {
      expect(utf8ByteLength(sample)).toBe(encoder.encode(sample).byteLength);
    }

    expect(
      await formatStreamedRecordsForCopy(records, "json", stream, new AbortController().signal),
    ).toBe('{\n  "n": 9007199254740993\n}');

    expect(
      await formatStreamedRecordsForCopy(
        Array.from({ length: copyRecordLimit + 1 }, () => records[0]!),
        "jsonl",
        stream,
        new AbortController().signal,
      ),
    ).toBeNull();

    await expect(
      formatStreamedRecordsForCopy(
        records,
        "jsonl",
        async (_lines, onRecord) => {
          await onRecord(records[1]!);
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(TypeError);

    await expect(
      formatStreamedRecordsForCopy(
        records,
        "jsonl",
        async (_lines, onRecord) => {
          await onRecord(records[0]!);
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow(TypeError);

    const exactArrLen = new TextEncoder().encode(arrayText!).byteLength;
    expect(
      await formatStreamedRecordsForCopy(
        records,
        "array",
        stream,
        new AbortController().signal,
        exactArrLen - 1,
      ),
    ).toBeNull();
  });

  it("flushes chunked file exports, emits heartbeats, and enforces format byte limits", async () => {
    const payload = "x".repeat(70_000);
    const lines = Array.from({ length: 5 }, (_, i) => JSON.stringify({ i, payload }));
    const { file } = createStreamFile(lines.join("\n"), "big.jsonl");
    let now = 0;
    const nowSpy = vi.spyOn(performance, "now").mockImplementation(() => (now += 600));
    const heartbeats = vi.fn();
    try {
      const jsonl = await exportSelectedLinesFromFile(
        file,
        Int32Array.from([1, 2, 3, 4, 5]),
        parseJsonlRecordLine,
        "jsonl",
        10 * 1024 * 1024,
        Int32Array.from([1, 2, 3, 4, 5]),
        new AbortController().signal,
        heartbeats,
      );
      expect(jsonl.chunks.length).toBeGreaterThan(1);
      expect(jsonl.exportedCount).toBe(5);
      expect(heartbeats).toHaveBeenCalled();

      const singleJson = await exportSelectedLinesFromFile(
        file,
        Int32Array.from([1, 2]),
        parseJsonlRecordLine,
        "json",
        10 * 1024 * 1024,
        null,
      );
      expect(singleJson.exportedCount).toBe(2);
      expect(JSON.parse(new TextDecoder().decode(singleJson.chunks[0])).i).toBe(0);

      const { file: smallFile } = createStreamFile('{"a":1}\n{"b":2}', "small.jsonl");
      await expect(
        exportSelectedLinesFromFile(
          smallFile,
          Int32Array.from([1, 2]),
          parseJsonlRecordLine,
          "array",
          14,
          null,
        ),
      ).rejects.toBeInstanceOf(ExportSizeLimitError);

      await expect(
        exportSelectedLinesFromFile(
          smallFile,
          Int32Array.from([1]),
          parseJsonlRecordLine,
          "array",
          20,
          Int32Array.from([2]),
        ),
      ).rejects.toThrow(TypeError);

      const emptyArray = await exportSelectedLinesFromFile(
        smallFile,
        Int32Array.from([]),
        parseJsonlRecordLine,
        "array",
        10,
        null,
      );
      expect(new TextDecoder().decode(emptyArray.chunks[0])).toBe("[]");

      await expect(
        exportSelectedLinesFromFile(
          smallFile,
          Int32Array.from([]),
          parseJsonlRecordLine,
          "array",
          1,
          null,
        ),
      ).rejects.toBeInstanceOf(ExportSizeLimitError);
    } finally {
      nowSpy.mockRestore();
    }
  });
});
