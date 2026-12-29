import { cleanup, renderHook, waitFor } from "@solidjs/testing-library";
import type { ParseResult } from "@unquote/core";
import { parseInput } from "@unquote/core";
import { createMemo, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memorySearchDebounceMs, useQueryInteraction } from "../src/hooks/use-query-interaction";
import { createTextSourceRevision } from "../src/lib/published-source";
import type { SourceRevision } from "../src/lib/source-revision";

const source = '{"payload":"needle"}\n{"payload":"needle"}';

const result = parseInput(source, { forcedFormat: "jsonl" });

const createSource = (text: string, revision = 0) =>
  createTextSourceRevision(revision, text, "jsonl");

const renderQuery = () =>
  renderHook(() =>
    useQueryInteraction({
      source: createSource(source),
      resultRevision: 0,
      result,
      translateError: (reason) => reason,
    }),
  );

interface RevisionedQueryProps {
  sourceRevision: SourceRevision;
  parseResult: ParseResult;
}

const renderRevisionedQuery = (initialProps: RevisionedQueryProps) => {
  const [props, setProps] = createSignal(initialProps);
  const rendered = renderHook(() => {
    const currentSource = createMemo(() => createSource(source, props().sourceRevision));
    return useQueryInteraction({
      get source() {
        return currentSource();
      },
      get resultRevision() {
        return props().sourceRevision;
      },
      get result() {
        return props().parseResult;
      },
      translateError: (reason) => reason,
    });
  });
  const rerender = (nextProps: RevisionedQueryProps) => {
    setProps(nextProps);
    flush();
  };
  return { ...rendered, rerender };
};

