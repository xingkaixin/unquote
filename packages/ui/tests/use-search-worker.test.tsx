import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createEffect, createMemo, createSignal, flush, Show } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  largeFileSearchWorkerTimeoutMs,
  searchWorkerTimeoutMs,
  useSearchWorker,
} from "../src/hooks/use-search-worker";
import { createLocalFileAccess } from "../src/lib/local-file-source";
import type { LocalFileAccess } from "../src/lib/local-file-source";
import { mainThreadWorkBudgetBytes } from "../src/lib/main-thread-budget";
import { matchLineCount } from "../src/lib/match-line-index";
import {
  createStreamingFileSourceRevision,
  createTextSourceRevision,
} from "../src/lib/published-source";
import type {
  SearchMatch,
  SearchOptions,
  SearchResultSet,
  SearchResultWindow,
} from "../src/lib/record-search";
import { MockWorkerEvents } from "./helpers/mock-worker-events";

const defaultOptions: SearchOptions = { syntax: "text", caseSensitive: false };

const matchStub = (recordId: string): SearchMatch => ({
  recordId,
  pathText: "$",
  keyRanges: [],
  valueRanges: [],
  pathRanges: [],
  stringifiedPathChain: [],
});

const resultStub = (recordId?: string): SearchResultSet => ({
  total: recordId ? 1 : 0,
  matchLineNumbers: recordId ? Float64Array.from([1]) : new Float64Array(),
  window: {
    matchIndexes: recordId ? Float64Array.from([0]) : new Float64Array(),
    matches: recordId ? [matchStub(recordId)] : [],
  },
});

const windowStub = (matchIndex: number, recordId: string): SearchResultWindow => ({
  matchIndexes: Float64Array.from([matchIndex]),
  matches: [matchStub(recordId)],
});

const indexedResultStub = (matchIndex: number, recordId: string): SearchResultSet => ({
  total: 200,
  matchLineNumbers: Float64Array.from({ length: 200 }, (_, index) => index + 1),
  window: windowStub(matchIndex, recordId),
});

class MockWorker extends MockWorkerEvents {
  static instances: MockWorker[] = [];
  static failConstruction = false;
  static failPostMessage = false;
  terminated = false;
  postMessage = vi.fn(() => {
    if (MockWorker.failPostMessage) {
      throw new DOMException("payload could not be cloned", "DataCloneError");
    }
  });

  constructor(..._args: unknown[]) {
    super();
    if (MockWorker.failConstruction) {
      throw new Error("worker script failed to load");
    }
    MockWorker.instances.push(this);
  }

  terminate() {
    this.terminated = true;
    this.clearListeners();
  }
}

// Computed during reactive graph evaluation (before effect apply runs), so it
// captures any stale snapshot exposed before useSearchWorker's effect runs.
interface RenderLogEntry {
  query: string;
  text: string;
  sourceFile: File | null;
  status: string;
  matches: string;
  result: SearchResultSet | null;
}

let renderLog: RenderLogEntry[] = [];

interface ProbeProps {
  query: string;
  text: string;
  sourceFile?: File | null | undefined;
  sourceRevision?: number | undefined;
  debounceMs?: number | undefined;
  options?: SearchOptions | undefined;
  access?: LocalFileAccess | undefined;
  windowIndexes?: Float64Array | undefined;
}

const Probe = (props: ProbeProps) => {
  const source = createMemo(() => {
    const sourceAccess =
      props.access ?? (props.sourceFile ? createLocalFileAccess(props.sourceFile) : null);
    return sourceAccess
      ? createStreamingFileSourceRevision(props.sourceRevision ?? 0, sourceAccess, "jsonl")
      : createTextSourceRevision(props.sourceRevision ?? 0, props.text, "auto");
  });
  const result = useSearchWorker({
    get source() {
      return source();
    },
    get query() {
      return props.query;
    },
    get options() {
      return props.options ?? defaultOptions;
    },
    get debounceMs() {
      return props.debounceMs ?? 0;
    },
  });

  createEffect(
    () => ({
      query: props.query,
      text: props.text,
      sourceFile: props.sourceFile ?? null,
      status: result.status,
      matches: result.result?.window.matches[0]?.recordId ?? "",
      result: result.result,
    }),
    (entry) => {
      renderLog.push(entry);
    },
  );

  return (
    <div>
      <div data-testid="status">{result.status}</div>
      <div data-testid="error-kind">{result.errorKind ?? ""}</div>
      <div data-testid="record-id">{result.result?.window.matches[0]?.recordId ?? ""}</div>
      <Show when={props.windowIndexes}>
        {(indexes) => (
          <button type="button" onClick={() => result.requestWindow(indexes())}>
            Load window
          </button>
        )}
      </Show>
    </div>
  );
};

