import { parseJsonlRecordLine } from "@unquote/core";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RecordParserRequest } from "../src/worker/record-parser-worker";
import { createStreamFile } from "./helpers/stub-file";

const loadWorker = async () => {
  const scope: {
    onmessage: ((event: MessageEvent<RecordParserRequest>) => void) | null;
    postMessage: ReturnType<typeof vi.fn>;
  } = {
    onmessage: null,
    postMessage: vi.fn(),
  };
  vi.stubGlobal("self", scope);
  await import("../src/worker/record-parser-worker");
  return scope;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("record parser worker", () => {
  it("parses selected lines with their canonical ids, nested JSON, and numeric lexemes", async () => {
    const scope = await loadWorker();
    const lines = new Map([
      [3, '{"value":9007199254740993,"nested":"{\\"ok\\":true}"}'],
      [7, "invalid json"],
    ]);
    scope.onmessage?.(new MessageEvent("message", { data: { requestId: 9, lines } }));
    expect(scope.postMessage).toHaveBeenCalledWith({
      type: "result",
      requestId: 9,
      records: new Map(
        [...lines].map(([number, line]) => [number, parseJsonlRecordLine(line, number)]),
      ),
    });
  });

  it("reports unexpected failures without posting source text or raw exceptions", async () => {
    const scope = await loadWorker();
    scope.postMessage.mockImplementationOnce(() => {
      throw new Error("private input");
    });
    scope.onmessage?.(new MessageEvent("message", { data: { requestId: 5, lines: new Map() } }));
    expect(scope.postMessage).toHaveBeenLastCalledWith({ type: "error", requestId: 5 });
  });

  it("handles export-file and table-file streaming requests including limits and missing lines", async () => {
    const scope = await loadWorker();
    const { file } = createStreamFile(
      '{"id":1,"nested":"{\\"ok\\":true}"}\n{"id":9007199254740993,"val":"hi"}\ninvalid',
      "worker.jsonl",
    );

    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "export-file",
          requestId: 31,
          file,
          lineNumbers: Int32Array.from([1, 2]),
          format: "array",
          byteLimit: 1024 * 1024,
          expectedLineNumbers: Int32Array.from([1, 2]),
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "export-file-result", requestId: 31, exportedCount: 2 }),
        expect.anything(),
      ),
    );
    const expResp = scope.postMessage.mock.calls.at(-1)?.[0];
    expect(new TextDecoder().decode(expResp.chunks[0])).toContain("9007199254740993");

    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "export-file",
          requestId: 32,
          file,
          lineNumbers: Int32Array.from([1, 2]),
          format: "jsonl",
          byteLimit: 8,
          expectedLineNumbers: Int32Array.from([1, 2]),
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith({ type: "export-limit", requestId: 32 }),
    );

    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "export-file",
          requestId: 33,
          file,
          lineNumbers: Int32Array.from([1, 9]),
          format: "jsonl",
          byteLimit: 1024,
          expectedLineNumbers: Int32Array.from([1, 9]),
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "export-type-error", requestId: 33 }),
      ),
    );

    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "table-file",
          requestId: 34,
          file,
          lineNumbers: Int32Array.from([1, 2, 3]),
          columns: [
            { path: "$.id", operator: "greater", value: "0" },
            { path: "$.nested.ok", operator: "any", value: "" },
          ],
          maxBytes: 1024 * 1024,
          maxRows: 100,
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "table-result", requestId: 34 }),
      ),
    );
    const tblResp = scope.postMessage.mock.calls.at(-1)?.[0];
    expect(tblResp.projection.scanned).toBe(3);
    expect(tblResp.projection.failed).toBe(1);
    expect(tblResp.projection.rows).toHaveLength(2);

    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "table-file",
          requestId: 35,
          file,
          lineNumbers: Int32Array.from([1, 2]),
          columns: [{ path: "$.id", operator: "any", value: "" }],
          maxBytes: 10,
          maxRows: 100,
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith({
        type: "table-limit",
        requestId: 35,
        reason: "table-result-limit",
      }),
    );

    const { file: emptyFile } = createStreamFile("", "empty.jsonl");
    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "export-file",
          requestId: 36,
          file: emptyFile,
          lineNumbers: Int32Array.from([]),
          format: "json",
          byteLimit: 1024,
          expectedLineNumbers: null,
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith(
        expect.objectContaining({ type: "export-file-result", requestId: 36, exportedCount: 0 }),
        expect.anything(),
      ),
    );
    expect(new TextDecoder().decode(scope.postMessage.mock.calls.at(-1)?.[0].chunks[0])).toBe(
      "null",
    );

    let tick = 0;
    const clock = vi.spyOn(performance, "now").mockImplementation(() => (tick += 600));
    const slicedBytes = new TextEncoder().encode(
      '{"id":1,"nested":"{\\"ok\\":true}"}\n{"id":2,"val":"hi"}\n',
    );
    const slicedFile = new File([slicedBytes], "sliced.jsonl");
    Object.defineProperty(slicedFile, "slice", {
      value: (start = 0, end = slicedBytes.byteLength) => ({
        stream: () =>
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(slicedBytes.slice(start, end));
              controller.close();
            },
          }),
      }),
    });
    try {
      scope.onmessage?.(
        new MessageEvent("message", {
          data: {
            type: "export-file",
            requestId: 37,
            file: slicedFile,
            lineNumbers: Int32Array.from([1, 2]),
            format: "jsonl",
            byteLimit: 1024,
            expectedLineNumbers: null,
          },
        }),
      );
      await vi.waitFor(() =>
        expect(scope.postMessage).toHaveBeenCalledWith({
          type: "export-progress",
          requestId: 37,
        }),
      );

      scope.onmessage?.(
        new MessageEvent("message", {
          data: {
            type: "table-file",
            requestId: 38,
            file: slicedFile,
            lineNumbers: Int32Array.from([1, 2]),
            columns: [{ path: "$.id", operator: "any", value: "" }],
            maxBytes: 1024 * 1024,
            maxRows: 10,
          },
        }),
      );
      await vi.waitFor(() =>
        expect(scope.postMessage).toHaveBeenCalledWith(
          expect.objectContaining({ type: "table-progress", requestId: 38 }),
        ),
      );
    } finally {
      clock.mockRestore();
    }

    const brokenFile = new File(["{}"], "broken.jsonl");
    Object.defineProperty(brokenFile, "slice", {
      value: () => {
        throw new Error("disk failure");
      },
    });
    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "export-file",
          requestId: 39,
          file: brokenFile,
          lineNumbers: Int32Array.from([1]),
          format: "jsonl",
          byteLimit: 1024,
          expectedLineNumbers: null,
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith({ type: "error", requestId: 39 }),
    );
    scope.onmessage?.(
      new MessageEvent("message", {
        data: {
          type: "table-file",
          requestId: 40,
          file: brokenFile,
          lineNumbers: Int32Array.from([1]),
          columns: [{ path: "$.id", operator: "any", value: "" }],
          maxBytes: 1024,
          maxRows: 10,
        },
      }),
    );
    await vi.waitFor(() =>
      expect(scope.postMessage).toHaveBeenCalledWith({ type: "error", requestId: 40 }),
    );
  });
});
