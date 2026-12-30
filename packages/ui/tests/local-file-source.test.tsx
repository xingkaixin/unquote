import { parseInput, parsePreviewJsonlRecordLine } from "@unquote/core";
import { describe, expect, it, vi } from "vitest";
import { createLocalFileAccess, readFileHead } from "../src/lib/local-file-source";
import { isMatchLineIndex, matchLineCount } from "../src/lib/match-line-index";
import { searchRecords } from "../src/lib/record-search";
import type { RecordParserRequest } from "../src/worker/record-parser-worker";
import { MockWorkerEvents } from "./helpers/mock-worker-events";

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

const makeMeasuredFile = (contents: string, chunkSize = Number.POSITIVE_INFINITY) => {
  const sliceStarts: number[] = [];
  const makeFile = (bytes: Uint8Array, absoluteStart: number): File => {
    const fileBytes = Uint8Array.from(bytes);
    const file = new File([fileBytes.buffer], "payload.jsonl", { type: "application/jsonl" });
    Object.defineProperty(file, "stream", {
      configurable: true,
      value: () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
              controller.enqueue(bytes.slice(offset, offset + chunkSize));
            }
            controller.close();
          },
        }),
    });
    Object.defineProperty(file, "slice", {
      configurable: true,
      value: (start = 0, end = bytes.byteLength) => {
        sliceStarts.push(absoluteStart + start);
        return makeFile(bytes.slice(start, end), absoluteStart + start);
      },
    });
    return file;
  };

  return { file: makeFile(new TextEncoder().encode(contents), 0), sliceStarts };
};

const oversizedMatchCount = 130_000;