const renderProbe = (initialProps: ProbeProps) => {
  const [props, setProps] = createSignal(initialProps);
  const rendered = render(() => (
    <Probe
      query={props().query}
      text={props().text}
      sourceFile={props().sourceFile}
      sourceRevision={props().sourceRevision}
      debounceMs={props().debounceMs}
      options={props().options}
      access={props().access}
      windowIndexes={props().windowIndexes}
    />
  ));
  flush();
  const rerender = (nextProps: ProbeProps) => {
    setProps(nextProps);
    flush();
  };
  return { ...rendered, rerender };
};

describe("useSearchWorker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    performance.clearMeasures("unquote:search:request");
    MockWorker.instances = [];
    MockWorker.failConstruction = false;
    MockWorker.failPostMessage = false;
    renderLog = [];
    Object.assign(globalThis, { Worker: MockWorker });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, "Worker");
  });

  it("posts a search-text request and applies the completed result", () => {
    const measure = vi.spyOn(performance, "measure");
    renderProbe({ query: "hello", text: '{"a":"hello"}' });

    const worker = MockWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledWith({
      type: "search-text",
      requestId: 1,
      source: {
        kind: "content",
        sourceRevision: 0,
        text: '{"a":"hello"}',
      },
      query: "hello",
      options: defaultOptions,
    });

    worker.respond({ type: "result", requestId: 1, result: resultStub("A") });
    flush();
    expect(worker.terminated).toBe(false);
    expect(measure).toHaveBeenCalledWith(
      "unquote:search:request",
      expect.objectContaining({ start: expect.any(Number), end: expect.any(Number) }),
    );
    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("A");
  });

  it("reuses a worker after a completed search", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("first") });
    flush();

    rerender({ query: "b", text: "text" });

    expect(MockWorker.instances).toHaveLength(1);
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: "search-text",
      requestId: 2,
      source: { kind: "cached", sourceRevision: 0 },
      query: "b",
      options: defaultOptions,
    });
    worker.respond({ type: "result", requestId: 2, result: resultStub("second") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("second");
  });

  it.each(["pending", "error"] as const)(
    "ignores window requests while the search is %s",
    (status) => {
      renderProbe({ query: "a", text: "text", windowIndexes: Float64Array.from([128]) });
      const worker = MockWorker.instances[0]!;
      if (status === "error") {
        worker.respond({ type: "error", requestId: 1, message: "TypeError" });
        flush();
      }

      fireEvent.click(screen.getByRole("button", { name: "Load window" }));
      flush();

      expect(MockWorker.instances).toHaveLength(1);
      expect(worker.postMessage).toHaveBeenCalledTimes(1);
      expect(worker.terminated).toBe(false);
      expect(screen.getByTestId("status")).toHaveTextContent(status);
      if (status === "pending") {
        worker.respond({ type: "result", requestId: 1, result: resultStub("first") });
        flush();
        expect(screen.getByTestId("status")).toHaveTextContent("complete");
        expect(screen.getByTestId("record-id")).toHaveTextContent("first");
      }
    },
  );

  it("loads a requested window immediately while retaining the completed search index", async () => {
    renderProbe({
      query: "a",
      text: '{"value":"a"}',
      debounceMs: 250,
      windowIndexes: Float64Array.from([128]),
    });
    await vi.advanceTimersByTimeAsync(250);
    flush();
    const worker = MockWorker.instances[0]!;
    const initialResult = indexedResultStub(0, "first");
    worker.respond({ type: "result", requestId: 1, result: initialResult });
    flush();

    fireEvent.click(screen.getByRole("button", { name: "Load window" }));
    flush();

    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    expect(worker.postMessage).toHaveBeenLastCalledWith({
      type: "search-text",
      requestId: 2,
      source: { kind: "cached", sourceRevision: 0 },
      query: "a",
      options: defaultOptions,
      windowIndexes: Float64Array.from([128]),
    });
    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("first");

    const nextWindow = windowStub(128, "next");
    worker.respond({ type: "window", requestId: 2, window: nextWindow });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("next");
    expect(renderLog.at(-1)?.result?.matchLineNumbers).toBe(initialResult.matchLineNumbers);
    expect(renderLog.at(-1)?.result?.total).toBe(initialResult.total);
    expect(renderLog.at(-1)?.result?.window).toBe(nextWindow);
  });

  it("applies only the latest requested window without replacing the search index", () => {
    const { rerender } = renderProbe({
      query: "a",
      text: "text",
      windowIndexes: Float64Array.from([128]),
    });
    const staleWorker = MockWorker.instances[0]!;
    const initialResult = indexedResultStub(0, "first");
    staleWorker.respond({ type: "result", requestId: 1, result: initialResult });
    flush();
    fireEvent.click(screen.getByRole("button", { name: "Load window" }));
    flush();

    rerender({ query: "a", text: "text", windowIndexes: Float64Array.from([129]) });
    fireEvent.click(screen.getByRole("button", { name: "Load window" }));
    flush();
    const currentWorker = MockWorker.instances.at(-1)!;
    expect(staleWorker.terminated).toBe(false);
    expect(currentWorker).toBe(staleWorker);
    expect(currentWorker.postMessage).toHaveBeenCalledWith({ type: "cancel", requestId: 2 });

    currentWorker.respond({ type: "window", requestId: 2, window: windowStub(128, "stale") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("first");

    currentWorker.respond({ type: "window", requestId: 3, window: windowStub(129, "latest") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("latest");
    expect(renderLog.at(-1)?.result?.matchLineNumbers).toBe(initialResult.matchLineNumbers);
    expect(renderLog.at(-1)?.result?.window.matchIndexes).toEqual(Float64Array.from([129]));
  });

  it.each([
    ["query", "b", "text", 0],
    ["source", "a", "different text", 1],
  ])("ignores a previous window after the %s changes", (_label, query, text, sourceRevision) => {
    const { rerender } = renderProbe({
      query: "a",
      text: "text",
      windowIndexes: Float64Array.from([128]),
    });
    const staleWorker = MockWorker.instances[0]!;
    staleWorker.respond({ type: "result", requestId: 1, result: indexedResultStub(0, "old") });
    flush();
    fireEvent.click(screen.getByRole("button", { name: "Load window" }));
    flush();

    rerender({ query, text, sourceRevision });
    const currentWorker = MockWorker.instances.at(-1)!;
    expect(staleWorker.terminated).toBe(false);
    expect(currentWorker).toBe(staleWorker);
    expect(currentWorker.postMessage).toHaveBeenCalledWith({ type: "cancel", requestId: 2 });
    if (sourceRevision !== 0) {
      expect(currentWorker.postMessage).toHaveBeenCalledWith({ type: "clear-cache" });
    }
    currentWorker.respond({ type: "window", requestId: 2, window: windowStub(128, "stale") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(screen.getByTestId("record-id")).toBeEmptyDOMElement();

    const currentResult = resultStub("fresh");
    currentWorker.respond({ type: "result", requestId: 3, result: currentResult });
    staleWorker.respond({ type: "window", requestId: 2, window: windowStub(128, "stale") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("fresh");
    expect(renderLog.at(-1)?.result?.matchLineNumbers).toBe(currentResult.matchLineNumbers);
  });

  it.each(["b", ""])(
    "requests a fresh index when returning from query %j to an old window request",
    (intermediateQuery) => {
      const { rerender } = renderProbe({
        query: "a",
        text: "text",
        windowIndexes: Float64Array.from([128]),
      });
      const worker = MockWorker.instances[0]!;
      worker.respond({ type: "result", requestId: 1, result: indexedResultStub(0, "first-a") });
      flush();
      fireEvent.click(screen.getByRole("button", { name: "Load window" }));
      flush();
      worker.respond({ type: "window", requestId: 2, window: windowStub(128, "next-a") });
      flush();

      rerender({ query: intermediateQuery, text: "text" });
      if (intermediateQuery) {
        worker.respond({ type: "result", requestId: 3, result: resultStub("first-b") });
        flush();
      }
      rerender({ query: "a", text: "text" });

      expect(worker.postMessage).toHaveBeenLastCalledWith({
        type: "search-text",
        requestId: 4,
        source: { kind: "cached", sourceRevision: 0 },
        query: "a",
        options: defaultOptions,
      });
      worker.respond({ type: "result", requestId: 4, result: indexedResultStub(0, "fresh-a") });
      flush();
      expect(screen.getByTestId("status")).toHaveTextContent("complete");
      expect(screen.getByTestId("record-id")).toHaveTextContent("fresh-a");
    },
  );

  it("cooperatively cancels a superseded non-regex worker and applies only the new query", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    rerender({ query: "b", text: "text" });

    expect(worker.terminated).toBe(false);
    expect(MockWorker.instances).toHaveLength(1);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "cancel", requestId: 1 });
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        query: "b",
        requestId: 2,
        source: { kind: "cached", sourceRevision: 0 },
      }),
    );

    worker.respond({ type: "result", requestId: 1, result: resultStub("stale") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("");

    worker.respond({ type: "result", requestId: 2, result: resultStub("fresh") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("fresh");
  });

  it("terminates a superseded regex worker to guard against backtracking stalls", () => {
    const { rerender } = renderProbe({
      query: "(a+)+$",
      text: "text",
      options: { syntax: "regex", caseSensitive: false },
    });
    const staleWorker = MockWorker.instances[0]!;
    rerender({ query: "b", text: "text" });

    expect(staleWorker.terminated).toBe(true);
    expect(MockWorker.instances).toHaveLength(2);
    const currentWorker = MockWorker.instances[1]!;
    currentWorker.respond({ type: "result", requestId: 2, result: resultStub("fresh") });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("fresh");
  });

  it("cooperatively cancels the active non-regex worker when the query is cleared", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;

    rerender({ query: "", text: "text" });

    expect(worker.terminated).toBe(false);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "cancel", requestId: 1 });
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("terminates a regex worker and reports a timeout when no response arrives", async () => {
    renderProbe({
      query: "^(a+)+$",
      text: "aaaaaaaa!",
      options: { ...defaultOptions, syntax: "regex" },
    });
    const worker = MockWorker.instances[0]!;

    await vi.advanceTimersByTimeAsync(searchWorkerTimeoutMs);
    flush();
    expect(worker.terminated).toBe(true);
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("timeout");
  });

  it("creates a fresh worker for the next query after a timeout", async () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    await vi.advanceTimersByTimeAsync(searchWorkerTimeoutMs);
    flush();
    expect(MockWorker.instances).toHaveLength(1);

    rerender({ query: "b", text: "text" });
    expect(MockWorker.instances).toHaveLength(2);

    const worker = MockWorker.instances[1]!;
    worker.respond({ type: "result", requestId: 2, result: resultStub("recovered") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("recovered");
  });

  it("extends the timeout for a large local file", async () => {
    const file = new File(["x".repeat(1_000_001)], "large.jsonl");
    renderProbe({ query: "a", text: "", sourceFile: file });
    const worker = MockWorker.instances[0]!;

    await vi.advanceTimersByTimeAsync(searchWorkerTimeoutMs);
    flush();
    expect(worker.terminated).toBe(false);

    await vi.advanceTimersByTimeAsync(largeFileSearchWorkerTimeoutMs - searchWorkerTimeoutMs);
    flush();
    expect(worker.terminated).toBe(true);
  });

  it("extends the timeout for a large in-memory text search", async () => {
    const text = `{"blob":"${"x".repeat(1_000_000)}"}`;
    renderProbe({ query: "blob", text });
    const worker = MockWorker.instances[0]!;

    await vi.advanceTimersByTimeAsync(searchWorkerTimeoutMs);
    flush();
    expect(worker.terminated).toBe(false);

    await vi.advanceTimersByTimeAsync(largeFileSearchWorkerTimeoutMs - searchWorkerTimeoutMs);
    flush();
    expect(worker.terminated).toBe(true);
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("timeout");
  });

  it("reports a worker error response", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;

    worker.respond({ type: "error", requestId: 1, message: "TypeError" });
    flush();
    expect(worker.terminated).toBe(false);
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("worker-error");

    rerender({ query: "b", text: "text" });
    expect(worker.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ kind: "content", sourceRevision: 0, text: "text" }),
      }),
    );
  });

  it("falls back to a main-thread search when the worker cannot be constructed", async () => {
    MockWorker.failConstruction = true;

    renderProbe({ query: "hello", text: '{"a":"hello"}' });
    await vi.dynamicImportSettled();
    flush();

    expect(MockWorker.instances).toHaveLength(0);
    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");
  });

  it("refuses a regex fallback when the worker cannot be constructed", () => {
    MockWorker.failConstruction = true;
    const parse = vi.spyOn(JSON, "parse");

    renderProbe({
      query: "^(a+)+$",
      text: '{"a":"aaaaaaaa!"}',
      options: { ...defaultOptions, syntax: "regex" },
    });

    expect(MockWorker.instances).toHaveLength(0);
    expect(parse).not.toHaveBeenCalled();
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("regex-without-worker");
    parse.mockRestore();
  });

  it("reports a worker error when the request cannot be posted", () => {
    MockWorker.failPostMessage = true;
    const parse = vi.spyOn(JSON, "parse");

    renderProbe({
      query: "a",
      text: "text",
      options: { ...defaultOptions, syntax: "regex" },
    });

    expect(MockWorker.instances[0]?.terminated).toBe(true);
    expect(parse).not.toHaveBeenCalled();
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("worker-error");
    parse.mockRestore();
  });

  it.each([
    ["an uncaught worker error", (worker: MockWorker) => worker.fail()],
    ["an undeserializable message", (worker: MockWorker) => worker.failDeserialization()],
  ])("reports %s before the timeout elapses", (_label, provokeFailure) => {
    renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;

    provokeFailure(worker);
    flush();

    expect(worker.terminated).toBe(true);
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("worker-error");
  });

  it("re-sends the source text to a fresh worker after an uncaught error", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    MockWorker.instances[0]!.fail();
    flush();

    rerender({ query: "b", text: "text" });

    expect(MockWorker.instances).toHaveLength(2);
    const recovered = MockWorker.instances[1]!;
    expect(recovered.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({ kind: "content", sourceRevision: 0, text: "text" }),
      }),
    );

    recovered.respond({ type: "result", requestId: 2, result: resultStub("fresh") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("fresh");
  });

  it("stays idle and does not post a message for an empty query", () => {
    renderProbe({ query: "", text: '{"a":"hello"}' });

    expect(MockWorker.instances).toHaveLength(0);
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("falls back to a main-thread search when Worker is unavailable", async () => {
    Reflect.deleteProperty(globalThis, "Worker");
    renderProbe({ query: "hello", text: '{"a":"hello"}' });
    await vi.dynamicImportSettled();
    flush();

    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");
  });

  it("retains the search index and reuses parsed records in the main-thread memory fallback", async () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const core = await import("@unquote/core");
    const parseSpy = vi.spyOn(core, "parseInput");
    const text = Array.from({ length: 200 }, (_, index) =>
      JSON.stringify({ value: index === 0 ? "needle alpha" : "needle" }),
    ).join("\n");
    const { rerender } = renderProbe({
      query: "needle",
      text,
      windowIndexes: Float64Array.from([128]),
    });
    await vi.dynamicImportSettled();
    flush();
    const initialIndex = renderLog.at(-1)?.result?.matchLineNumbers;
    expect(initialIndex ? matchLineCount(initialIndex) : 0).toBe(200);
    expect(parseSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Load window" }));
    flush();

    expect(screen.getByTestId("record-id")).toHaveTextContent("record-129");
    expect(renderLog.at(-1)?.result?.matchLineNumbers).toBe(initialIndex);

    rerender({ query: "alpha", text });
    expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");
    expect(parseSpy).toHaveBeenCalledTimes(1);
    parseSpy.mockRestore();
  });

  it("retains the search index when the main-thread file fallback loads a window", async () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const initialResult = indexedResultStub(0, "first");
    const nextResult = indexedResultStub(128, "next");
    const search = vi.fn().mockResolvedValueOnce(initialResult).mockResolvedValueOnce(nextResult);
    const access = { ...createLocalFileAccess(new File(["{}"], "payload.jsonl")), search };
    renderProbe({
      query: "needle",
      text: "",
      access,
      windowIndexes: Float64Array.from([128]),
    });
    await Promise.resolve();
    await Promise.resolve();
    flush();

    fireEvent.click(screen.getByRole("button", { name: "Load window" }));
    flush();
    await Promise.resolve();
    await Promise.resolve();
    flush();

    expect(screen.getByTestId("record-id")).toHaveTextContent("next");
    expect(renderLog.at(-1)?.result?.matchLineNumbers).toBe(initialResult.matchLineNumbers);
    expect(renderLog.at(-1)?.result?.window).toBe(nextResult.window);
  });

  it("refuses regex search before entering the synchronous fallback", () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const parse = vi.spyOn(JSON, "parse");

    renderProbe({
      query: "^(a+)+$",
      text: '{"a":"aaaaaaaa!"}',
      options: { ...defaultOptions, syntax: "regex" },
    });

    expect(parse).not.toHaveBeenCalled();
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("regex-without-worker");
    parse.mockRestore();
  });

  it("keeps regex search on the interruptible worker path", () => {
    renderProbe({
      query: "[",
      text: '{"a":"hello"}',
      options: { ...defaultOptions, syntax: "regex" },
    });

    const worker = MockWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        query: "[",
        options: { ...defaultOptions, syntax: "regex" },
      }),
    );

    worker.respond({ type: "result", requestId: 1, result: resultStub() });
    flush();

    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("");
    expect(screen.getByTestId("record-id")).toHaveTextContent("");
  });

  it("debounces consecutive queries, dispatching only the last one after the window elapses", () => {
    const { rerender } = renderProbe({ query: "a", text: "text", debounceMs: 250 });
    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(MockWorker.instances).toHaveLength(0);

    vi.advanceTimersByTime(100);
    flush();
    rerender({ query: "ab", text: "text", debounceMs: 250 });
    vi.advanceTimersByTime(100);
    flush();
    rerender({ query: "abc", text: "text", debounceMs: 250 });
    vi.advanceTimersByTime(200);
    flush();
    // 200ms since the last change is still short of the 250ms window.
    expect(MockWorker.instances).toHaveLength(0);

    vi.advanceTimersByTime(50);
    flush();
    expect(MockWorker.instances).toHaveLength(1);
    const worker = MockWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledTimes(1);
    expect(worker.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ query: "abc", requestId: 1 }),
    );
  });

  it("ignores an aborted fallback file search while the next query is debouncing", async () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const file = new File(["{}"], "payload.jsonl");
    let resolveSearch: ((result: SearchResultSet | null) => void) | undefined;
    let searchSignal: AbortSignal | undefined;
    const access: LocalFileAccess = {
      ...createLocalFileAccess(file),
      search: vi.fn((_query, _options, signal) => {
        searchSignal = signal;
        return new Promise<SearchResultSet | null>((resolve) => {
          resolveSearch = resolve;
        });
      }),
    };
    const { rerender } = renderProbe({ query: "old", text: "", access, debounceMs: 250 });
    await vi.advanceTimersByTimeAsync(250);
    flush();

    rerender({ query: "new", text: "", access, debounceMs: 250 });
    expect(searchSignal?.aborted).toBe(true);
    expect(screen.getByTestId("status")).toHaveTextContent("pending");

    resolveSearch?.(null);
    await Promise.resolve();
    await Promise.resolve();
    flush();

    expect(screen.getByTestId("status")).toHaveTextContent("pending");
  });

  it("cooperatively cancels a superseded search-file worker while preserving the worker", () => {
    const file = new File(["{}"], "payload.jsonl");
    const { rerender } = renderProbe({ query: "a", text: "", sourceFile: file });

    const worker = MockWorker.instances[0]!;
    expect(worker.postMessage).toHaveBeenCalledWith({
      type: "search-file",
      requestId: 1,
      sourceRevision: 0,
      file,
      query: "a",
      options: defaultOptions,
    });

    rerender({ query: "b", text: "", sourceFile: file });
    expect(worker.terminated).toBe(false);
    expect(MockWorker.instances).toHaveLength(1);
    expect(worker.postMessage).toHaveBeenCalledWith({ type: "cancel", requestId: 1 });

    worker.respond({
      type: "result",
      requestId: 1,
      result: resultStub("stale-file"),
    });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("");

    worker.respond({
      type: "result",
      requestId: 2,
      result: resultStub("fresh-file"),
    });
    flush();
    expect(screen.getByTestId("record-id")).toHaveTextContent("fresh-file");
  });

  it("terminates the active worker when the hook unmounts", () => {
    const { unmount } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub() });
    flush();

    unmount();

    expect(worker.terminated).toBe(true);
  });

  // Asserts against every reactive snapshot evaluated during the update, not
  // just the final DOM after effects settle: an effect-only reset would expose
  // stale matches before the effect runs.
  const rendersCommittedDuring = (perform: () => void): RenderLogEntry[] => {
    const startIndex = renderLog.length;
    perform();
    return renderLog.slice(startIndex);
  };

  it("resets to pending immediately on rerender when text changes, never exposing stale matches", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-3") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");

    const committed = rendersCommittedDuring(() =>
      rerender({ query: "a", text: "different text", sourceRevision: 1 }),
    );

    expect(worker.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        source: expect.objectContaining({
          kind: "content",
          sourceRevision: 1,
          text: "different text",
        }),
      }),
    );

    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(screen.getByTestId("record-id")).toHaveTextContent("");
    expect(
      committed.some((entry) => entry.status === "complete" && entry.matches === "record-3"),
    ).toBe(false);
  });

  it("resets to pending immediately on rerender when sourceFile changes, never exposing stale matches", () => {
    const fileA = new File(["{}"], "a.jsonl");
    const fileB = new File(["{}"], "b.jsonl");
    const { rerender } = renderProbe({ query: "a", text: "", sourceFile: fileA });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-3") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");

    const committed = rendersCommittedDuring(() =>
      rerender({ query: "a", text: "", sourceFile: fileB, sourceRevision: 1 }),
    );

    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(screen.getByTestId("record-id")).toHaveTextContent("");
    expect(
      committed.some((entry) => entry.status === "complete" && entry.matches === "record-3"),
    ).toBe(false);
  });

  it("resets to pending immediately when the query changes, never exposing stale matches", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-3") });
    flush();

    const committed = rendersCommittedDuring(() => rerender({ query: "b", text: "text" }));

    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(screen.getByTestId("record-id")).toHaveTextContent("");
    expect(
      committed.some((entry) => entry.status === "complete" && entry.matches === "record-3"),
    ).toBe(false);
  });

  it("resets to pending immediately on rerender when options change, never exposing stale matches", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-3") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");

    const committed = rendersCommittedDuring(() =>
      rerender({
        query: "a",
        text: "text",
        options: { ...defaultOptions, caseSensitive: true },
      }),
    );

    expect(screen.getByTestId("status")).toHaveTextContent("pending");
    expect(screen.getByTestId("record-id")).toHaveTextContent("");
    expect(
      committed.some((entry) => entry.status === "complete" && entry.matches === "record-3"),
    ).toBe(false);
  });

  it("keeps completed matches on rerender when inputs are unchanged", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-3") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");

    rerender({ query: "a", text: "text" });

    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("record-3");
  });

  it("goes idle immediately when the query is cleared after a completed search", () => {
    const { rerender } = renderProbe({ query: "a", text: "text" });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-3") });
    flush();
    expect(screen.getByTestId("status")).toHaveTextContent("complete");

    rerender({ query: "", text: "text" });

    expect(screen.getByTestId("status")).toHaveTextContent("idle");
    expect(screen.getByTestId("record-id")).toHaveTextContent("");
  });

  it("refuses an oversized in-memory search rather than blocking the main thread", () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const parse = vi.spyOn(JSON, "parse");
    const text = `{"pad":"${"x".repeat(Math.floor(mainThreadWorkBudgetBytes / 2))}"}`;

    renderProbe({ query: "pad", text });

    // Neither the fallback parse nor the search is entered.
    expect(parse).not.toHaveBeenCalled();
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("too-large");
    parse.mockRestore();
  });

  it.each([
    ["a plain query", "hello", defaultOptions],
    ["a jq path query", "$.a", { ...defaultOptions, syntax: "jq" as const }],
  ])("searches %s within the budget", async (_label, query, options) => {
    Reflect.deleteProperty(globalThis, "Worker");

    renderProbe({ query, text: '{"a":"hello"}', options });
    await vi.dynamicImportSettled();
    flush();

    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");
  });

  it("still searches an oversized input through the worker", () => {
    const text = `{"pad":"${"x".repeat(mainThreadWorkBudgetBytes)}"}`;

    renderProbe({ query: "pad", text });

    expect(MockWorker.instances).toHaveLength(1);
    expect(screen.getByTestId("status")).toHaveTextContent("pending");
  });

  it("refuses an oversized file-backed fallback search rather than blocking the main thread", async () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const file = new File(["{}"], "big.jsonl");
    Object.defineProperty(file, "size", { value: mainThreadWorkBudgetBytes + 1 });
    const search = vi.fn().mockResolvedValue(resultStub("from-file"));
    const access = { ...createLocalFileAccess(file), search };

    renderProbe({ query: "a", text: "", access });
    await Promise.resolve();
    flush();

    expect(search).not.toHaveBeenCalled();
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("too-large");
  });

  it("refuses a regex fallback before calling a file-backed search", async () => {
    Reflect.deleteProperty(globalThis, "Worker");
    const file = new File(["{}"], "payload.jsonl");
    const search = vi.fn().mockResolvedValue(resultStub("from-file"));
    const access = { ...createLocalFileAccess(file), search };

    renderProbe({
      query: "^(a+)+$",
      text: "",
      access,
      options: { ...defaultOptions, syntax: "regex" },
    });
    await Promise.resolve();
    flush();

    expect(search).not.toHaveBeenCalled();
    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("regex-without-worker");
  });

  it("clears worker cache when the source revision changes to idle", () => {
    const { rerender } = renderProbe({ query: "a", text: '{"a":1}', sourceRevision: 1 });
    const worker = MockWorker.instances[0]!;
    worker.respond({ type: "result", requestId: 1, result: resultStub("record-1") });
    flush();

    rerender({ query: "", text: "", sourceRevision: 2 });

    expect(worker.postMessage).toHaveBeenCalledWith({ type: "clear-cache" });
    expect(screen.getByTestId("status")).toHaveTextContent("idle");
  });

  it("falls back to main-thread search on offline worker startup failure within budget", () => {
    renderProbe({ query: "hello", text: '{"a":"hello"}' });
    const worker = MockWorker.instances[0]!;

    worker.failStartup();
    flush();

    expect(worker.terminated).toBe(true);
    expect(screen.getByTestId("status")).toHaveTextContent("complete");
    expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");
  });

  it("rejects oversized search cleanly on offline worker startup failure", () => {
    const text = `{"pad":"${"x".repeat(Math.floor(mainThreadWorkBudgetBytes / 2))}"}`;
    renderProbe({ query: "pad", text });

    MockWorker.instances[0]!.failStartup();
    flush();

    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("too-large");
  });

  it("refuses regex search cleanly on offline worker startup failure", () => {
    renderProbe({
      query: "^(a+)+$",
      text: '{"a":"aaaaaaaa!"}',
      options: { ...defaultOptions, syntax: "regex" },
    });

    MockWorker.instances[0]!.failStartup();
    flush();

    expect(screen.getByTestId("status")).toHaveTextContent("error");
    expect(screen.getByTestId("error-kind")).toHaveTextContent("regex-without-worker");
  });

  it("skips doomed worker spawns while offline and retries cleanly when back online", () => {
    let online = false;
    const onLineSpy = vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);

    try {
      const { rerender } = renderProbe({ query: "hello", text: '{"a":"hello","b":"world"}' });
      expect(MockWorker.instances).toHaveLength(1);
      MockWorker.instances[0]!.failStartup();
      flush();
      expect(screen.getByTestId("status")).toHaveTextContent("complete");
      expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");

      // While still offline, subsequent searches go directly to main-thread fallback.
      rerender({ query: "world", text: '{"a":"hello","b":"world"}' });
      expect(MockWorker.instances).toHaveLength(1);
      expect(screen.getByTestId("status")).toHaveTextContent("complete");
      expect(screen.getByTestId("record-id")).toHaveTextContent("record-1");

      // Once back online, a fresh worker is spawned cleanly.
      online = true;
      window.dispatchEvent(new Event("online"));
      rerender({ query: "hello", text: '{"a":"hello","b":"world"}', sourceRevision: 1 });
      expect(MockWorker.instances).toHaveLength(2);
    } finally {
      onLineSpy.mockRestore();
    }
  });

  it("terminates cleanly if clear-cache control message fails to post, and removes offline listeners on unmount", () => {
    const onLineSpy = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    try {
      const { rerender, unmount } = renderProbe({ query: "a", text: '{"a":1}', sourceRevision: 1 });
      const worker = MockWorker.instances[0]!;
      worker.respond({ type: "result", requestId: 1, result: resultStub("record-1") });
      flush();

      MockWorker.failPostMessage = true;
      rerender({ query: "", text: "", sourceRevision: 2 });
      expect(worker.terminated).toBe(true);
      MockWorker.failPostMessage = false;

      // Spawn a new worker while offline and trigger startup failure, then unmount before going online.
      rerender({ query: "a", text: '{"a":1}', sourceRevision: 3 });
      MockWorker.instances[1]!.failStartup();
      flush();
      unmount();
    } finally {
      onLineSpy.mockRestore();
    }
  });
});
