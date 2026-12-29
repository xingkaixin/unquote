import { cleanup, renderHook, waitFor } from "@solidjs/testing-library";
import { materializeNode, parseJsonlRecordLine } from "@unquote/core";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLocalFileSource } from "../src/hooks/use-local-file-source";
import type { LocalFileRecordAccess } from "../src/hooks/use-local-file-source";
import { I18nProvider } from "../src/i18n/context";
import { createLocalFileAccess, type LocalFileAccess } from "../src/lib/local-file-source";

const toastMocks = vi.hoisted(() => ({
  dismiss: vi.fn(),
  error: vi.fn(),
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- Observe user notifications and export promises without coupling hook tests to toast rendering.
vi.mock("solid-sonner", () => ({ toast: toastMocks }));

const accessCache = new WeakMap<File, LocalFileAccess>();

const accessFor = (file: File | null) => {
  if (!file) {
    return null;
  }

  const cached = accessCache.get(file);
  if (cached) {
    return cached;
  }

  const access = createLocalFileAccess(file);
  accessCache.set(file, access);
  return access;
};

const renderFileSource = (initialFile: File | null, initialRevision = 0) => {
  const [file, setFile] = createSignal<File | null>(initialFile);
  const [sourceRevision, setSourceRevision] = createSignal(initialRevision);
  const hook = renderHook(() => useLocalFileSource(() => accessFor(file()), sourceRevision), {
    wrapper: I18nProvider,
  });
  return {
    ...hook,
    setSource: (next: { file: File | null; sourceRevision: number }) => {
      setFile(next.file);
      setSourceRevision(next.sourceRevision);
      flush();
    },
  };
};

const flushPendingWork = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const isFullRecordResolved = (source: ReturnType<typeof useLocalFileSource>, lineNumber: number) =>
  source.resolveRecord(makePreviewRecord(lineNumber)).status !== "preview";

const makeStreamedFile = (contents: string, name = "payload.jsonl") => {
  const file = new File([contents], name, { type: "application/jsonl" });
  Object.defineProperty(file, "stream", {
    configurable: true,
    value: vi.fn(
      () =>
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(contents));
            controller.close();
          },
        }),
    ),
  });
  return file;
};

// Yields `chunkSize` bytes per pull so a test can assert how far a scan read
// before stopping, instead of only whether it stopped.
const makeChunkedFile = (lineCount: number, chunkSize: number) => {
  const lines = Array.from(
    { length: lineCount },
    (_, index) => `{"n":"${String(index + 1).padStart(2, "0")}"}`,
  );
  const contents = lines.map((line) => `${line}\n`).join("");
  const bytes = new TextEncoder().encode(contents);
  const file = new File([contents], "chunked.jsonl", { type: "application/jsonl" });
  let bytesPulled = 0;
  const stream = vi.fn(() => {
    let offset = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        const end = Math.min(offset + chunkSize, bytes.length);
        const chunk = bytes.slice(offset, end);
        offset = end;
        bytesPulled += chunk.length;
        controller.enqueue(chunk);
      },
    });
  });
  Object.defineProperty(file, "stream", { configurable: true, value: stream });
  return { file, stream, totalBytes: bytes.length, bytesPulled: () => bytesPulled };
};

const makeFailingFile = (name = "payload.jsonl") => {
  const file = new File(['{"a":1}\n'], name, { type: "application/jsonl" });
  Object.defineProperty(file, "stream", {
    configurable: true,
    value: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("io failure"));
        },
      }),
  });
  return file;
};

interface ControlledRead {
  delivered: boolean;
  resolve?: (result: ReadableStreamReadResult<Uint8Array>) => void;
  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
  reject?: (error: unknown) => void;
  cancel: ReturnType<typeof vi.fn>;
}

const makeControlledFile = (contents: string, name: string) => {
  const reads: ControlledRead[] = [];
  const file = new File([contents], name, { type: "application/jsonl" });
  const stream = vi.fn(() => {
    const state: ControlledRead = {
      delivered: false,
      cancel: vi.fn(() => Promise.resolve()),
    };
    reads.push(state);
    return {
      getReader: () => ({
        read: () => {
          if (state.delivered) {
            return Promise.resolve({ done: true as const, value: undefined });
          }

          return new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
            state.resolve = resolve;
            state.reject = reject;
          });
        },
        cancel: state.cancel,
      }),
    };
  });
  Object.defineProperty(file, "stream", { configurable: true, value: stream });

  return {
    file,
    stream,
    reads,
    resolve(index = 0) {
      const state = reads[index]!;
      state.delivered = true;
      state.resolve?.({ done: false, value: new TextEncoder().encode(contents) });
    },
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Thrown values and promise rejections are not restricted to Error instances.
    reject(error: unknown, index = 0) {
      reads[index]!.reject?.(error);
    },
  };
};

