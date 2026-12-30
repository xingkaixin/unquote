import {
  getJsonlLineIndexSnapshot,
  hasJsonlLineUnicodeEscape,
  JsonlLineIndex,
  readJsonlFileLines,
  readJsonlLinesByNumber,
  seedJsonlLineCheckpoints,
  seedJsonlLineIndex,
  SourceReadLimitError,
  streamJsonlSelectedLines,
} from "../src/lib/local-file-reader";
import { createStreamFile } from "./helpers/stub-file";
import { describe, expect, it } from "vitest";

const createLineFile = (contents: string, streamed: boolean) => {
  const file = new File([contents], "payload.jsonl", { type: "application/jsonl" });
  if (streamed) {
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
  } else {
    Object.defineProperty(file, "stream", { configurable: true, value: undefined });
    Object.defineProperty(file, "text", { configurable: true, value: undefined });
  }
  return file;
};

const collectLines = async (file: File) => {
  const lines: Array<[number, string]> = [];
  await readJsonlFileLines(file, (line, lineNumber) => {
    lines.push([lineNumber, line]);
  });
  return lines;
};

describe("local JSONL line reading", () => {
  it.each([
    ["empty input", "", []],
    ["newline-terminated input", '{"a":1}\n', [[1, '{"a":1}']]],
    [
      "CRLF and blank lines",
      '\r\n{"a":1}\r\n\r\n',
      [
        [1, ""],
        [2, '{"a":1}'],
        [3, ""],
      ],
    ],
  ])("keeps stream and FileReader results equal for %s", async (_, contents, expected) => {
    await expect(collectLines(createLineFile(contents, true))).resolves.toEqual(expected);
    await expect(collectLines(createLineFile(contents, false))).resolves.toEqual(expected);
  });

  it.each([true, false])("waits for each async callback when streamed is %s", async (streamed) => {
    const events: string[] = [];
    await readJsonlFileLines(createLineFile("first\nsecond\nthird", streamed), async (line) => {
      events.push(`start:${line}`);
      await Promise.resolve();
      events.push(`end:${line}`);
      return line !== "second";
    });

    expect(events).toEqual(["start:first", "end:first", "start:second", "end:second"]);
  });
});

it("rejects oversized requested lines before collecting the full source", async () => {
  const { file } = createStreamFile('"中文"\n"second"', "bounded.jsonl");
  const bytes = new TextEncoder().encode('"中文"\n"second"');
  Object.defineProperty(file, "slice", {
    value: (start: number, end: number) => ({
      stream: () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes.slice(start, end));
            controller.close();
          },
        }),
    }),
  });
  await expect(readJsonlLinesByNumber(file, new Set([1]), undefined, 7)).rejects.toBeInstanceOf(
    SourceReadLimitError,
  );
  await expect(readJsonlLinesByNumber(file, new Set([1]), undefined, 8)).resolves.toEqual(
    new Map([[1, '"中文"']]),
  );
});