describe("useQueryInteraction", () => {
  beforeEach(() => {
    Reflect.deleteProperty(globalThis, "Worker");
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, "Worker");
  });

  it("debounces in-memory searches", async () => {
    vi.useFakeTimers();
    const { result: query } = renderQuery();

    query.intent.changeToolbarQuery("needle");
    flush();
    expect(query.snapshot.searchStatus).toBe("pending");

    await vi.advanceTimersByTimeAsync(memorySearchDebounceMs - 1);
    flush();
    expect(query.snapshot.searchStatus).toBe("pending");

    await vi.advanceTimersByTimeAsync(1);
    await vi.dynamicImportSettled();
    flush();
    expect(query.snapshot.searchStatus).toBe("complete");
  });

  it("runs a submitted search without waiting for the debounce", async () => {
    vi.useFakeTimers();
    const { result: query } = renderQuery();

    query.intent.changeToolbarQuery("needle");
    flush();
    query.intent.submitToolbarQuery("needle");
    flush();
    await vi.advanceTimersByTimeAsync(0);
    await vi.dynamicImportSettled();
    flush();
    expect(query.snapshot.searchStatus).toBe("complete");

    query.intent.searchFromCommand("payload");
    flush();
    await vi.advanceTimersByTimeAsync(0);
    await vi.dynamicImportSettled();
    flush();
    expect(query.snapshot.searchStatus).toBe("complete");
  });

  it("owns search results, filtering, and match navigation behind its interface", async () => {
    const { result: query } = renderQuery();

    query.intent.searchFromCommand("needle");
    flush();

    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));
    expect(query.snapshot).toMatchObject({
      mode: "search",
      recordFilter: "matches",
      matchCount: 2,
      currentMatchIndex: 0,
      activeSearchMatch: {
        recordId: "record-1",
        pathText: "$.payload",
      },
    });
    expect(query.snapshot.visibleRecords).toHaveLength(2);
    const firstRequestId = query.navigation?.requestId;

    query.intent.nextResult();
    flush();
    expect(query.snapshot.currentMatchIndex).toBe(1);
    expect(query.navigation).toEqual({
      requestId: expect.any(Number),
      target: {
        sourceRevision: 0,
        kind: "search",
        recordId: "record-2",
        pathText: "$.payload",
      },
    });
    expect(query.navigation!.requestId).toBeGreaterThan(firstRequestId!);
    expect(query.snapshot.activeSearchMatch).toMatchObject({
      recordId: "record-2",
      pathText: "$.payload",
    });
  });

  it("updates record derivations from immutable parser snapshots", () => {
    const firstResult = parseInput('{"message":"first"}', { forcedFormat: "jsonl" });
    const nextResult = parseInput('{"message":"first"}\n{"message":"second"}', {
      forcedFormat: "jsonl",
    });
    const [parseResult, setParseResult] = createSignal(firstResult);
    const { result: query } = renderHook(() =>
      useQueryInteraction({
        source: createSource(""),
        resultRevision: 0,
        get result() {
          return parseResult();
        },
        translateError: (reason) => reason,
      }),
    );

    expect(query.snapshot.visibleRecords).toHaveLength(1);
    expect(query.snapshot.recordsById.size).toBe(1);
    expect(query.snapshot.fileOverview.total).toBe(1);

    setParseResult(nextResult);
    flush();

    expect(query.snapshot.visibleRecords).toHaveLength(2);
    expect(query.snapshot.recordsById.size).toBe(2);
    expect(query.snapshot.fileOverview.total).toBe(2);
  });

  it("keeps a clear request stable when parser records change", () => {
    const firstResult = parseInput('{"message":"first"}', { forcedFormat: "jsonl" });
    const nextResult = parseInput('{"message":"first"}\n{"message":"second"}', {
      forcedFormat: "jsonl",
    });
    const [parseResult, setParseResult] = createSignal(firstResult);
    const { result: query } = renderHook(() =>
      useQueryInteraction({
        source: createSource(""),
        resultRevision: 0,
        get result() {
          return parseResult();
        },
        translateError: (reason) => reason,
      }),
    );

    query.intent.setFilter("message");
    flush();
    const clearRequest = query.navigation;

    setParseResult(nextResult);
    flush();

    expect(query.navigation).toBe(clearRequest);
  });

  it("reissues repeated path navigation through its interface", async () => {
    const { result: query } = renderQuery();

    query.intent.submitToolbarQuery("$.payload");
    flush();
    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));
    expect(query.snapshot.activeSearchMatch).toBeNull();
    expect(query.navigation?.target).toEqual({
      sourceRevision: 0,
      kind: "path",
      target: expect.objectContaining({
        recordId: "record-1",
        pathText: "$.payload",
      }),
    });
    const firstRequestId = query.navigation!.requestId;
    const searchExpansionRevision = query.searchExpansionRevision;
    expect(searchExpansionRevision).toBe(0);

    query.intent.submitToolbarQuery("$.payload");
    flush();
    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));
    expect(query.navigation!.requestId).toBeGreaterThan(firstRequestId);
    expect(query.navigation?.target.kind).toBe("path");
    expect(query.searchExpansionRevision).toBe(searchExpansionRevision);
  });

  it("versions navigation requests independently from search expansion", async () => {
    const { result: query } = renderQuery();

    query.intent.setFilter("message");
    flush();
    expect(query.navigation?.requestId).toBe(1);
    expect(query.searchExpansionRevision).toBe(0);

    query.intent.searchFromCommand("needle");
    flush();
    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));
    const firstSearchRevision = query.searchExpansionRevision;

    query.intent.changeCommandInput("unrelated");
    flush();
    expect(query.searchExpansionRevision).toBe(firstSearchRevision);

    query.intent.nextResult();
    flush();
    expect(query.searchExpansionRevision).toBe(firstSearchRevision + 1);
  });

  it("exposes path counts and only the active navigation target", async () => {
    const { result: query } = renderQuery();

    query.intent.submitToolbarQuery("$.payload");
    flush();
    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));

    expect(query.snapshot.pathMatchCount).toBe(2);
    expect(query.navigation?.target).toEqual({
      sourceRevision: 0,
      kind: "path",
      target: expect.objectContaining({
        recordId: "record-1",
        pathText: "$.payload",
        rawKey: "payload",
      }),
    });

    query.intent.nextResult();
    flush();

    expect(query.snapshot.currentPathMatchIndex).toBe(1);
    expect(query.navigation?.target).toEqual({
      sourceRevision: 0,
      kind: "path",
      target: expect.objectContaining({
        recordId: "record-2",
        pathText: "$.payload",
      }),
    });
  });

  it("keeps regex and jq mutually exclusive through option intents", () => {
    const { result: query } = renderQuery();

    query.intent.setOption("jq", true);
    flush();
    expect(query.snapshot).toMatchObject({ searchJq: true, searchRegex: false });

    query.intent.setOption("regex", true);
    flush();
    expect(query.snapshot).toMatchObject({ searchJq: false, searchRegex: true });
  });

  it("cancels query navigation while revealing all Records for an endpoint", async () => {
    const { result: query, rerender } = renderRevisionedQuery({
      sourceRevision: 0,
      parseResult: result,
    });

    query.intent.searchFromCommand("needle");
    flush();
    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));
    query.intent.revealAllRecords();
    flush();
    expect(query.snapshot).toMatchObject({
      recordFilter: "all",
      searchQuery: "needle",
    });
    expect(query.navigation).toBeNull();

    rerender({
      sourceRevision: 0,
      parseResult: parseInput(source, { forcedFormat: "jsonl" }),
    });
    await Promise.resolve();
    flush();

    expect(query.navigation).toBeNull();

    query.intent.nextResult();
    flush();
    await waitFor(() =>
      expect(query.navigation?.target).toEqual({
        sourceRevision: 0,
        kind: "search",
        recordId: "record-2",
        pathText: "$.payload",
      }),
    );
  });

  it("does not carry a canceled navigation into a new Source Revision", async () => {
    const { result: query, rerender } = renderRevisionedQuery({
      sourceRevision: 0,
      parseResult: result,
    });

    query.intent.searchFromCommand("needle");
    flush();
    await waitFor(() => expect(query.snapshot.searchStatus).toBe("complete"));
    query.intent.revealAllRecords();
    flush();
    expect(query.navigation).toBeNull();

    rerender({ sourceRevision: 1, parseResult: result });
    expect(query.navigation).toBeNull();
    query.intent.searchFromCommand("needle");
    flush();

    await waitFor(() =>
      expect(query.navigation?.target).toEqual({
        sourceRevision: 1,
        kind: "search",
        recordId: "record-1",
        pathText: "$.payload",
      }),
    );
  });

  it("ignores query intents retained from an obsolete Source Revision", () => {
    const { result: query, rerender } = renderRevisionedQuery({
      sourceRevision: 0,
      parseResult: result,
    });
    const obsoleteIntent = query.intent;

    rerender({ sourceRevision: 1, parseResult: result });
    query.intent.setFilter("message");
    flush();
    expect(query.snapshot.recordFilter).toBe("message");

    obsoleteIntent.setFilter("tool");
    flush();

    expect(query.snapshot.recordFilter).toBe("message");
  });
});
