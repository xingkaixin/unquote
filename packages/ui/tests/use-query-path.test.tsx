import { cleanup, renderHook, waitFor } from "@solidjs/testing-library";
import { parseInput, parsePreviewJsonlRecordLine } from "@unquote/core";
import type { ParseResult } from "@unquote/core";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useQueryInteraction } from "../src/hooks/use-query-interaction";
import { createLocalFileAccess } from "../src/lib/local-file-source";
import {
  createStreamingFileSourceRevision,
  createTextSourceRevision,
} from "../src/lib/published-source";
import type { PublishedSourceRevision } from "../src/lib/published-source";

const renderQuery = (initialSource: PublishedSourceRevision, initialResult: ParseResult) => {
  const [props, setProps] = createSignal({ source: initialSource, result: initialResult });
  const rendered = renderHook(() =>
    useQueryInteraction({
      get source() {
        return props().source;
      },
      get resultRevision() {
        return props().source.sourceRevision;
      },
      get result() {
        return props().result;
      },
      translateError: (reason) => reason,
    }),
  );
  const rerender = (nextProps: { source: PublishedSourceRevision; result: ParseResult }) => {
    setProps(nextProps);
    flush();
  };
  return { ...rendered, rerender };
};

describe("source-backed path queries", () => {
  beforeEach(() => vi.stubGlobal("Worker", undefined));

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("finds paths in a local file even when the published records are previews", async () => {
    const text = JSON.stringify({ payload: JSON.stringify({ value: 42 }) });
    const access = createLocalFileAccess(new File([text], "session.jsonl"));
    const readRecords = vi.spyOn(access, "readRecords");
    const source = createStreamingFileSourceRevision(0, access, "jsonl");
    const { result } = renderQuery(source, {
      format: "jsonl",
      records: [parsePreviewJsonlRecordLine(text, 1)],
      stats: { total: 1, success: 1, failed: 0 },
    });

    result.intent.submitToolbarQuery(".payload.value");
    flush();

    await waitFor(() => expect(result.snapshot.pathMatchCount).toBe(1));
    expect(result.snapshot.pathError).toBeNull();
    expect(result.snapshot.recordsById.get("record-1")?.status).toBe("preview");
    expect(readRecords).not.toHaveBeenCalled();
    expect(result.navigation?.target).toEqual({
      kind: "path",
      sourceRevision: 0,
      target: {
        recordId: "record-1",
        pathText: "$.payload.value",
        rawKey: "value",
        stringifiedPathChain: ["$.payload"],
      },
    });
  });

  it("includes newly published records without resubmitting the path", async () => {
    const text = '{"payload":1}\n{"payload":2}';
    const source = createTextSourceRevision(0, text, "jsonl");
    const fullResult = parseInput(text, { forcedFormat: "jsonl" });
    const { result, rerender } = renderQuery(source, {
      ...fullResult,
      records: fullResult.records.slice(0, 1),
      stats: { total: 1, success: 1, failed: 0 },
    });

    result.intent.submitToolbarQuery("$.payload");
    flush();
    await waitFor(() => expect(result.snapshot.pathMatchCount).toBe(1));
    rerender({ source, result: fullResult });

    expect(result.snapshot.pathMatchCount).toBe(2);
    result.intent.nextResult();
    flush();
    expect(result.navigation?.target).toMatchObject({
      kind: "path",
      target: { recordId: "record-2" },
    });
  });

  it("does not report a missing path while matching records are still being published", async () => {
    const text = '{"other":1}\n{"payload":2}';
    const source = createTextSourceRevision(0, text, "jsonl");
    const fullResult = parseInput(text, { forcedFormat: "jsonl" });
    const { result, rerender } = renderQuery(source, {
      ...fullResult,
      records: fullResult.records.slice(0, 1),
      stats: { total: 1, success: 1, failed: 0 },
    });
    result.intent.submitToolbarQuery("$.payload");
    flush();
    await waitFor(() => expect(result.snapshot.searchStatus).toBe("complete"));
    expect(result.snapshot.pathError).toBeNull();
    rerender({ source, result: fullResult });
    expect(result.snapshot.pathMatchCount).toBe(1);
  });

  it("distinguishes invalid paths from completed queries with no matches", async () => {
    const text = '{"payload":1}';
    const { result } = renderQuery(createTextSourceRevision(0, text, "json"), parseInput(text));
    result.intent.changeToolbarQuery("$.missing");
    flush();
    expect(result.snapshot.searchStatus).toBe("idle");
    expect(result.snapshot.pathError).toBeNull();

    result.intent.submitToolbarQuery("$.missing");
    flush();
    await waitFor(() => expect(result.snapshot.pathError).toBe("not-found"));

    result.intent.submitToolbarQuery("$[");
    flush();
    expect(result.snapshot.pathError).toBe("invalid");
    expect(result.snapshot.searchStatus).toBe("idle");
  });

  it("materializes navigation outside the initial result window and resets for a new source", async () => {
    const text = Array.from({ length: 140 }, (_, i) => JSON.stringify({ payload: i })).join("\n");
    const source = createTextSourceRevision(0, text, "jsonl");
    const parsed = parseInput(text, { forcedFormat: "jsonl" });
    const { result, rerender } = renderQuery(source, parsed);
    result.intent.submitToolbarQuery("$.payload");
    flush();
    await waitFor(() => expect(result.snapshot.pathMatchCount).toBe(140));

    result.intent.previousResult();
    flush();
    await waitFor(() =>
      expect(result.navigation?.target).toMatchObject({
        kind: "path",
        target: { recordId: "record-140", pathText: "$.payload" },
      }),
    );
    expect(result.snapshot.currentPathMatchIndex).toBe(139);

    rerender({ source: createTextSourceRevision(1, text, "jsonl"), result: parsed });
    expect(result.snapshot.pathMatchCount).toBe(0);
    expect(result.navigation).toBeNull();
  });
});
