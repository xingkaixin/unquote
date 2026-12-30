import { cleanup, renderHook } from "@solidjs/testing-library";
import { parseInput } from "@unquote/core";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { useWorkspaceSession } from "../src/hooks/use-workspace-session";

describe("useWorkspaceSession", () => {
  afterEach(() => cleanup());

  it("keeps a trajectory selection while opening an endpoint Record", () => {
    const [sourceRevision, setSourceRevision] = createSignal(0);
    const { result } = renderHook(() => useWorkspaceSession(sourceRevision));
    const selection = {
      kind: "trajectory",
      id: "tool-call:evidence-0",
      recordId: "record-call",
    } as const;
    const openAgentRecordFromRevisionZero = result.openAgentRecord;

    openAgentRecordFromRevisionZero(selection, "record-completion");
    flush();

    expect(result.state.selection.activeRecordId).toBe("record-completion");
    expect(result.state.selection.scrollIntent).toEqual({
      kind: "record",
      recordId: "record-completion",
    });
    expect(result.state.selection.detailSelection).toBe(selection);

    setSourceRevision(1);
    flush();

    expect(result.state).toMatchObject({
      sourceRevision: 1,
      selection: {
        activeRecordId: null,
        detailSelection: null,
        scrollIntent: null,
      },
    });

    openAgentRecordFromRevisionZero(selection, "record-result");
    flush();

    expect(result.state.selection.activeRecordId).toBeNull();
    expect(result.state.selection.detailSelection).toBeNull();
    expect(result.state.selection.scrollIntent).toBeNull();
  });

  it("invalidates selection and expansion when the Source Revision changes", () => {
    const [sourceRevision, setSourceRevision] = createSignal(0);
    const { result } = renderHook(() => useWorkspaceSession(sourceRevision));

    result.selectPath({ recordId: "record-2", pathText: "$.payload.nested", rawKey: "nested" }, [
      "$.payload",
    ]);
    flush();

    expect(result.state).toMatchObject({
      selection: {
        activeRecordId: "record-2",
        selectedPath: {
          recordId: "record-2",
          pathText: "$.payload.nested",
          rawKey: "nested",
        },
        scrollIntent: {
          kind: "path",
          recordId: "record-2",
          pathText: "$.payload.nested",
        },
      },
    });
    expect(result.state.expandedPaths.get("record-2")).toEqual(new Set(["$.payload"]));

    setSourceRevision(1);
    flush();

    expect(result.state).toMatchObject({
      sourceRevision: 1,
      selection: {
        activeRecordId: null,
        selectedPath: null,
        scrollIntent: null,
      },
    });
    expect(result.state.expandedPaths).toEqual(new Map());
  });

  it("ignores navigation from an obsolete Source Revision", () => {
    const [sourceRevision, setSourceRevision] = createSignal(0);
    const { result } = renderHook(() => useWorkspaceSession(sourceRevision));

    result.navigate({
      sourceRevision: 0,
      kind: "search",
      recordId: "record-1",
      pathText: "$.value",
    });
    flush();
    expect(result.state.selection.scrollIntent).toMatchObject({
      recordId: "record-1",
      pathText: "$.value",
    });

    const navigateFromRevisionZero = result.navigate;
    setSourceRevision(1);
    flush();
    result.navigate({
      sourceRevision: 0,
      kind: "search",
      recordId: "record-2",
      pathText: "$.stale",
    });
    navigateFromRevisionZero({
      sourceRevision: 0,
      kind: "search",
      recordId: "record-3",
      pathText: "$.alsoStale",
    });
    flush();

    expect(result.state.selection.scrollIntent).toBeNull();

    result.navigate({
      sourceRevision: 1,
      kind: "search",
      recordId: "record-4",
      pathText: "$.current",
    });
    flush();
    expect(result.state.selection.scrollIntent).toMatchObject({
      recordId: "record-4",
      pathText: "$.current",
    });
  });

  it("seeds sample expansions for the revision returned by the source publisher", () => {
    const [sourceRevision, setSourceRevision] = createSignal(0);
    const { result } = renderHook(() => useWorkspaceSession(sourceRevision));

    result.setSampleExpansions(2, [{ recordId: "record-1", paths: ["$.payload"] }]);
    flush();
    setSourceRevision(2);
    flush();

    expect(result.state.expandedPaths.get("record-1")).toEqual(new Set(["$.payload"]));
  });

  it("expands every level of nested stringified JSON in one pass", () => {
    // Three levels: $.payload holds JSON holding JSON. A single
    // collectStringifiedPaths call only reaches the outermost one.
    const deepest = JSON.stringify({ deep: 1 });
    const middle = JSON.stringify({ inner: deepest });
    const records = parseInput(JSON.stringify({ payload: middle }), {
      forcedFormat: "jsonl",
    }).records;
    const { result } = renderHook(() => useWorkspaceSession(() => 0));

    result.expandAll(records);
    flush();

    expect([...result.state.expandedPaths.get(records[0]!.id)!].sort()).toEqual([
      "$.payload",
      "$.payload.inner",
    ]);
  });

  it("drops seeded expansion paths that the record no longer contains", () => {
    const records = parseInput(JSON.stringify({ payload: JSON.stringify({ a: 1 }) }), {
      forcedFormat: "jsonl",
    }).records;
    const { result } = renderHook(() => useWorkspaceSession(() => 0));
    result.setSampleExpansions(0, [{ recordId: records[0]!.id, paths: ["$.gone"] }]);
    flush();

    result.expandAll(records);
    flush();

    expect([...result.state.expandedPaths.get(records[0]!.id)!]).toEqual(["$.payload"]);
  });

  it("preserves displayedExpandedPaths identity across selection updates while search is active", () => {
    const searchExpanded = new Map<string, ReadonlySet<string>>([
      ["record-1", new Set(["$.payload"])],
    ]);
    const { result } = renderHook(() =>
      useWorkspaceSession(
        () => 0,
        () => searchExpanded,
        () => 1,
      ),
    );
    const initialDisplayed = result.displayedExpandedPaths;
    expect(initialDisplayed.get("record-1")).toEqual(new Set(["$.payload"]));

    result.selectPath(
      { recordId: "record-1", pathText: "$.payload.answer", rawKey: "answer" },
      [],
      {
        scroll: false,
      },
    );
    flush();

    expect(result.displayedExpandedPaths).toBe(initialDisplayed);
    expect(result.state.selection.selectedPath?.pathText).toBe("$.payload.answer");
  });
});