const makePreviewRecord = (lineNumber: number) => ({
  status: "preview" as const,
  id: `record-${lineNumber}`,
  lineNumber,
  node: {
    kind: "object" as const,
    childCount: 0,
    preview: true as const,
  },
  summary: "preview",
});

describe("useLocalFileSource", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("keeps the current Full Record when a previous source resolves last", async () => {
    const sourceA = makeControlledFile('{"source":"A"}\n', "a.jsonl");
    const sourceB = makeControlledFile('{"source":"B"}\n', "b.jsonl");
    const { result, setSource } = renderFileSource(sourceA.file, 0);

    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve(); // flush the microtask-batched read for source A
    setSource({ file: sourceB.file, sourceRevision: 1 });
    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve(); // flush the microtask-batched read for source B
    expect(sourceA.reads[0]?.cancel).toHaveBeenCalledTimes(1);

    sourceB.resolve();
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));
    expect(materializeNode(result.resolveRecord(makePreviewRecord(1)).node!)).toEqual({
      source: "B",
    });

    sourceA.resolve();
    await flushPendingWork();
    expect(materializeNode(result.resolveRecord(makePreviewRecord(1)).node!)).toEqual({
      source: "B",
    });
  });

  it("does not report Full Record failures from a previous source", async () => {
    const sourceA = makeControlledFile('{"source":"A"}\n', "a.jsonl");
    const sourceB = makeControlledFile('{"source":"B"}\n', "b.jsonl");
    const { result, setSource } = renderFileSource(sourceA.file, 0);

    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve(); // flush the microtask-batched read for source A
    setSource({ file: sourceB.file, sourceRevision: 1 });
    sourceA.reject(new Error("stale failure"));
    await flushPendingWork();

    expect(toastMocks.error).not.toHaveBeenCalled();
  });

  it("does not let stale cleanup clear the current source in-flight line", async () => {
    const sourceA = makeControlledFile('{"source":"A"}\n', "a.jsonl");
    const sourceB = makeControlledFile('{"source":"B"}\n', "b.jsonl");
    const { result, setSource } = renderFileSource(sourceA.file, 0);

    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve(); // flush the microtask-batched read for source A
    setSource({ file: sourceB.file, sourceRevision: 1 });
    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve(); // flush the microtask-batched read for source B

    sourceA.resolve();
    await flushPendingWork();
    expect(isFullRecordResolved(result, 1)).toBe(false);
    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve();
    expect(sourceB.stream).toHaveBeenCalledTimes(1);

    sourceB.resolve();
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));
  });

  it("clears the Full Record cache when the source file changes", async () => {
    const fileA = makeStreamedFile('{"a":1}\n');
    const fileB = makeStreamedFile('{"b":2}\n');

    const { result, setSource } = renderFileSource(fileA, 0);

    result.requestFullRecord(makePreviewRecord(1));
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));

    setSource({ file: fileB, sourceRevision: 1 });
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(false));
  });

  it("invalidates Full Records when the Source Revision changes for the same access", async () => {
    const file = makeStreamedFile('{"a":1}\n');
    const access = accessFor(file);
    const previewRecord = makePreviewRecord(1);
    const [sourceRevision, setSourceRevision] = createSignal(0);
    const { result } = renderHook(() => useLocalFileSource(() => access, sourceRevision), {
      wrapper: I18nProvider,
    });

    result.requestFullRecord(previewRecord);
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));

    setSourceRevision(1);
    flush();

    expect(result.resolveRecord(previewRecord)).toBe(previewRecord);

    result.requestFullRecord(previewRecord);
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));
    expect(vi.mocked(file.stream)).toHaveBeenCalledTimes(2);
  });

  it("de-duplicates in-flight Full Record requests for the same line", async () => {
    const file = makeStreamedFile('{"a":1}\n');
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    const record = makePreviewRecord(1);
    result.requestFullRecord(record);
    // Call again before the read resolves — must not double-read.
    result.requestFullRecord(record);

    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));
    expect(result.resolveRecord(record).lineNumber).toBe(1);
  });

  it("merges same-tick Full Record requests into a single file scan", async () => {
    const file = makeStreamedFile('{"n":1}\n{"n":2}\n{"n":3}\n{"n":4}\n{"n":5}\n');
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    result.requestFullRecord(makePreviewRecord(1));
    result.requestFullRecord(makePreviewRecord(3));
    result.requestFullRecord(makePreviewRecord(5));

    await waitFor(() => expect(isFullRecordResolved(result, 5)).toBe(true));
    expect(vi.mocked(file.stream)).toHaveBeenCalledTimes(1);
    expect(isFullRecordResolved(result, 1)).toBe(true);
    expect(isFullRecordResolved(result, 3)).toBe(true);
    expect(isFullRecordResolved(result, 5)).toBe(true);
  });

  it("issues a separate file scan for Full Record requests in a later tick", async () => {
    const file = makeStreamedFile('{"n":1}\n{"n":2}\n{"n":3}\n');
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    result.requestFullRecord(makePreviewRecord(1));
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));

    result.requestFullRecord(makePreviewRecord(3));
    await waitFor(() => expect(isFullRecordResolved(result, 3)).toBe(true));

    expect(vi.mocked(file.stream)).toHaveBeenCalledTimes(2);
  });

  it("stops a merged scan at the farthest requested line instead of reading the whole file", async () => {
    const lineByteLength = 11; // `{"n":"01"}\n`
    const chunked = makeChunkedFile(50, 8);
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(chunked.file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    result.requestFullRecord(makePreviewRecord(2));
    result.requestFullRecord(makePreviewRecord(45));

    await waitFor(() => expect(isFullRecordResolved(result, 45)).toBe(true));
    expect(chunked.stream).toHaveBeenCalledTimes(1);
    expect(chunked.bytesPulled()).toBeGreaterThanOrEqual(45 * lineByteLength);
    expect(chunked.bytesPulled()).toBeLessThan(chunked.totalBytes);
  });

  it("discards a pending batch entirely when the source switches before it flushes", async () => {
    const sourceA = makeControlledFile('{"n":1}\n{"n":2}\n', "a.jsonl");
    const sourceB = makeControlledFile('{"n":9}\n', "b.jsonl");
    const { result, setSource } = renderFileSource(sourceA.file, 0);

    result.requestFullRecord(makePreviewRecord(1));
    result.requestFullRecord(makePreviewRecord(2));
    // Switch sources before the microtask flush for source A's batch runs.
    setSource({ file: sourceB.file, sourceRevision: 1 });
    await Promise.resolve();

    expect(sourceA.stream).not.toHaveBeenCalled();
    expect(isFullRecordResolved(result, 1)).toBe(false);

    result.requestFullRecord(makePreviewRecord(1));
    await Promise.resolve(); // flush the microtask-batched read for source B
    sourceB.resolve();
    await waitFor(() => expect(isFullRecordResolved(result, 1)).toBe(true));
    expect(materializeNode(result.resolveRecord(makePreviewRecord(1)).node!)).toEqual({
      n: 9,
    });
  });

  it("reports one error for a failed batch and lets the whole batch retry", async () => {
    const file = makeFailingFile();
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    result.requestFullRecord(makePreviewRecord(1));
    result.requestFullRecord(makePreviewRecord(2));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(toastMocks.error).toHaveBeenLastCalledWith("Failed to read file");
    expect(isFullRecordResolved(result, 1)).toBe(false);

    result.requestFullRecord(makePreviewRecord(1));
    result.requestFullRecord(makePreviewRecord(2));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
  });

  it("caps a merged batch at fullRecordCacheLimit via FIFO eviction", async () => {
    const lineCount = 505;
    const contents = Array.from({ length: lineCount }, (_, index) => `{"n":${index + 1}}`).join(
      "\n",
    );
    const file = makeStreamedFile(`${contents}\n`);
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    for (let lineNumber = 1; lineNumber <= lineCount; lineNumber += 1) {
      result.requestFullRecord(makePreviewRecord(lineNumber));
    }

    await waitFor(() => expect(isFullRecordResolved(result, lineCount)).toBe(true));
    expect(vi.mocked(file.stream)).toHaveBeenCalledTimes(1);
    expect(isFullRecordResolved(result, 1)).toBe(false);
    expect(isFullRecordResolved(result, 6)).toBe(true);
    expect(isFullRecordResolved(result, lineCount)).toBe(true);
  });

  it("evicts by insertion order even for a just-requested record", async () => {
    const lineCount = 505;
    const contents = Array.from({ length: lineCount }, (_, index) => `{"n":${index + 1}}`).join(
      "\n",
    );
    const file = makeStreamedFile(`${contents}\n`);
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    for (let lineNumber = 1; lineNumber <= 500; lineNumber += 1) {
      result.requestFullRecord(makePreviewRecord(lineNumber));
    }
    await waitFor(() => expect(isFullRecordResolved(result, 500)).toBe(true));

    // Already cached, so this is a no-op that does not move line 1 to the
    // back of the map. A true LRU would keep it alive past the next batch.
    result.requestFullRecord(makePreviewRecord(1));
    for (let lineNumber = 501; lineNumber <= lineCount; lineNumber += 1) {
      result.requestFullRecord(makePreviewRecord(lineNumber));
    }
    await waitFor(() => expect(isFullRecordResolved(result, lineCount)).toBe(true));

    expect(isFullRecordResolved(result, 1)).toBe(false);
    expect(isFullRecordResolved(result, 6)).toBe(true);
  });

  it("does not request Full Records for non-Preview records", async () => {
    const file = makeStreamedFile('{"a":1}\n');
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    const record = parseJsonlRecordLine('{"a":1}', 1);
    result.requestFullRecord(record);

    // Give any pending read a chance to settle; the cache must stay empty.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(vi.mocked(file.stream)).not.toHaveBeenCalled();
  });

  it("resolveRecords returns full records for a streamed source", async () => {
    const file = makeStreamedFile('{"a":1}\n{"b":2}\n');
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    const full = await result.resolveRecords([makePreviewRecord(2)]);

    expect(full.length).toBe(1);
    expect(full[0]?.lineNumber).toBe(2);
  });

  it("reuses browsed full records during copy resolution", async () => {
    const file = makeStreamedFile('{"a":1}');
    const access = accessFor(file)!;
    const read = vi.spyOn(access, "readRecords");
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => access,
          () => 0,
        ),
      {
        wrapper: I18nProvider,
      },
    );
    const preview = makePreviewRecord(1);
    result.requestFullRecord(preview);
    await waitFor(() => expect(result.resolveRecord(preview).status).toBe("full"));
    const cached = result.resolveRecord(preview);
    const full = await result.resolveRecords([preview]);
    expect(full[0]).toBe(cached);
    expect(read).toHaveBeenCalledOnce();
  });

  it("forwards caller cancellation while resolving records", async () => {
    const resolveRecords = vi.fn(async (records) => records);
    const access: LocalFileRecordAccess = { resolveRecords, readRecords: vi.fn() };
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => access,
          () => 0,
        ),
      {
        wrapper: I18nProvider,
      },
    );
    const records = [makePreviewRecord(1)];
    const controller = new AbortController();

    await expect(result.resolveRecords(records, controller.signal)).resolves.toEqual(records);
    expect(resolveRecords).toHaveBeenCalledWith(records, controller.signal, undefined);

    controller.abort();
    await expect(result.resolveRecords(records, controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(resolveRecords).toHaveBeenCalledTimes(1);
  });

  it("reports Full Record read failures and clears the in-flight mark", async () => {
    const file = makeFailingFile();
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => accessFor(file),
          () => 0,
        ),
      { wrapper: I18nProvider },
    );

    result.requestFullRecord(makePreviewRecord(1));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(1));
    expect(toastMocks.error).toHaveBeenLastCalledWith("Failed to read file");
    expect(isFullRecordResolved(result, 1)).toBe(false);

    // The in-flight mark is cleared, so the same line can retry.
    result.requestFullRecord(makePreviewRecord(1));
    await waitFor(() => expect(toastMocks.error).toHaveBeenCalledTimes(2));
  });

  it("resolveRecords passes records through when there is no source file", async () => {
    const { result } = renderHook(
      () =>
        useLocalFileSource(
          () => null,
          () => 0,
        ),
      {
        wrapper: I18nProvider,
      },
    );

    const record = makePreviewRecord(1);
    const full = await result.resolveRecords([record]);

    expect(full).toEqual([record]);
  });
});