describe("local-file-source", () => {
  it("reads full records for the requested line numbers", async () => {
    const file = makeStreamedFile('{"a":1}\n{"b":2}\n{"c":3}\n');

    const records = await createLocalFileAccess(file).readRecords(new Set([1, 3]));

    expect(records.size).toBe(2);
    expect(records.get(1)?.lineNumber).toBe(1);
    expect(records.get(3)?.lineNumber).toBe(3);
    expect(records.has(2)).toBe(false);
  });

  it("resolves preview records and raw copy text through the source interface", async () => {
    const access = createLocalFileAccess(
      makeStreamedFile(' { "value": 1 } \ninvalid json\n', "records.jsonl"),
    );
    const preview = parsePreviewJsonlRecordLine('{"value":1}', 1);
    const failedPreview = parsePreviewJsonlRecordLine("invalid json", 2);

    const resolved = await access.resolveRecords([preview, failedPreview]);

    expect(resolved.map((record) => record.status)).toEqual(["full", "failed"]);
    await expect(access.readRecordText(preview)).resolves.toBe('{"value":1}');
    await expect(access.readRecordText(failedPreview)).resolves.toBe("invalid json");
    await expect(access.readRecordTextByLine(1)).resolves.toBe(' { "value": 1 } ');
    await expect(access.readRecordTextByLine(2)).resolves.toBe("invalid json");
  });

  it("returns an empty map when no lines are requested", async () => {
    const file = makeStreamedFile('{"a":1}\n');
    await expect(createLocalFileAccess(file).readRecords(new Set())).resolves.toEqual(new Map());
  });

  it("rejects missing copy records instead of returning a preview or summary", async () => {
    const access = createLocalFileAccess(makeStreamedFile('{"a":1}'));
    const missing = parsePreviewJsonlRecordLine('{"b":2}', 2);
    await expect(access.resolveRecords([missing])).rejects.toThrow("Record line 2 was not found");
    await expect(access.readRecordText(missing)).rejects.toThrow("Record line 2 was not found");
  });

  it("accepts export-sized line-number sets", async () => {
    const file = makeStreamedFile('{"a":1}');
    const lineNumbers = new Set(Array.from({ length: 100_000 }, (_, index) => index + 1));

    const records = await createLocalFileAccess(file).readRecords(lineNumbers);

    expect(records.get(1)?.lineNumber).toBe(1);
  });

  it("reuses indexed byte offsets across sequential Full Record reads", async () => {
    const contents = Array.from({ length: 1_000 }, (_, index) => `{"i":${index}}`).join("\n");
    const { file, sliceStarts } = makeMeasuredFile(contents);

    const access = createLocalFileAccess(file);
    await access.readRecords(new Set([250]));
    await access.readRecords(new Set([500]));

    expect(sliceStarts[0]).toBe(0);
    expect(sliceStarts[1]).toBeGreaterThan(0);
  });

  it("keeps line indexes isolated per source file", async () => {
    const first = makeMeasuredFile('{"source":1}\n{"source":1}');
    const second = makeMeasuredFile('{"source":2}\n{"source":2}');

    await createLocalFileAccess(first.file).readRecords(new Set([2]));
    await createLocalFileAccess(second.file).readRecords(new Set([2]));

    expect(first.sliceStarts[0]).toBe(0);
    expect(second.sliceStarts[0]).toBe(0);
  });

  it("preserves UTF-8 and CRLF lines across stream chunks", async () => {
    const { file } = makeMeasuredFile(
      ['{"message":"一"}', '{"message":"二"}', '{"message":"三"}', '{"message":"四"}'].join("\r\n"),
      5,
    );

    const access = createLocalFileAccess(file);
    await access.readRecords(new Set([2]));
    const records = await access.readRecords(new Set([4]));

    expect(records.get(4)?.node?.children).toMatchObject({
      message: expect.objectContaining({ value: "四" }),
    });
  });

  it("reads backwards from a retained checkpoint", async () => {
    const contents = Array.from({ length: 800 }, (_, index) => `{"i":${index}}`).join("\n");
    const { file, sliceStarts } = makeMeasuredFile(contents);

    const access = createLocalFileAccess(file);
    await access.readRecords(new Set([700]));
    const records = await access.readRecords(new Set([300]));

    expect(sliceStarts[1]).toBeGreaterThan(0);
    expect(records.get(300)?.lineNumber).toBe(300);
  });

  it("reads an early line after indexing a distant region", async () => {
    const contents = Array.from({ length: 10_000 }, (_, index) => `{"i":${index}}`).join("\n");
    const { file } = makeMeasuredFile(contents);

    const access = createLocalFileAccess(file);
    await access.readRecords(new Set([10_000]));
    const records = await access.readRecords(new Set([100]));

    expect(records.get(100)?.lineNumber).toBe(100);
  });

  it("stops indexed reads when aborted", async () => {
    const { file } = makeMeasuredFile('{"a":1}\n{"b":2}', 2);
    const controller = new AbortController();
    controller.abort();

    await expect(
      createLocalFileAccess(file).readRecords(new Set([2]), controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("searches raw lines and reports matches across them", async () => {
    const file = makeStreamedFile('{"message":"needle"}\n{"message":"hay"}\n');
    const controller = new AbortController();

    const result = await createLocalFileAccess(file).search(
      "needle",
      { syntax: "text", caseSensitive: false },
      controller.signal,
    );

    expect(result).not.toBeNull();
    expect(result?.total).toBe(1);
    expect(result?.window.matches[0]?.recordId).toBe("record-1");
  });

  it("searches the exact source lexeme of an unsafe number", async () => {
    const file = makeStreamedFile('{"value":9007199254740993}\n');
    const controller = new AbortController();

    const result = await createLocalFileAccess(file).search(
      "9007199254740993",
      { syntax: "text", caseSensitive: true },
      controller.signal,
    );

    expect(result?.window.matches).toEqual([
      expect.objectContaining({ recordId: "record-1", pathText: "$.value" }),
    ]);
  });

  it("skips parsing lines that cannot contain a safe literal match", async () => {
    const skippedLine = '{"message":"hay"}';
    const matchedLine = '{"message":"needle"}';
    const escapedLine = String.raw`{"message":"\u006eeedle"}`;
    const parse = vi.spyOn(JSON, "parse");
    const controller = new AbortController();

    const result = await createLocalFileAccess(
      makeStreamedFile([skippedLine, matchedLine, escapedLine].join("\n")),
    ).search("needle", { syntax: "text", caseSensitive: false }, controller.signal);

    expect(result?.window.matches.map((match) => match.recordId)).toEqual(["record-2", "record-3"]);
    expect(parse.mock.calls.filter(([input]) => input === skippedLine)).toHaveLength(0);
    expect(parse.mock.calls.filter(([input]) => input === matchedLine)).toHaveLength(1);
    expect(parse.mock.calls.filter(([input]) => input === escapedLine)).toHaveLength(1);
    parse.mockRestore();
  });

  it("matches parsed-record search paths, ranges, and stringified chains", async () => {
    const contents = [
      JSON.stringify({
        "a.b": "needle",
        payload: JSON.stringify({ nested: [{ needle: "needle" }], nullable: null }),
      }),
      JSON.stringify({ message: "hay", "needle.key": true }),
    ].join("\n");
    const options = { syntax: "jq", caseSensitive: true } as const;
    const controller = new AbortController();
    const expected = searchRecords(
      parseInput(contents, { forcedFormat: "jsonl" }).records,
      "needle",
      options,
    );

    const result = await createLocalFileAccess(makeStreamedFile(contents)).search(
      "needle",
      options,
      controller.signal,
    );

    expect(result).toEqual(expected);
    expect(result?.window.matches).toContainEqual({
      recordId: "record-1",
      pathText: "$.payload.nested[0].needle",
      keyRanges: [{ start: 0, end: 6 }],
      valueRanges: [{ start: 1, end: 7 }],
      pathRanges: [{ start: 20, end: 26 }],
      stringifiedPathChain: ["$.payload"],
    });
  });

  it("aggregates a file line with more matches than the function argument limit", async () => {
    const contents = JSON.stringify(Array.from({ length: oversizedMatchCount }, () => "needle"));
    const file = makeStreamedFile(contents);
    const controller = new AbortController();

    const result = await createLocalFileAccess(file).search(
      "needle",
      { syntax: "text", caseSensitive: true },
      controller.signal,
    );

    expect(result?.total).toBe(oversizedMatchCount);
    expect(result ? matchLineCount(result.matchLineNumbers) : 0).toBe(oversizedMatchCount);
    expect(
      result && isMatchLineIndex(result.matchLineNumbers)
        ? result.matchLineNumbers.lineNumbers.length
        : 0,
    ).toBe(1);
    expect(result?.window.matches).toHaveLength(128);
  });

  it("materializes a distant bounded window without retaining prior rich matches", async () => {
    const contents = JSON.stringify(Array.from({ length: 300 }, () => "needle"));
    const file = makeStreamedFile(contents);
    const controller = new AbortController();

    const result = await createLocalFileAccess(file).search(
      "needle",
      { syntax: "text", caseSensitive: true },
      controller.signal,
      Float64Array.from([250, 251]),
    );

    expect(result?.total).toBe(300);
    expect(result?.window.matchIndexes).toEqual(Float64Array.from([250, 251]));
    expect(result?.window.matches.map((match) => match.pathText)).toEqual(["$[250]", "$[251]"]);
  });

  it("reuses the initial file scan when materializing another search window", async () => {
    const contents = Array.from({ length: 300 }, (_, index) =>
      JSON.stringify({ index, value: "needle" }),
    ).join("\n");
    const { file, sliceStarts } = makeMeasuredFile(contents, 64);
    const access = createLocalFileAccess(file);
    const options = { syntax: "text", caseSensitive: true } as const;

    await access.search("needle", options, new AbortController().signal);
    const result = await access.search(
      "needle",
      options,
      new AbortController().signal,
      Float64Array.from([250]),
    );

    expect(result?.window.matchIndexes).toEqual(Float64Array.from([250]));
    expect(result?.window.matches[0]?.recordId).toBe("record-251");
    expect(sliceStarts.at(-1)).toBeGreaterThan(0);
  });

  it("maps cached global indexes back to matches within one Record", async () => {
    const contents = JSON.stringify(Array.from({ length: 300 }, () => "needle"));
    const access = createLocalFileAccess(makeStreamedFile(contents));
    const options = { syntax: "text", caseSensitive: true } as const;

    await access.search("needle", options, new AbortController().signal);
    const result = await access.search(
      "needle",
      options,
      new AbortController().signal,
      Float64Array.from([250, 251]),
    );

    expect(result?.total).toBe(300);
    expect(result?.window.matchIndexes).toEqual(Float64Array.from([250, 251]));
    expect(result?.window.matches.map((match) => match.pathText)).toEqual(["$[250]", "$[251]"]);
  });

  it("returns null when aborted mid-scan", async () => {
    const file = makeStreamedFile('{"message":"needle"}\n{"message":"hay"}\n');
    const controller = new AbortController();
    controller.abort();

    const matches = await createLocalFileAccess(file).search(
      "needle",
      { syntax: "text", caseSensitive: false },
      controller.signal,
    );

    expect(matches).toBeNull();
  });

  it("returns null after aborting a FileReader-backed line scan", async () => {
    const file = new File(['{"message":"needle"}\n'], "payload.jsonl");
    Object.defineProperty(file, "stream", { configurable: true, value: undefined });
    Object.defineProperty(file, "text", { configurable: true, value: undefined });
    const abort = vi.spyOn(FileReader.prototype, "abort");
    const controller = new AbortController();

    try {
      const search = createLocalFileAccess(file).search(
        "needle",
        { syntax: "text", caseSensitive: true },
        controller.signal,
      );
      controller.abort();

      await expect(search).resolves.toBeNull();
      expect(abort).toHaveBeenCalledOnce();
    } finally {
      abort.mockRestore();
    }
  });

  it("aborts a FileReader-backed file-head probe", async () => {
    const file = new File(["probe"], "payload.txt");
    const head = new Blob(["probe"]);
    Object.defineProperty(head, "stream", { configurable: true, value: undefined });
    vi.spyOn(file, "slice").mockReturnValue(head);
    const abort = vi.spyOn(FileReader.prototype, "abort");
    const controller = new AbortController();

    try {
      const read = readFileHead(file, 5, controller.signal);
      controller.abort();

      await expect(read).rejects.toMatchObject({ name: "AbortError" });
      expect(abort).toHaveBeenCalledOnce();
    } finally {
      abort.mockRestore();
    }
  });

  it("returns null for text() results completed after cancellation", async () => {
    let finishRead: ((value: string) => void) | undefined;
    const file = new File([], "payload.jsonl");
    Object.defineProperty(file, "stream", { configurable: true, value: undefined });
    Object.defineProperty(file, "text", {
      configurable: true,
      value: () =>
        new Promise<string>((resolve) => {
          finishRead = resolve;
        }),
    });
    const controller = new AbortController();
    const search = createLocalFileAccess(file).search(
      "needle",
      { syntax: "text", caseSensitive: true },
      controller.signal,
    );

    controller.abort();
    finishRead?.('{"message":"needle"}\n');

    await expect(search).resolves.toBeNull();
  });

  it("returns null for an empty query", async () => {
    const file = makeStreamedFile('{"message":"needle"}\n');
    const controller = new AbortController();

    const matches = await createLocalFileAccess(file).search(
      "",
      { syntax: "text", caseSensitive: false },
      controller.signal,
    );

    expect(matches).toBeNull();
  });

  it("reads file text via stream", async () => {
    const file = makeStreamedFile('{"streamed":true}\n');
    const progress: number[] = [];

    const text = await createLocalFileAccess(file).readText((value) => progress.push(value));

    expect(text).toBe('{"streamed":true}\n');
    expect(progress.at(-1)).toBe(1);
  });

  it("falls back to FileReader when neither stream nor text() are available", async () => {
    const file = new File(['{"pasted":true}'], "payload.json", {
      type: "application/json",
    });
    // Remove both stream() and text() so the FileReader fallback runs.
    Object.defineProperty(file, "stream", { configurable: true, value: undefined });
    Object.defineProperty(file, "text", { configurable: true, value: undefined });
    const progress: number[] = [];

    const text = await createLocalFileAccess(file).readText((value) => progress.push(value));

    expect(text).toBe('{"pasted":true}');
    // FileReader reports progress through onprogress and finishes with onProgress(1).
    expect(progress.at(-1)).toBe(1);
  });

  it("offloads exportRecords and scanTable to the worker when Worker is available", async () => {
    const contents = '{"id":1,"k":"a"}\ninvalid\n{"id":2,"k":"b"}';
    const file = makeStreamedFile(contents);
    const worker = new (class extends MockWorkerEvents {
      postMessage = vi.fn((payload: RecordParserRequest) => {
        if (payload.type === "export-file") {
          const chunk = new TextEncoder().encode('{"id":1,"k":"a"}\n{"id":2,"k":"b"}');
          queueMicrotask(() =>
            this.respond({
              type: "export-file-result",
              requestId: payload.requestId,
              chunks: [chunk],
              exportedCount: 2,
              bytesWritten: chunk.byteLength,
            }),
          );
        } else if (payload.type === "table-file") {
          queueMicrotask(() =>
            this.respond({
              type: "table-result",
              requestId: payload.requestId,
              projection: {
                rows: [
                  {
                    recordId: "record-1",
                    lineNumber: 1,
                    cells: [{ kind: "number", text: "1" }],
                  },
                  {
                    recordId: "record-3",
                    lineNumber: 3,
                    cells: [{ kind: "number", text: "2" }],
                  },
                ],
                profiles: [
                  {
                    total: 2,
                    present: 2,
                    counts: {
                      missing: 0,
                      empty: 0,
                      null: 0,
                      string: 0,
                      number: 2,
                      boolean: 0,
                      object: 0,
                      array: 0,
                    },
                  },
                ],
                scanned: 2,
                failed: 0,
                bytesUsed: 256,
              },
            }),
          );
        }
      });
      terminate = vi.fn(() => this.clearListeners());
    })();

    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          return worker;
        }
      },
    );
    const access = createLocalFileAccess(file);
    try {
      const exported = await access.exportRecords!(
        new Set([1, 3]),
        "jsonl",
        1024,
        new AbortController().signal,
        [1, 3],
      );
      expect(exported).toHaveLength(1);

      const records = contents
        .split("\n")
        .map((line, i) => parsePreviewJsonlRecordLine(line, i + 1));
      const table = await access.scanTable!(
        records,
        [{ path: "$.id", operator: "any", value: "" }],
        new AbortController().signal,
        () => {},
      );
      expect(table.rows).toHaveLength(2);
      expect(table.scanned).toBe(3);
      expect(table.failed).toBe(1);

      expect(
        await access.exportRecords!(new Set(), "array", 10, new AbortController().signal),
      ).toEqual(["[]"]);
      expect(
        await access.exportRecords!(new Set(), "json", 10, new AbortController().signal),
      ).toEqual(["null"]);
      expect(
        await access.exportRecords!(new Set(), "jsonl", 10, new AbortController().signal),
      ).toEqual([]);
      await expect(
        access.exportRecords!(new Set(), "array", 1, new AbortController().signal),
      ).rejects.toThrow();

      worker.postMessage.mockImplementation((payload: RecordParserRequest) => {
        queueMicrotask(() => worker.respond({ type: "error", requestId: payload.requestId }));
      });
      await expect(
        access.exportRecords!(new Set([1]), "jsonl", 1024, new AbortController().signal, [1]),
      ).rejects.toThrow("Full record export failed");
      await expect(
        access.scanTable!(
          records,
          [{ path: "$.id", operator: "any", value: "" }],
          new AbortController().signal,
          () => {},
        ),
      ).rejects.toThrow("Full record table scan failed");
    } finally {
      access.dispose();
      vi.unstubAllGlobals();
    }

    vi.stubGlobal(
      "Worker",
      class {
        constructor() {
          throw new Error("worker unavailable");
        }
      },
    );
    const fallbackAccess = createLocalFileAccess(file);
    try {
      const fallbackExport = await fallbackAccess.exportRecords!(
        new Set([1]),
        "jsonl",
        1024,
        new AbortController().signal,
        [1],
      );
      expect(fallbackExport).toHaveLength(1);
      const fallbackTable = await fallbackAccess.scanTable!(
        contents.split("\n").map((line, i) => parsePreviewJsonlRecordLine(line, i + 1)),
        [{ path: "$.id", operator: "any", value: "" }],
        new AbortController().signal,
        () => {},
      );
      expect(fallbackTable.rows).toHaveLength(2);
    } finally {
      fallbackAccess.dispose();
      vi.unstubAllGlobals();
    }
  });
});
