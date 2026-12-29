import { parseJsonlRecordLine } from "@unquote/core";
import { cleanup, renderHook, waitFor } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../src/i18n/context";
import { projectSourceImport, resolveSourceWork } from "../src/lib/published-source";
import { sourceDetectionProbeByteBudget } from "../src/lib/source-detect";
import type { RecordParserRequest } from "../src/worker/record-parser-worker";
import {
  createControlledStreamFile,
  createFailingStreamFile,
  createStreamFile,
} from "./helpers/stub-file";
import { MockWorkerEvents } from "./helpers/mock-worker-events";

class ControlledRecordWorker extends MockWorkerEvents {
  static instances: ControlledRecordWorker[] = [];
  postMessage = vi.fn<(request: RecordParserRequest) => void>();
  terminate = vi.fn(() => this.clearListeners());

  constructor() {
    super();
    ControlledRecordWorker.instances.push(this);
  }
}

const mocks = vi.hoisted(() => ({
  writeClipboardText: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  error: vi.fn(),
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- Control the browser clipboard permission boundary and its asynchronous results.
vi.mock("../src/lib/clipboard", () => ({
  writeClipboardText: mocks.writeClipboardText,
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- Observe user notifications and export promises without coupling hook tests to toast rendering.
vi.mock("solid-sonner", () => ({ toast: toastMocks }));

import { maxInMemorySourceBytes, useSourceLoader } from "../src/hooks/use-source-loader";

const snapshot = (current: ReturnType<typeof useSourceLoader>) => {
  const work = resolveSourceWork(current.source);
  const importProjection = projectSourceImport(current.source);
  return {
    sourceRevision: current.source.sourceRevision,
    sourceText: work.text,
    sourceAccess: work.sourceAccess,
    importedFile: work.sourceAccess ? null : importProjection.file,
    mode: importProjection.mode,
    readingFile: current.operation.kind === "reading" ? current.operation.file : null,
    readProgress: current.operation.kind === "reading" ? current.operation.progress : null,
  };
};

const oversizedContents = (prefix: string) => prefix.padEnd(1_000_001, " ");

const oversizedJsonlContents = (line = '{"loaded":true}\n') =>
  line.repeat(Math.ceil(1_000_001 / line.length));

// Each chunk is released by the test, so the count reflects exactly how far the
// reader got rather than how fast the queue filled.
const createCountingStreamFile = (name = "counted.json") => {
  const file = new File(["x"], name, { type: "application/json" });
  let pulled = 0;
  let releaseChunk: (() => void) | null = null;
  Object.defineProperty(file, "stream", {
    configurable: true,
    value: () =>
      new ReadableStream<Uint8Array>({
        pull(controller) {
          return new Promise<void>((resolve) => {
            releaseChunk = () => {
              try {
                controller.enqueue(new TextEncoder().encode("x".repeat(64)));
                pulled += 1;
              } catch {
                // Enqueueing into a canceled stream throws: the reader is gone,
                // which is precisely the outcome under test.
              }
              releaseChunk = null;
              resolve();
            };
          });
        },
      }),
  });

  return {
    file,
    pulled: () => pulled,
    releaseChunk: () => {
      releaseChunk?.();
      return releaseChunk !== null;
    },
  };
};

const createControlledProbeFile = (name = "probe.txt") => {
  const source = createStreamFile(oversizedJsonlContents(), name);
  const probe = new Blob([]);
  let canceled = false;
  const probeStream = vi.fn(
    () =>
      new ReadableStream<Uint8Array>({
        cancel() {
          canceled = true;
        },
      }),
  );
  Object.defineProperty(probe, "stream", { configurable: true, value: probeStream });
  const slice = vi.spyOn(source.file, "slice").mockReturnValue(probe);

  return {
    ...source,
    probeStream,
    slice,
    isProbeCanceled: () => canceled,
  };
};

const setup = (overrides: Partial<Parameters<typeof useSourceLoader>[0]> = {}) => {
  const params = {
    initialInput: "initial",
    ...overrides,
  };
  return renderHook(() => useSourceLoader(params), { wrapper: I18nProvider });
};

describe("useSourceLoader", () => {
  beforeEach(() => {
    ControlledRecordWorker.instances = [];
    vi.clearAllMocks();
    localStorage.clear();
    mocks.writeClipboardText.mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("publishes text and parsing mode as one Source Revision", () => {
    const { result } = setup();

    const publishedRevision = result.onSourceChange("sample", "json");
    flush();

    expect(publishedRevision).toBe(1);
    expect(snapshot(result).sourceRevision).toBe(1);
    expect(snapshot(result).sourceText).toBe("sample");
    expect(snapshot(result).mode).toBe("json");
  });

  it("returns the exact revision assigned to a text source", () => {
    const { result } = setup();

    const publishedRevision = result.onSourceChange("sample");
    flush();

    expect(publishedRevision).toBe(1);
    expect(snapshot(result).sourceRevision).toBe(1);
  });

  it("keeps the published Source stable while a replacement file is read", async () => {
    const controlled = createControlledStreamFile('{"replacement":true}', "replacement.json");
    const { result } = setup();

    result.onSourceChange('{"current":true}');
    flush();
    const currentRevision = snapshot(result).sourceRevision;
    const readPromise = result.onFileDrop(controlled.file);
    flush();

    expect(controlled.stream).toHaveBeenCalledTimes(1);
    expect(snapshot(result).sourceText).toBe('{"current":true}');
    expect(snapshot(result).sourceAccess).toBeNull();
    expect(snapshot(result).sourceRevision).toBe(currentRevision);

    controlled.complete();
    await readPromise;
    flush();
    expect(snapshot(result).sourceText).toBe('{"replacement":true}');
    expect(snapshot(result).sourceRevision).toBe(currentRevision + 1);
  });

  it("publishes text and imported files while restoring text after a read failure", async () => {
    const readError = new Error("read failed");
    const imported = createStreamFile('{"imported":true}', "small.json");
    const broken = createFailingStreamFile(readError, "broken.json");
    const { result } = setup();

    result.onSourceChange("edited");
    flush();
    expect(snapshot(result).sourceText).toBe("edited");
    expect(snapshot(result).sourceRevision).toBe(1);

    await result.onFileDrop(imported.file);
    flush();
    expect(imported.stream).toHaveBeenCalledTimes(1);
    expect(snapshot(result).importedFile).toBe(imported.file);
    expect(snapshot(result).sourceText).toBe('{"imported":true}');

    await result.onFileDrop(broken.file);
    flush();
    expect(broken.stream).toHaveBeenCalledTimes(1);
    expect(snapshot(result).sourceText).toBe('{"imported":true}');
    expect(snapshot(result).readingFile).toBeNull();
    expect(toastMocks.error).toHaveBeenCalledWith("Failed to read file");
  });

  it("reports read progress and ignores an obsolete read failure", async () => {
    const controlled = createControlledStreamFile("slow", "slow.json");
    const { result } = setup();

    const readPromise = result.onFileDrop(controlled.file);
    flush();
    controlled.enqueue("sl");
    await waitFor(() => expect(snapshot(result).readProgress).toBe(0.5));

    result.onSourceChange("replacement");
    flush();
    controlled.fail(new Error("obsolete"));
    await readPromise;
    flush();

    expect(snapshot(result).sourceText).toBe("replacement");
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("keeps oversized text published and ignores an obsolete successful import", async () => {
    const controlled = createControlledStreamFile("stale", "slow.json");
    const { result } = setup();

    result.onSourceChange("x".repeat(1_000_001));
    flush();
    expect(snapshot(result).sourceText).toHaveLength(1_000_001);

    const readPromise = result.onFileDrop(controlled.file);
    flush();
    result.onSourceChange("replacement");
    flush();
    controlled.complete();
    await readPromise;
    flush();

    expect(snapshot(result).sourceText).toBe("replacement");
    expect(snapshot(result).importedFile).toBeNull();
  });

  it("switches a large file between streaming and imported modes", async () => {
    const contents = oversizedJsonlContents();
    const { file, stream } = createStreamFile(contents, "large.jsonl");
    const { result } = setup();

    await result.onFileDrop(file, "auto");
    flush();
    expect(snapshot(result).sourceAccess?.getFile()).toBe(file);
    expect(snapshot(result).sourceText).toBe("");
    expect(stream).not.toHaveBeenCalled();

    await result.onFileDrop(file, "json");
    flush();
    await waitFor(() => expect(snapshot(result).importedFile).toBe(file));
    expect(stream).toHaveBeenCalledTimes(1);
    expect(snapshot(result).sourceText).toBe(contents);
    expect(snapshot(result).mode).toBe("json");

    await result.onFileDrop(file, "jsonl");
    flush();
    expect(snapshot(result).sourceAccess?.getFile()).toBe(file);
    expect(snapshot(result).sourceText).toBe("");
    expect(snapshot(result).mode).toBe("jsonl");
  });

  it("releases a completed record worker when replacing a streamed source", async () => {
    vi.stubGlobal("Worker", ControlledRecordWorker);
    const contents = oversizedJsonlContents();
    const { file } = createStreamFile(contents, "large.jsonl");
    const { result } = setup();

    await result.onFileDrop(file, "jsonl");
    flush();
    const access = snapshot(result).sourceAccess!;
    const recordsPromise = access.readRecords(new Set([1]));
    await waitFor(() => expect(ControlledRecordWorker.instances).toHaveLength(1));
    const worker = ControlledRecordWorker.instances[0]!;
    worker.respond({
      type: "result",
      requestId: 1,
      records: new Map([[1, parseJsonlRecordLine('{"loaded":true}', 1)]]),
    });
    const records = await recordsPromise;
    expect(records.size).toBe(1);
    expect(worker.terminate).not.toHaveBeenCalled();

    result.onSourceChange("replacement");
    flush();

    expect(worker.terminate).toHaveBeenCalledOnce();
    await expect(access.readRecords(new Set())).rejects.toMatchObject({ name: "AbortError" });
  });

  it("keeps streamed access alive while mounted and releases it on unmount", async () => {
    const { file } = createStreamFile(oversizedJsonlContents(), "large.jsonl");
    const { result, cleanup: unmount } = renderHook(
      () => useSourceLoader({ initialInput: "initial" }),
      { wrapper: I18nProvider },
    );

    await result.onFileDrop(file, "jsonl");
    flush();
    const access = snapshot(result).sourceAccess!;
    await expect(access.readRecords(new Set())).resolves.toEqual(new Map());

    unmount();
    await Promise.resolve();

    await expect(access.readRecords(new Set())).rejects.toMatchObject({ name: "AbortError" });
  });

  it.each(["trace.txt", "events.json", "trace"])(
    "streams large JSONL from content when named %s",
    async (name) => {
      const { file, stream } = createStreamFile(oversizedJsonlContents(), name);
      const slice = vi.spyOn(file, "slice");
      const { result } = setup();

      await result.onFileDrop(file, "auto");
      flush();

      expect(snapshot(result).sourceAccess?.getFile()).toBe(file);
      expect(snapshot(result).importedFile).toBeNull();
      expect(stream).not.toHaveBeenCalled();
      expect(slice).toHaveBeenCalledWith(0, sourceDetectionProbeByteBudget + 1);
    },
  );

  it("recognizes CRLF JSONL after a BOM and leading blank lines", async () => {
    const contents = oversizedContents('\uFEFF\r\n\r\n{"i":1}\r\n{"i":2}\r\n');
    const { file, stream } = createStreamFile(contents, "trace.txt");
    const { result } = setup();

    await result.onFileDrop(file, "auto");
    flush();

    expect(snapshot(result).sourceAccess?.getFile()).toBe(file);
    expect(stream).not.toHaveBeenCalled();
  });

  it.each([
    ["large pretty JSON", `{\n  "blob": "${"x".repeat(1_000_000)}"\n}`],
    ["large single-line JSON", `{"blob":"${"x".repeat(1_000_000)}"}`],
    [
      "JSONL with no complete line in the probe",
      oversizedContents(`{"blob":"${"x".repeat(300 * 1024)}"}\n{"i":2}\n`),
    ],
  ])("keeps ambiguous %s on the full-read path", async (_, contents) => {
    const { file, stream } = createStreamFile(contents, "misleading.jsonl");
    const { result } = setup();

    await result.onFileDrop(file, "auto");
    flush();

    expect(snapshot(result).sourceAccess).toBeNull();
    expect(snapshot(result).importedFile).toBe(file);
    expect(stream).toHaveBeenCalledOnce();
  });

  it.each([
    ["a lone opening brace on the first line", '{\n{"i":2}\n{"i":3}\n'],
    ["a corrupt first line", 'not json\n{"i":2}\n{"i":3}\n'],
    ["a first line over 64 KiB", `{"blob":"${"x".repeat(70 * 1024)}"}\n{"i":2}\n`],
    [
      "first two lines exceeding 64 KiB together",
      `{"blob":"${"a".repeat(45 * 1024)}"}\n{"blob":"${"b".repeat(45 * 1024)}"}\n`,
    ],
  ])("streams an oversized JSONL file with %s in auto mode", async (_, contents) => {
    const { file, stream } = createStreamFile(contents, "oversized.jsonl");
    Object.defineProperty(file, "size", { value: maxInMemorySourceBytes + 1 });
    const { result } = setup();

    await result.onFileDrop(file, "auto");
    flush();

    expect(snapshot(result).sourceAccess?.getFile()).toBe(file);
    expect(snapshot(result).importedFile).toBeNull();
    expect(stream).not.toHaveBeenCalled();
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it.each(["auto", "json"] as const)(
    "rejects an oversized file that would require a full read in %s mode",
    async (mode) => {
      const { file, stream } = createStreamFile('{"blob":"unfinished', "oversized.json");
      Object.defineProperty(file, "size", { value: maxInMemorySourceBytes + 1 });
      const { result } = setup();

      await result.onFileDrop(file, mode);
      flush();

      expect(snapshot(result).sourceText).toBe("initial");
      expect(snapshot(result).sourceAccess).toBeNull();
      expect(snapshot(result).readingFile).toBeNull();
      expect(stream).not.toHaveBeenCalled();
      expect(toastMocks.error).toHaveBeenCalledWith(
        "File is too large to load as JSON — choose JSONL to stream it",
      );
    },
  );

  it("still streams an oversized file when auto detection proves it is JSONL", async () => {
    const { file, stream } = createStreamFile('{"i":1}\n{"i":2}\n', "oversized.jsonl");
    Object.defineProperty(file, "size", { value: maxInMemorySourceBytes + 1 });
    const { result } = setup();

    await result.onFileDrop(file, "auto");
    flush();

    expect(snapshot(result).sourceAccess?.getFile()).toBe(file);
    expect(snapshot(result).readingFile).toBeNull();
    expect(stream).not.toHaveBeenCalled();
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("cancels a content probe superseded by a text source", async () => {
    const controlled = createControlledProbeFile();
    const { result } = setup();

    const importPromise = result.onFileDrop(controlled.file, "auto");
    flush();
    expect(controlled.probeStream).toHaveBeenCalledOnce();

    result.onSourceChange("replacement");
    flush();
    await importPromise;
    flush();

    expect(controlled.isProbeCanceled()).toBe(true);
    expect(controlled.stream).not.toHaveBeenCalled();
    expect(snapshot(result).sourceText).toBe("replacement");
    expect(snapshot(result).sourceAccess).toBeNull();
  });

  it("cancels a content probe when a newer file is selected", async () => {
    const stale = createControlledProbeFile("stale.txt");
    const fresh = createStreamFile(oversizedJsonlContents(), "fresh.data");
    const { result } = setup();

    const stalePromise = result.onFileDrop(stale.file, "auto");
    flush();
    await result.onFileDrop(fresh.file, "jsonl");
    await stalePromise;
    flush();

    expect(stale.isProbeCanceled()).toBe(true);
    expect(stale.stream).not.toHaveBeenCalled();
    expect(snapshot(result).sourceAccess?.getFile()).toBe(fresh.file);
  });

  it("cancels an in-flight content probe when the owner unmounts", async () => {
    const controlled = createControlledProbeFile();
    const { result, cleanup: unmount } = setup();

    const importPromise = result.onFileDrop(controlled.file, "auto");
    flush();
    unmount();
    await importPromise;
    flush();

    expect(controlled.isProbeCanceled()).toBe(true);
    expect(controlled.stream).not.toHaveBeenCalled();
  });

  it("publishes an asynchronous file and its candidate mode together", async () => {
    const controlled = createControlledStreamFile(
      oversizedContents('{"loaded":true}'),
      "large.json",
    );
    const { result } = setup();

    const readPromise = result.onFileDrop(controlled.file, "json");
    flush();
    expect(snapshot(result).mode).toBe("auto");
    expect(snapshot(result).sourceRevision).toBe(0);

    controlled.complete();
    await readPromise;
    flush();

    expect(snapshot(result).sourceAccess).toBeNull();
    expect(snapshot(result).importedFile).toBe(controlled.file);
    expect(snapshot(result).mode).toBe("json");
    expect(snapshot(result).sourceRevision).toBe(1);
  });

  it("imports a chosen file through the same path as a drop", async () => {
    const { file, stream } = createStreamFile('{"file":true}', "opened.json");
    const { result } = setup();

    await result.onFileDrop(file);
    flush();

    expect(stream).toHaveBeenCalledTimes(1);
    expect(snapshot(result).importedFile).toBe(file);
  });

  it("cancels a superseded read instead of decoding a file nobody wants", async () => {
    const controlled = createControlledStreamFile("stale", "slow.json");
    const { result } = setup();

    const readPromise = result.onFileDrop(controlled.file);
    flush();
    controlled.enqueue("partial");
    expect(controlled.isCanceled()).toBe(false);

    result.onSourceChange("replacement");
    flush();
    await readPromise;
    flush();

    expect(controlled.isCanceled()).toBe(true);
    expect(snapshot(result).sourceText).toBe("replacement");
    expect(snapshot(result).importedFile).toBeNull();
    expect(snapshot(result).readingFile).toBeNull();
    // Cancelling is the caller's own doing, so it must not look like a failure.
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("cancels a read that a newer import replaces, then completes the newer one", async () => {
    const stale = createControlledStreamFile("stale", "stale.json");
    const { file: fresh, stream } = createStreamFile('{"fresh":true}', "fresh.json");
    const { result } = setup();

    const stalePromise = result.onFileDrop(stale.file);
    flush();
    await result.onFileDrop(fresh);
    await stalePromise;
    flush();

    expect(stale.isCanceled()).toBe(true);
    expect(stream).toHaveBeenCalledTimes(1);
    expect(snapshot(result).importedFile).toBe(fresh);
    expect(snapshot(result).sourceText).toBe('{"fresh":true}');
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("cancels an in-flight read when the owner unmounts", () => {
    const controlled = createControlledStreamFile("stale", "slow.json");
    const { result, cleanup: unmount } = setup();

    void result.onFileDrop(controlled.file);
    flush();
    controlled.enqueue("partial");

    unmount();

    expect(controlled.isCanceled()).toBe(true);
    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("still reports a genuine read failure", async () => {
    const { file } = createFailingStreamFile(new Error("disk gone"), "broken.json");
    const { result } = setup();

    await result.onFileDrop(file);
    flush();

    expect(toastMocks.error).toHaveBeenCalledWith("Failed to read file");
    expect(snapshot(result).readingFile).toBeNull();
  });

  it("stops pulling chunks once a read is superseded", async () => {
    const counted = createCountingStreamFile();
    const { result } = setup();

    const readPromise = result.onFileDrop(counted.file);
    flush();
    for (let chunk = 0; chunk < 3; chunk += 1) {
      counted.releaseChunk();
      await Promise.resolve();
      await Promise.resolve();
      flush();
    }
    const pulledBeforeAbort = counted.pulled();
    expect(pulledBeforeAbort).toBeGreaterThan(0);

    result.onSourceChange("replacement");
    flush();
    await readPromise;
    flush();

    // Five more releases cannot restart a canceled read: at most the one chunk
    // already in flight lands, and the rest of the file is never decoded.
    for (let chunk = 0; chunk < 5; chunk += 1) {
      counted.releaseChunk();
      await Promise.resolve();
      await Promise.resolve();
      flush();
    }

    expect(counted.pulled()).toBeLessThanOrEqual(pulledBeforeAbort + 1);
    expect(snapshot(result).sourceText).toBe("replacement");
  });

  it("drops a stale read failure toast when a newer source supersedes it while the toaster loads", async () => {
    const toasterGate: { release: (() => void) | null } = { release: null };
    const { result } = renderHook(
      () =>
        useSourceLoader({
          initialInput: "",
          onToastRequired: () =>
            new Promise<void>((resolve) => {
              toasterGate.release = resolve;
            }),
        }),
      { wrapper: I18nProvider },
    );

    const { file: broken } = createFailingStreamFile(new Error("disk gone"), "broken.json");
    const dropPromise = result.onFileDrop(broken);
    flush();

    await waitFor(() => expect(toasterGate.release).not.toBeNull());
    result.onSourceChange('{"fresh":true}');
    flush();
    toasterGate.release?.();
    await dropPromise;
    flush();

    expect(toastMocks.error).not.toHaveBeenCalled();
    expect(snapshot(result).sourceText).toBe('{"fresh":true}');
  });
});
