import type { SearchRequest } from "../src/worker/search-worker";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseInput } from "@unquote/core";

interface WorkerScope {
  onmessage: ((event: MessageEvent<SearchRequest>) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
}

const defaultOptions = { syntax: "text", caseSensitive: false } as const;

const loadWorker = async () => {
  const workerScope: WorkerScope = { onmessage: null, postMessage: vi.fn() };
  vi.stubGlobal("self", workerScope);
  await import("../src/worker/search-worker");
  return workerScope;
};

const dispatch = (workerScope: WorkerScope, data: SearchRequest) => {
  workerScope.onmessage?.(new MessageEvent("message", { data }));
};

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

describe("search worker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
    vi.restoreAllMocks();
    vi.doUnmock("../src/lib/record-search");
    vi.doUnmock("../src/lib/local-file-search");
    vi.doUnmock("@unquote/core");
  });

  it("finds matches in text input", async () => {
    const workerScope = await loadWorker();
    dispatch(workerScope, {
      type: "search-text",
      requestId: 1,
      source: {
        kind: "content",
        sourceRevision: 1,
        text: '{"a":"hello"}',
        forcedFormat: "json",
      },
      query: "hello",
      options: defaultOptions,
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    const [response] = workerScope.postMessage.mock.calls[0]!;
    expect(response).toMatchObject({ type: "result", requestId: 1 });
    expect(response.result.total).toBeGreaterThan(0);
    expect(response.result.window.matches.length).toBeGreaterThan(0);
  });

  it("reads only requested records when materializing a later memory-search window", async () => {
    const parsed = parseInput(
      Array.from({ length: 500 }, (_, index) => JSON.stringify({ value: `needle-${index}` })).join(
        "\n",
      ),
      { forcedFormat: "jsonl" },
    );
    let nodeReads = 0;
    for (const record of parsed.records) {
      const node = record.node;
      Object.defineProperty(record, "node", {
        get: () => {
          nodeReads += 1;
          return node;
        },
      });
    }
    // oxlint-disable-next-line anti-slop/no-module-mocking -- Supply instrumented records to verify the worker reuses parsed nodes across searches.
    vi.doMock("@unquote/core", async (importOriginal) => ({
      ...(await importOriginal<typeof import("@unquote/core")>()),
      parseInput: () => parsed,
    }));
    const scope = await loadWorker();
    dispatch(scope, {
      type: "search-text",
      requestId: 1,
      source: { kind: "content", sourceRevision: 1, text: "fixture" },
      query: "needle",
      options: defaultOptions,
    });
    expect(scope.postMessage.mock.calls[0]![0].result.total).toBe(500);
    expect(nodeReads).toBe(500);
    nodeReads = 0;
    dispatch(scope, {
      type: "search-text",
      requestId: 2,
      source: { kind: "cached", sourceRevision: 1 },
      query: "needle",
      options: defaultOptions,
      windowIndexes: Float64Array.from([128]),
    });
    const response = structuredClone(scope.postMessage.mock.calls[1]![0]);
    expect(nodeReads).toBe(1);
    expect(Object.keys(response).sort()).toEqual(["requestId", "type", "window"]);
    expect(response.type).toBe("window");
    expect(response.requestId).toBe(2);
    expect(Object.keys(response.window).sort()).toEqual(["matchIndexes", "matches"]);
    expect(Array.from(response.window.matchIndexes)).toEqual([128]);
    expect(response.window.matches).toMatchObject([{ recordId: "record-129" }]);
  });

  it("reuses parsed records for the same text across queries", async () => {
    const core = await import("@unquote/core");
    const parseSpy = vi.spyOn(core, "parseInput");
    const workerScope = await loadWorker();

    dispatch(workerScope, {
      type: "search-text",
      requestId: 1,
      source: {
        kind: "content",
        sourceRevision: 1,
        text: '{"a":"hello","b":"world"}',
        forcedFormat: "json",
      },
      query: "hello",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    dispatch(workerScope, {
      type: "search-text",
      requestId: 2,
      source: { kind: "cached", sourceRevision: 1 },
      query: "world",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(2));

    expect(parseSpy).toHaveBeenCalledTimes(1);
  });

  it("invalidates matches when new source content arrives", async () => {
    const scope = await loadWorker();
    for (const [revision, text] of [
      [1, '{"value":"needle"}'],
      [2, '{"value":"hay"}'],
    ] as const) {
      dispatch(scope, {
        type: "search-text",
        requestId: revision,
        source: { kind: "content", sourceRevision: revision, text },
        query: "needle",
        options: defaultOptions,
      });
    }
    expect(scope.postMessage.mock.calls[0]![0].result.total).toBe(1);
    expect(scope.postMessage.mock.calls[1]![0].result.total).toBe(0);
  });

  it("rejects a cached revision that was not loaded", async () => {
    const workerScope = await loadWorker();
    dispatch(workerScope, {
      type: "search-text",
      requestId: 1,
      source: { kind: "cached", sourceRevision: 9 },
      query: "hello",
      options: defaultOptions,
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    expect(workerScope.postMessage).toHaveBeenCalledWith({
      type: "error",
      requestId: 1,
      message: "Error",
    });
  });

  it("returns null matches for an invalid regex instead of erroring", async () => {
    const workerScope = await loadWorker();
    dispatch(workerScope, {
      type: "search-text",
      requestId: 1,
      source: {
        kind: "content",
        sourceRevision: 1,
        text: '{"a":"hello"}',
        forcedFormat: "json",
      },
      query: "(",
      options: { ...defaultOptions, syntax: "regex" },
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    expect(workerScope.postMessage).toHaveBeenCalledWith({
      type: "result",
      requestId: 1,
      result: null,
    });
  });

  it("releases the previous memory source when switching to a file", async () => {
    const scope = await loadWorker();
    dispatch(scope, {
      type: "search-text",
      requestId: 1,
      source: { kind: "content", sourceRevision: 1, text: '{"value":"needle"}' },
      query: "needle",
      options: defaultOptions,
    });
    dispatch(scope, {
      type: "search-file",
      requestId: 2,
      sourceRevision: 2,
      file: makeStreamedFile('{"value":"hay"}'),
      query: "needle",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(2));
    dispatch(scope, {
      type: "search-text",
      requestId: 3,
      source: { kind: "cached", sourceRevision: 1 },
      query: "needle",
      options: defaultOptions,
    });
    expect(scope.postMessage.mock.calls[2]![0]).toMatchObject({ type: "error", requestId: 3 });
  });

  it("finds matches in a streamed file", async () => {
    const file = makeStreamedFile('{"a":"hello"}\n{"a":"world"}\n');
    const workerScope = await loadWorker();
    dispatch(workerScope, {
      type: "search-file",
      requestId: 1,
      sourceRevision: 1,
      file,
      query: "world",
      options: defaultOptions,
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    const [response] = workerScope.postMessage.mock.calls[0]!;
    expect(response).toMatchObject({ type: "result", requestId: 1 });
    expect(response.result.window.matches.length).toBeGreaterThan(0);

    dispatch(workerScope, {
      type: "search-file",
      requestId: 2,
      sourceRevision: 1,
      file,
      query: "world",
      options: defaultOptions,
      windowIndexes: Float64Array.from([0]),
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(2));
    const windowResponse = structuredClone(workerScope.postMessage.mock.calls[1]![0]);
    expect(Object.keys(windowResponse).sort()).toEqual(["requestId", "type", "window"]);
    expect(windowResponse.type).toBe("window");
    expect(windowResponse.requestId).toBe(2);
    expect(Object.keys(windowResponse.window).sort()).toEqual(["matchIndexes", "matches"]);
    expect(Array.from(windowResponse.window.matchIndexes)).toEqual([0]);
    expect(windowResponse.window.matches).toMatchObject([{ recordId: "record-2" }]);
  });

  it("reuses file search for windows within one source revision", async () => {
    const result = {
      total: 0,
      matchLineNumbers: new Float64Array(),
      window: { matchIndexes: new Float64Array(), matches: [] },
    };
    const search = vi.fn().mockResolvedValue(result);
    const createLocalFileSearch = vi.fn(() => search);
    // oxlint-disable-next-line anti-slop/no-module-mocking -- Observe worker request delegation and result transfer without duplicating file-search tests.
    vi.doMock("../src/lib/local-file-search", () => ({ createLocalFileSearch }));
    const file = new File(["{}"], "payload.jsonl");
    const workerScope = await loadWorker();

    dispatch(workerScope, {
      type: "search-file",
      requestId: 1,
      sourceRevision: 4,
      file,
      query: "needle",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    dispatch(workerScope, {
      type: "search-file",
      requestId: 2,
      sourceRevision: 4,
      file,
      query: "needle",
      options: defaultOptions,
      windowIndexes: Float64Array.from([128]),
    });
    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(2));

    expect(createLocalFileSearch).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(2);

    dispatch(workerScope, {
      type: "search-file",
      requestId: 3,
      sourceRevision: 5,
      file,
      query: "needle",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(3));
    expect(createLocalFileSearch).toHaveBeenCalledTimes(2);
  });

  it("reports an error instead of empty matches when a file read fails", async () => {
    const file = makeFailingFile();
    const workerScope = await loadWorker();
    dispatch(workerScope, {
      type: "search-file",
      requestId: 1,
      sourceRevision: 1,
      file,
      query: "world",
      options: defaultOptions,
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    const [response] = workerScope.postMessage.mock.calls[0]!;
    expect(response.type).toBe("error");
    expect(response).not.toHaveProperty("result");
  });

  it("keeps error responses free of the input text and query", async () => {
    // oxlint-disable-next-line anti-slop/no-module-mocking -- Inject a search failure to verify the worker never includes source text in errors.
    vi.doMock("../src/lib/record-search", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../src/lib/record-search")>();
      return {
        ...actual,
        searchRecords: () => {
          throw new Error("boom");
        },
      };
    });

    const workerScope = await loadWorker();
    dispatch(workerScope, {
      type: "search-text",
      requestId: 1,
      source: {
        kind: "content",
        sourceRevision: 1,
        text: '{"secret":"leak-me"}',
        forcedFormat: "json",
      },
      query: "leak-me",
      options: defaultOptions,
    });

    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));
    const [response] = workerScope.postMessage.mock.calls[0]!;
    expect(response.type).toBe("error");
    expect(response.message).not.toContain("leak-me");
    expect(response.message).not.toContain("secret");
  });

  it("cooperatively cancels an in-flight file search without discarding sourceCache", async () => {
    const contents = '{"a":"first"}\n{"a":"second"}\n';
    const file = makeStreamedFile(contents);
    const workerScope = await loadWorker();

    // Populate sourceCache with an initial search on revision 1.
    dispatch(workerScope, {
      type: "search-file",
      requestId: 1,
      sourceRevision: 1,
      file,
      query: "second",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(workerScope.postMessage).toHaveBeenCalledTimes(1));

    // Pause the next read so we can cancel it cooperatively while in flight.
    let resolveChunk: ((result: ReadableStreamReadResult<Uint8Array>) => void) | undefined;
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const pausedFile = new File([contents], "paused.jsonl");
    Object.defineProperty(pausedFile, "stream", {
      configurable: true,
      value: () => ({
        getReader: () => ({
          read: () =>
            new Promise<ReadableStreamReadResult<Uint8Array>>((resolve) => {
              resolveChunk = resolve;
            }),
          cancel: cancelSpy,
        }),
      }),
    });

    dispatch(workerScope, {
      type: "search-file",
      requestId: 2,
      sourceRevision: 2,
      file: pausedFile,
      query: "first",
      options: defaultOptions,
    });
    await vi.waitFor(() => expect(resolveChunk).toBeDefined());

    dispatch(workerScope, { type: "cancel", requestId: 2 });
    await vi.waitFor(() => expect(cancelSpy).toHaveBeenCalledOnce());
    resolveChunk?.({ value: undefined, done: true });
    await Promise.resolve();
    await Promise.resolve();

    // Cancelled request never posts a result or error.
    expect(workerScope.postMessage).toHaveBeenCalledTimes(1);
  });

  it("clears retained sourceCache on clear-cache", async () => {
    const scope = await loadWorker();
    dispatch(scope, {
      type: "search-text",
      requestId: 1,
      source: { kind: "content", sourceRevision: 1, text: '{"value":"needle"}' },
      query: "needle",
      options: defaultOptions,
    });
    expect(scope.postMessage).toHaveBeenCalledTimes(1);

    dispatch(scope, { type: "clear-cache" });
    dispatch(scope, {
      type: "search-text",
      requestId: 2,
      source: { kind: "cached", sourceRevision: 1 },
      query: "needle",
      options: defaultOptions,
    });

    expect(scope.postMessage).toHaveBeenLastCalledWith({
      type: "error",
      requestId: 2,
      message: "Error",
    });
  });

  it("seeds the forwarded lineIndex snapshot during search-file", async () => {
    const contents = '{"a":"first"}\n{"a":"second"}\n';
    const file = makeStreamedFile(contents);
    const scope = await loadWorker();

    dispatch(scope, {
      type: "search-file",
      requestId: 1,
      sourceRevision: 1,
      file,
      query: "second",
      options: defaultOptions,
      lineIndex: {
        offsets: Uint32Array.from([0, 14, 29]),
        complete: true,
        unicodeEscapeTracked: true,
        unicodeEscapeLines: null,
      },
    });

    await vi.waitFor(() => expect(scope.postMessage).toHaveBeenCalledTimes(1));
    const [response] = scope.postMessage.mock.calls[0]!;
    expect(response).toMatchObject({ type: "result", requestId: 1 });
    expect(response.result.total).toBe(1);
  });
});
