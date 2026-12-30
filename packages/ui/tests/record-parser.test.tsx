import { parseJsonlRecordLine } from "@unquote/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRecordParser,
  recordParserIdleTimeoutMs,
  recordParserTimeoutMs,
  type RecordParser,
} from "../src/lib/record-parser";
import { ExportSizeLimitError } from "../src/lib/record-export-core";
import { mainThreadWorkBudgetBytes } from "../src/lib/main-thread-budget";
import type { RecordParserRequest } from "../src/worker/record-parser-worker";
import { MockWorkerEvents } from "./helpers/mock-worker-events";

class ControlledWorker extends MockWorkerEvents {
  static instances: ControlledWorker[] = [];
  postMessage = vi.fn<(request: RecordParserRequest) => void>();
  terminate = vi.fn(() => this.clearListeners());
  constructor() {
    super();
    ControlledWorker.instances.push(this);
  }
}

const lines = new Map([[3, '{"value":9007199254740993}']]);

const expected = new Map([[3, parseJsonlRecordLine(lines.get(3)!, 3)]]);

const latestWorker = () => ControlledWorker.instances.at(-1)!;

const complete = (requestId = 1, worker = latestWorker()) =>
  worker.respond({ type: "result", requestId, records: expected });

describe("requested record parsing", () => {
  let parser: RecordParser;

  beforeEach(() => {
    ControlledWorker.instances = [];
    vi.stubGlobal("Worker", ControlledWorker);
    parser = createRecordParser();
  });
  afterEach(() => {
    parser.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends one batch to a worker without parsing it on the calling thread", async () => {
    const parse = vi.spyOn(JSON, "parse");
    const pending = parser.parse(lines);
    expect(latestWorker().postMessage).toHaveBeenCalledWith({ requestId: 1, lines });
    expect(parse).not.toHaveBeenCalled();
    complete();
    await expect(pending).resolves.toEqual(expected);
    expect(latestWorker().terminate).not.toHaveBeenCalled();
  });

  it("reuses an idle worker for sequential batches", async () => {
    const first = parser.parse(lines);
    const worker = latestWorker();
    complete(1, worker);
    await expect(first).resolves.toEqual(expected);

    const second = parser.parse(lines);
    expect(ControlledWorker.instances).toEqual([worker]);
    expect(worker.postMessage).toHaveBeenLastCalledWith({ requestId: 2, lines });
    complete(2, worker);
    await expect(second).resolves.toEqual(expected);
  });

  it("ignores responses from a different request", async () => {
    const pending = parser.parse(lines);
    latestWorker().respond({ type: "result", requestId: 2, records: new Map() });
    expect(latestWorker().terminate).not.toHaveBeenCalled();
    complete();
    await expect(pending).resolves.toEqual(expected);
  });

  it("does not create a worker for an empty batch or a canceled request", async () => {
    await expect(parser.parse(new Map())).resolves.toEqual(new Map());
    const controller = new AbortController();
    controller.abort();
    await expect(parser.parse(lines, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(ControlledWorker.instances).toHaveLength(0);
  });

  it("terminates canceled work without interrupting other record batches", async () => {
    const controller = new AbortController();
    const first = parser.parse(lines, controller.signal);
    const firstWorker = latestWorker();
    const second = parser.parse(lines);
    controller.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(firstWorker.terminate).toHaveBeenCalledOnce();
    expect(latestWorker().terminate).not.toHaveBeenCalled();
    complete(2);
    await expect(second).resolves.toEqual(expected);
  });

  it("terminates parsing when its time budget expires", async () => {
    vi.useFakeTimers();
    const pending = parser.parse(lines);
    const assertion = expect(pending).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(recordParserTimeoutMs);
    await assertion;
    expect(latestWorker().terminate).toHaveBeenCalledOnce();
  });

  it.each(["error", "messageerror"])(
    "rejects a worker %s without retrying synchronously",
    async (type) => {
      const parse = vi.spyOn(JSON, "parse");
      const pending = parser.parse(lines);
      latestWorker().dispatch(type, new Event(type));
      await expect(pending).rejects.toThrow("Full record worker failed");
      expect(parse).not.toHaveBeenCalled();
      expect(latestWorker().terminate).toHaveBeenCalledOnce();
    },
  );

  it("settles structured clone failures", async () => {
    vi.stubGlobal(
      "Worker",
      class extends ControlledWorker {
        override postMessage = vi.fn(() => {
          throw new DOMException("cannot clone", "DataCloneError");
        });
      },
    );
    await expect(parser.parse(lines)).rejects.toThrow("Full record worker failed");
    expect(latestWorker().terminate).toHaveBeenCalledOnce();
  });

  it("rejects worker-reported failures without discarding a healthy worker", async () => {
    const pending = parser.parse(lines);
    const worker = latestWorker();
    worker.respond({ type: "error", requestId: 1 });
    await expect(pending).rejects.toThrow("Full record parsing failed");

    const next = parser.parse(lines);
    expect(ControlledWorker.instances).toEqual([worker]);
    complete(2, worker);
    await expect(next).resolves.toEqual(expected);
  });

  it.each(["absent", "construction-failed"])(
    "allows a bounded fallback when the worker is %s",
    async (mode) => {
      vi.stubGlobal(
        "Worker",
        mode === "absent"
          ? undefined
          : class {
              constructor() {
                throw new Error("blocked");
              }
            },
      );
      await expect(parser.parse(lines)).resolves.toEqual(expected);
    },
  );

  it("checks the entire fallback batch before parsing any records", async () => {
    vi.stubGlobal("Worker", undefined);
    const parse = vi.spyOn(JSON, "parse");
    const large = JSON.stringify("x".repeat(mainThreadWorkBudgetBytes / 4));
    await expect(
      parser.parse(
        new Map([
          [1, large],
          [2, large],
        ]),
      ),
    ).rejects.toThrow("requires a background worker");
    expect(parse).not.toHaveBeenCalled();
  });

  it("releases an idle worker after the reuse window", async () => {
    vi.useFakeTimers();
    const pending = parser.parse(lines);
    const worker = latestWorker();
    complete(1, worker);
    await expect(pending).resolves.toEqual(expected);

    await vi.advanceTimersByTimeAsync(recordParserIdleTimeoutMs);

    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("rejects active and future work after disposal", async () => {
    const active = parser.parse(lines);
    parser.dispose();

    await expect(active).rejects.toMatchObject({ name: "AbortError" });
    await expect(parser.parse(lines)).rejects.toMatchObject({ name: "AbortError" });
  });

  it("queues overlapping batches on one worker", async () => {
    const requests = Array.from({ length: 5 }, () => parser.parse(lines));
    const worker = latestWorker();
    for (let index = 0; index < requests.length; index += 1) {
      expect(ControlledWorker.instances).toEqual([worker]);
      expect(worker.postMessage).toHaveBeenCalledTimes(index + 1);
      complete(index + 1);
      await expect(requests[index]).resolves.toEqual(expected);
    }
  });

  it("cancels queued work without posting it or interrupting the active batch", async () => {
    const active = parser.parse(lines);
    const controller = new AbortController();
    const queued = parser.parse(lines, controller.signal);
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: "AbortError" });
    expect(latestWorker().postMessage).toHaveBeenCalledOnce();
    expect(latestWorker().terminate).not.toHaveBeenCalled();
    complete();
    await expect(active).resolves.toEqual(expected);
    expect(latestWorker().postMessage).toHaveBeenCalledOnce();
  });

  it("rejects queued batches on disposal without spawning workers", async () => {
    const requests = [parser.parse(lines), parser.parse(lines), parser.parse(lines)];
    parser.dispose();
    for (const request of requests) {
      await expect(request).rejects.toMatchObject({ name: "AbortError" });
    }
    expect(ControlledWorker.instances).toHaveLength(1);
    expect(latestWorker().postMessage).toHaveBeenCalledOnce();
  });

  it("disposes cleanly while an idle timer is armed even without window", async () => {
    const first = parser.parse(lines);
    complete(1);
    await expect(first).resolves.toEqual(expected);

    const originalWindow = globalThis.window;
    vi.stubGlobal("window", undefined);
    try {
      expect(() => parser.dispose()).not.toThrow();
    } finally {
      vi.stubGlobal("window", originalWindow);
    }
  });

  it("handles worker exportFile and scanTableFile responses, progress, errors, and limits", async () => {
    const chunk = new TextEncoder().encode('{"ok":true}');
    const file = new File(['{"a":1}'], "f.jsonl");
    const ef = parser.exportFile(file, Int32Array.from([1]), "jsonl", 1024, Int32Array.from([1]));
    latestWorker().respond({ type: "export-progress", requestId: 1 });
    latestWorker().respond({
      type: "export-file-result",
      requestId: 1,
      chunks: [chunk],
      exportedCount: 1,
      bytesWritten: chunk.byteLength,
    });
    await expect(ef).resolves.toMatchObject({ exportedCount: 1 });

    const efTypeErr = parser.exportFile(file, Int32Array.from([1]), "jsonl", 1024, null);
    latestWorker().respond({ type: "export-type-error", requestId: 2, message: "missing" });
    await expect(efTypeErr).rejects.toThrow(TypeError);

    const efLimit = parser.exportFile(file, Int32Array.from([1]), "jsonl", 4, null);
    latestWorker().respond({ type: "export-limit", requestId: 3 });
    await expect(efLimit).rejects.toBeInstanceOf(ExportSizeLimitError);

    const efErr = parser.exportFile(file, Int32Array.from([1]), "jsonl", 1024, null);
    latestWorker().respond({ type: "error", requestId: 4 });
    await expect(efErr).rejects.toThrow("Full record export failed");

    const progress: number[] = [];
    const tf = parser.scanTableFile(
      file,
      Int32Array.from([1]),
      [{ path: "$", operator: "any", value: "" }],
      1024,
      10,
      (count) => progress.push(count),
    );
    latestWorker().respond({ type: "table-progress", requestId: 5, scanned: 1 });
    latestWorker().respond({
      type: "table-result",
      requestId: 5,
      projection: { rows: [], profiles: [], scanned: 1, failed: 0, bytesUsed: 0 },
    });
    await expect(tf).resolves.toMatchObject({ scanned: 1 });
    expect(progress).toEqual([1]);

    const tfLimit = parser.scanTableFile(
      file,
      Int32Array.from([1]),
      [{ path: "$", operator: "any", value: "" }],
      1,
      1,
      () => {},
    );
    latestWorker().respond({ type: "table-limit", requestId: 6, reason: "table-record-limit" });
    await expect(tfLimit).rejects.toThrow(RangeError);

    const tfErr = parser.scanTableFile(
      file,
      Int32Array.from([1]),
      [{ path: "$", operator: "any", value: "" }],
      1024,
      10,
      () => {},
    );
    latestWorker().respond({ type: "error", requestId: 7 });
    await expect(tfErr).rejects.toThrow("Full record table scan failed");
  });
});