it("rejects with AbortError when aborted mid-read instead of returning partial lines", async () => {
  const controller = new AbortController();
  let readCount = 0;
  const encoder = new TextEncoder();
  const file = new File(['{"a":1}\n{"b":2}\n'], "abort.jsonl");
  Object.defineProperty(file, "slice", {
    value: () => ({
      stream: () =>
        new ReadableStream<Uint8Array>({
          pull(streamController) {
            readCount += 1;
            if (readCount === 1) {
              streamController.enqueue(encoder.encode('{"a":1}\n'));
              controller.abort();
            } else {
              streamController.enqueue(encoder.encode('{"b":2}\n'));
              streamController.close();
            }
          },
        }),
    }),
  });

  await expect(
    readJsonlLinesByNumber(file, new Set([1, 2]), controller.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("uses seeded checkpoints for the first random line read", async () => {
  const contents = '{"line":1}\n{"line":2}\n{"line":3}\n';
  const bytes = new TextEncoder().encode(contents);
  const sliceStarts: number[] = [];
  const file = new File([contents], "seeded.jsonl");
  Object.defineProperty(file, "slice", {
    value: (start = 0, end = bytes.byteLength) => {
      sliceStarts.push(start);
      return {
        stream: () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(bytes.slice(start, end));
              controller.close();
            },
          }),
      };
    },
  });

  seedJsonlLineCheckpoints(file, [{ lineNumber: 3, byteOffset: contents.indexOf('{"line":3}') }]);
  const lines = await readJsonlLinesByNumber(file, new Set([3]));

  expect(sliceStarts).toEqual([contents.indexOf('{"line":3}')]);
  expect(lines).toEqual(new Map([[3, '{"line":3}']]));
});

describe("exact line byte-offset indexing and gap-coalesced scattered reads", () => {
  const createSliceMeasuredFile = (contents: string, chunkSize = 1024) => {
    const bytes = new TextEncoder().encode(contents);
    const slices: Array<{ start: number; end: number }> = [];
    const file = new File([bytes], "indexed.jsonl", { type: "application/jsonl" });
    const streamRange = (start: number, end: number) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let offset = start; offset < end; offset += chunkSize) {
            controller.enqueue(bytes.slice(offset, Math.min(offset + chunkSize, end)));
          }
          controller.close();
        },
      });
    Object.defineProperty(file, "stream", {
      configurable: true,
      value: () => streamRange(0, bytes.byteLength),
    });
    Object.defineProperty(file, "slice", {
      configurable: true,
      value: (start = 0, end = bytes.byteLength) => {
        slices.push({ start, end });
        return { stream: () => streamRange(start, end) };
      },
    });
    return { file, bytes, slices };
  };

  it("issues separate tight slices for distant scattered lines while coalescing nearby lines", async () => {
    const filler = "x".repeat(70_000);
    const rawLines = [
      '{"line":1,"text":"一"}',
      '{"line":2,"text":"二"}',
      `{"line":3,"pad":"${filler}"}`,
      `{"line":4,"pad":"${filler}"}`,
      '{"line":5,"text":"五"}',
    ];
    const contents = `${rawLines.join("\r\n")}\r\n`;
    const { file, slices } = createSliceMeasuredFile(contents, 4096);

    // Full scan populates the exact line byte-offset index.
    const scanned: number[] = [];
    await readJsonlFileLines(file, (_line, lineNumber) => {
      scanned.push(lineNumber);
    });
    expect(scanned).toEqual([1, 2, 3, 4, 5]);
    expect(getJsonlLineIndexSnapshot(file)?.complete).toBe(true);

    // Lines 1 & 2 are adjacent (gap = 0 <= 64 KiB) so they coalesce;
    // line 5 is > 140 KiB away so it gets its own tight slice instead of reading lines 3-4.
    const result = await readJsonlLinesByNumber(file, new Set([1, 2, 5]));

    expect(result).toEqual(
      new Map([
        [1, rawLines[0]!],
        [2, rawLines[1]!],
        [5, rawLines[4]!],
      ]),
    );
    expect(slices).toHaveLength(2);
    const totalBytesSliced = slices.reduce((sum, slice) => sum + (slice.end - slice.start), 0);
    expect(totalBytesSliced).toBeLessThan(200);
  });

  it("reads oversized lines (> 64 KiB) accurately with seeded exact index and unseeded fallback", async () => {
    const hugeLine = `{"big":"${"中".repeat(30_000)}"}`;
    const contents = `{"first":1}\n${hugeLine}\n{"last":3}\n`;
    const seeded = createSliceMeasuredFile(contents, 8192);
    const index = new JsonlLineIndex(seeded.bytes.byteLength);
    let line = 1;
    for (let i = 0; i < seeded.bytes.byteLength; i += 1) {
      if (seeded.bytes[i] === 10) {
        line += 1;
        index.addCheckpoint(line, i + 1);
      }
    }
    index.markComplete(true);
    seedJsonlLineIndex(seeded.file, index.exportSnapshot());

    const fromSeeded = await readJsonlLinesByNumber(seeded.file, new Set([2, 3]));
    expect(fromSeeded).toEqual(
      new Map([
        [2, hugeLine],
        [3, '{"last":3}'],
      ]),
    );

    const unseeded = createSliceMeasuredFile(contents, 8192);
    const fromUnseeded = await readJsonlLinesByNumber(unseeded.file, new Set([2, 3]));
    expect(fromUnseeded).toEqual(fromSeeded);
  });

  it("tracks per-line \\u escapes accurately even when split across stream chunks", async () => {
    const contents = [
      '{"plain":"hello"}',
      String.raw`{"escaped":"quo\u0074e"}`,
      '{"after":"plain"}',
    ].join("\n");
    // Chunk size 1 splits right between `\` and `u`!
    const { file } = createSliceMeasuredFile(contents, 1);

    await readJsonlFileLines(file, () => undefined);

    expect(hasJsonlLineUnicodeEscape(file, 1)).toBe(false);
    expect(hasJsonlLineUnicodeEscape(file, 2)).toBe(true);
    expect(hasJsonlLineUnicodeEscape(file, 3)).toBe(false);
  });

  it("grows exact offsets beyond initial capacity, skips past-EOF lines, and handles >4GiB offsets", async () => {
    const rawLines = Array.from({ length: 300 }, (_, i) =>
      i % 50 === 0 ? String.raw`{"u":"\u0061","i":${i}}` : `{"i":${i}}`,
    );
    const { file } = createSliceMeasuredFile(`${rawLines.join("\n")}\n`, 256);

    await readJsonlFileLines(file, () => undefined);

    expect(hasJsonlLineUnicodeEscape(file, 1)).toBe(true);
    expect(hasJsonlLineUnicodeEscape(file, 2)).toBe(false);
    expect(hasJsonlLineUnicodeEscape(file, 151)).toBe(true);
    expect(hasJsonlLineUnicodeEscape(file, 251)).toBe(true);

    const lines = await readJsonlLinesByNumber(file, new Set([0, 1, 300, 301, 999]));
    expect(lines).toEqual(
      new Map([
        [1, rawLines[0]!],
        [300, rawLines[299]!],
      ]),
    );

    const hugeIndex = new JsonlLineIndex(5_000_000_000);
    hugeIndex.addCheckpoint(2, 4_500_000_000);
    hugeIndex.markComplete(false);
    expect(hugeIndex.exportSnapshot().offsets).toBeInstanceOf(Float64Array);
    expect(hugeIndex.scanRange(2, 2).start.byteOffset).toBe(4_500_000_000);
  });

  it("streams dense, sparse, chunk-split CRLF, and non-stream selected lines with maxLineBytes enforcement", async () => {
    const contents = ['{"i":1}', '{"i":2}', '{"i":3}', '{"i":4}', '{"i":5}', '{"i":6}'].join(
      "\r\n",
    );
    const bytes = new TextEncoder().encode(contents);
    const makeChunked = (chunkSize: number) => {
      const file = new File([contents], "chunked.jsonl");
      Object.defineProperty(file, "slice", {
        value: (start = 0, end = bytes.byteLength) => ({
          stream: () =>
            new ReadableStream<Uint8Array>({
              start(controller) {
                for (let offset = start; offset < end; offset += chunkSize) {
                  controller.enqueue(bytes.slice(offset, Math.min(end, offset + chunkSize)));
                }
                controller.close();
              },
            }),
        }),
      });
      return file;
    };

    const dense: Array<[number, string]> = [];
    await streamJsonlSelectedLines(
      makeChunked(5),
      Int32Array.from([1, 2, 3, 4, 5, 6]),
      (num, txt) => {
        dense.push([num, txt]);
      },
    );
    expect(dense).toEqual([
      [1, '{"i":1}'],
      [2, '{"i":2}'],
      [3, '{"i":3}'],
      [4, '{"i":4}'],
      [5, '{"i":5}'],
      [6, '{"i":6}'],
    ]);

    const sparse: Array<[number, string]> = [];
    await streamJsonlSelectedLines(makeChunked(5), Int32Array.from([6]), (num, txt) => {
      sparse.push([num, txt]);
    });
    expect(sparse).toEqual([[6, '{"i":6}']]);

    await expect(
      streamJsonlSelectedLines(makeChunked(5), Int32Array.from([1, 2]), () => {}, {
        maxLineBytes: 4,
      }),
    ).rejects.toBeInstanceOf(SourceReadLimitError);

    await expect(
      streamJsonlSelectedLines(makeChunked(5), Int32Array.from([6]), () => {}, {
        maxLineBytes: 4,
      }),
    ).rejects.toBeInstanceOf(SourceReadLimitError);

    const nonStreamFile = createLineFile('{"a":1}\n{"b":2}', false);
    const nonStreamed: Array<[number, string]> = [];
    await streamJsonlSelectedLines(nonStreamFile, Int32Array.from([2]), (num, txt) => {
      nonStreamed.push([num, txt]);
    });
    expect(nonStreamed).toEqual([[2, '{"b":2}']]);

    await expect(
      streamJsonlSelectedLines(nonStreamFile, Int32Array.from([1]), () => {}, { maxLineBytes: 3 }),
    ).rejects.toBeInstanceOf(SourceReadLimitError);

    const controller = new AbortController();
    controller.abort();
    await expect(
      streamJsonlSelectedLines(makeChunked(5), Int32Array.from([1]), () => {}, {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
