import type { ParseResult } from "@unquote/core";
import { parseInput } from "@unquote/core";
import { cleanup, renderHook, waitFor } from "@solidjs/testing-library";
import { createMemo, createSignal, flush, type Accessor } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { useRecordWorkspace } from "../src/hooks/use-record-workspace";
import { useQueryInteraction } from "../src/hooks/use-query-interaction";
import { I18nProvider } from "../src/i18n/context";
import { createTextSourceRevision } from "../src/lib/published-source";
import { copyBytesLimit } from "../src/lib/record-export";
import type { RecordAppend } from "../src/lib/record-sequence";

const resultPrefix = (result: ParseResult, count: number): ParseResult => {
  const records = result.records.slice(0, count);
  const success = records.filter((record) => record.status !== "failed").length;
  return {
    format: result.format,
    records,
    stats: { total: records.length, success, failed: records.length - success },
  };
};

interface WorkspaceInput {
  sourceRevision: number;
  resultRevision: number;
  sourceText: string;
  result: ParseResult;
  recordAppend: RecordAppend | null;
}

const useTestWorkspace = (input: Accessor<WorkspaceInput>) => {
  const source = createMemo(() =>
    createTextSourceRevision(input().sourceRevision, input().sourceText, "jsonl"),
  );
  const query = useQueryInteraction({
    get source() {
      return source();
    },
    get resultRevision() {
      return input().resultRevision;
    },
    get result() {
      return input().result;
    },
    get recordAppend() {
      return input().recordAppend;
    },
    translateError: (reason) => reason,
  });
  const workspace = useRecordWorkspace({
    get source() {
      return source();
    },
    get result() {
      return input().result;
    },
    agentSession: null,
    query,
  });
  return {
    model: workspace.model,
    toolbar: workspace.toolbar,
    agent: workspace.agent,
    setSampleExpansions: workspace.setSampleExpansions,
    testQuery: query,
  };
};

const renderWorkspace = (initialInput: WorkspaceInput) => {
  const [input, setInput] = createSignal(initialInput);
  const rendered = renderHook(() => useTestWorkspace(input), { wrapper: I18nProvider });
  const rerender = (nextInput: WorkspaceInput) => {
    setInput(nextInput);
    flush();
  };
  return { ...rendered, rerender };
};

describe("useRecordWorkspace", () => {
  afterEach(() => cleanup());

  it("does not block a small visible payload because the source text is large", () => {
    const result = parseInput('{"value":1}', { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText: "x".repeat(copyBytesLimit + 1),
      result,
      recordAppend: null,
    });

    expect(workspace.toolbar.copyBlocked).toBe(false);
    expect(workspace.toolbar).not.toHaveProperty("copyText");
    expect(workspace.toolbar).not.toHaveProperty("onCopyRecord");
  });

  it("opens an existing endpoint Record without replacing trajectory detail", () => {
    const sourceText = '{"value":1}\n{"value":2}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    const selection = {
      kind: "trajectory",
      id: "tool-call:evidence-0",
      recordId: result.records[0]!.id,
    } as const;

    const opened = workspace.agent.openEndpoint(selection, result.records[1]!.id);
    flush();

    expect(opened).toBe(true);
    expect(workspace.model.active.id).toBe(result.records[1]!.id);
    expect(workspace.agent.detailSelection).toBe(selection);
    expect(workspace.model.scrollIntent).toEqual({
      kind: "record",
      recordId: result.records[1]!.id,
    });
    expect(workspace.testQuery.snapshot.recordFilter).toBe("all");
  });

  it("reveals and selects a Record through the Agent capability", () => {
    const sourceText = '{"value":1}\n{"value":2}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.testQuery.intent.setFilter("errors");
    flush();
    expect(workspace.model.active.record).toBeNull();

    const opened = workspace.agent.openRecord(result.records[1]!.id);
    flush();

    expect(opened).toBe(true);
    expect(workspace.testQuery.snapshot.recordFilter).toBe("all");
    expect(workspace.model.active.id).toBe(result.records[1]!.id);
    expect(workspace.agent.detailSelection).toEqual({
      kind: "record",
      recordId: result.records[1]!.id,
    });
  });

  it("does not change an existing filter while opening a visible endpoint Record", () => {
    const sourceText = "invalid-one\ninvalid-two";
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    const selection = {
      kind: "trajectory",
      id: "tool-call:evidence-0",
      recordId: result.records[0]!.id,
    } as const;

    workspace.testQuery.intent.setFilter("errors");
    flush();
    workspace.agent.openEndpoint(selection, result.records[1]!.id);
    flush();

    expect(workspace.testQuery.snapshot.recordFilter).toBe("errors");
    expect(workspace.model.active.id).toBe(result.records[1]!.id);
    expect(workspace.agent.detailSelection).toBe(selection);
  });

  it("reuses filtered Record IDs across selection changes", () => {
    const sourceText = "invalid-one\ninvalid-two\ninvalid-three";
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const trackedRecord = result.records[2]!;
    const trackedRecordId = trackedRecord.id;
    let idReads = 0;
    Object.defineProperty(trackedRecord, "id", {
      configurable: true,
      enumerable: true,
      get: () => {
        idReads += 1;
        return trackedRecordId;
      },
    });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.testQuery.intent.setFilter("errors");
    flush();
    idReads = 0;
    workspace.model.intent.selectRecord(result.records[1]!);
    flush();

    expect(idReads).toBe(0);
  });

  it("does not update selection when an endpoint Record is absent", () => {
    const sourceText = '{"value":1}\n{"value":2}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    const selection = {
      kind: "trajectory",
      id: "tool-call:evidence-0",
      recordId: result.records[0]!.id,
    } as const;
    const activeRecordId = workspace.model.active.id;
    const detailSelection = workspace.agent.detailSelection;
    const scrollIntent = workspace.model.scrollIntent;

    const opened = workspace.agent.openEndpoint(selection, "missing-record");
    flush();

    expect(opened).toBe(false);
    expect(workspace.model.active.id).toBe(activeRecordId);
    expect(workspace.agent.detailSelection).toBe(detailSelection);
    expect(workspace.model.scrollIntent).toBe(scrollIntent);
  });

  it("projects the first visible Record before descendants commit", () => {
    const sourceText = '{"value":1}\n{"value":2}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    expect(workspace.model.active.id).toBe(result.records[0]!.id);
    expect(workspace.model.active.record).toBe(result.records[0]);
  });

  it("projects hidden selection away without destroying it", () => {
    const sourceText = '{"value":1}\n{"value":2}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.model.intent.selectRecord(result.records[1]!);
    flush();
    expect(workspace.agent.detailSelection).toEqual({
      kind: "record",
      recordId: result.records[1]!.id,
    });

    workspace.testQuery.intent.setFilter("errors");
    flush();
    expect(workspace.model.active.record).toBeNull();
    expect(workspace.agent.detailSelection).toBeNull();

    workspace.testQuery.intent.setFilter("all");
    flush();
    expect(workspace.model.active.record).toBe(result.records[1]);
    expect(workspace.agent.detailSelection).toEqual({
      kind: "record",
      recordId: result.records[1]!.id,
    });
  });

  it("preserves trajectory detail when a Record filter hides its primary Record", () => {
    const sourceText = 'invalid\n{"value":2}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    const endpointRecord = result.records[0]!;
    const selection = {
      kind: "trajectory",
      id: "item-1",
      recordId: result.records[1]!.id,
    } as const;

    workspace.agent.openEndpoint(selection, endpointRecord.id);
    flush();
    workspace.testQuery.intent.setFilter("errors");
    flush();

    expect(workspace.testQuery.snapshot.recordFilter).toBe("errors");
    expect(workspace.model.active.id).toBe(endpointRecord.id);
    expect(workspace.model.active.record).toBe(endpointRecord);
    expect(workspace.agent.detailSelection).toBe(selection);
    expect(workspace.model.scrollIntent).toBeNull();
  });

  it("preserves selection references across an authenticated stream append", () => {
    const sourceText = '{"value":1}\n{"value":2}\n{"value":3}';
    const fullResult = parseInput(sourceText, { forcedFormat: "jsonl" });
    const initialResult = resultPrefix(fullResult, 2);
    const { result: workspace, rerender } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result: initialResult,
      recordAppend: null,
    });

    workspace.model.intent.selectRecord(initialResult.records[1]!);
    flush();
    const detailSelection = workspace.agent.detailSelection;
    const scrollIntent = workspace.model.scrollIntent;

    rerender({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result: fullResult,
      recordAppend: { previousRecords: initialResult.records },
    });

    expect(workspace.model.active.id).toBe(initialResult.records[1]!.id);
    expect(workspace.agent.detailSelection).toBe(detailSelection);
    expect(workspace.model.scrollIntent).toBe(scrollIntent);
  });

  it("preserves a trajectory selection while its endpoint Record survives an append", () => {
    const sourceText = '{"value":1}\n{"value":2}\n{"value":3}';
    const fullResult = parseInput(sourceText, { forcedFormat: "jsonl" });
    const initialResult = resultPrefix(fullResult, 2);
    const { result: workspace, rerender } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result: initialResult,
      recordAppend: null,
    });
    const selection = {
      kind: "trajectory",
      id: "tool-call:evidence-0",
      recordId: initialResult.records[0]!.id,
    } as const;

    workspace.agent.openEndpoint(selection, initialResult.records[1]!.id);
    flush();
    const scrollIntent = workspace.model.scrollIntent;

    rerender({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result: fullResult,
      recordAppend: { previousRecords: initialResult.records },
    });

    expect(workspace.model.active.id).toBe(initialResult.records[1]!.id);
    expect(workspace.agent.detailSelection).toBe(selection);
    expect(workspace.model.scrollIntent).toBe(scrollIntent);
  });

  it("closes a search-expanded path without retaining it after the search clears", async () => {
    const sourceText = JSON.stringify({ payload: JSON.stringify({ target: true }) });
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.testQuery.intent.changeToolbarQuery("target");
    flush();
    await waitFor(() =>
      expect(workspace.model.active.expandedStringifiedPaths).toEqual(new Set(["$.payload"])),
    );

    workspace.model.intent.recordView.togglePath(result.records[0]!.id, "$.payload");
    flush();
    expect(workspace.model.active.expandedStringifiedPaths.size).toBe(0);

    workspace.testQuery.intent.clearToolbarQuery();
    flush();
    await waitFor(() => expect(workspace.testQuery.snapshot.searchStatus).toBe("idle"));
    expect(workspace.model.active.expandedStringifiedPaths.size).toBe(0);
  });

  it("keeps a manually reopened search path expanded after the search clears", async () => {
    const sourceText = JSON.stringify({ payload: JSON.stringify({ target: true }) });
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.testQuery.intent.changeToolbarQuery("target");
    flush();
    await waitFor(() => expect(workspace.model.active.expandedNestedCount).toBe(1));

    workspace.model.intent.recordView.togglePath(result.records[0]!.id, "$.payload");
    flush();
    workspace.model.intent.recordView.togglePath(result.records[0]!.id, "$.payload");
    flush();
    workspace.testQuery.intent.clearToolbarQuery();
    flush();

    await waitFor(() => expect(workspace.testQuery.snapshot.searchStatus).toBe("idle"));
    expect(workspace.model.active.expandedStringifiedPaths).toEqual(new Set(["$.payload"]));
  });

  it("closes only the selected search path and reopens it for navigation or a new query", async () => {
    const sourceText = JSON.stringify({
      first: JSON.stringify({ target: "alpha" }),
      second: JSON.stringify({ target: "beta" }),
    });
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    const recordId = result.records[0]!.id;

    workspace.testQuery.intent.changeToolbarQuery("target");
    flush();
    await waitFor(() =>
      expect(workspace.model.active.expandedStringifiedPaths).toEqual(
        new Set(["$.first", "$.second"]),
      ),
    );

    workspace.model.intent.recordView.togglePath(recordId, "$.first");
    flush();
    expect(workspace.model.active.expandedStringifiedPaths).toEqual(new Set(["$.second"]));

    workspace.testQuery.intent.nextResult();
    flush();
    expect(workspace.model.active.expandedStringifiedPaths).toEqual(
      new Set(["$.first", "$.second"]),
    );

    workspace.model.intent.recordView.togglePath(recordId, "$.first");
    flush();
    workspace.testQuery.intent.changeToolbarQuery("alpha");
    flush();
    await waitFor(() =>
      expect(workspace.model.active.expandedStringifiedPaths).toEqual(new Set(["$.first"])),
    );
  });

  it("keeps Collapse All authoritative until the search window changes", async () => {
    const sourceText = JSON.stringify({ payload: JSON.stringify({ target: true }) });
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace, rerender } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.testQuery.intent.changeToolbarQuery("target");
    flush();
    await waitFor(() => expect(workspace.model.active.expandedNestedCount).toBe(1));

    workspace.model.intent.collapseAll();
    flush();
    expect(workspace.model.active.expandedNestedCount).toBe(0);

    rerender({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    expect(workspace.model.active.expandedNestedCount).toBe(0);

    workspace.testQuery.intent.changeToolbarQuery("missing");
    flush();
    await waitFor(() => expect(workspace.testQuery.snapshot.searchStatus).toBe("complete"));

    workspace.testQuery.intent.changeToolbarQuery("target");
    flush();
    await waitFor(() => expect(workspace.model.active.expandedNestedCount).toBe(1));
  });

  it("retains selection across ordered filtered records and resets when filtered out", () => {
    const sourceText = [
      '{"level":"error","message":"err-1"}',
      '{"level":"info","message":"ok-2"}',
      '{"level":"error","message":"err-3"}',
      '{"level":"error","message":"err-4"}',
      '{"level":"error","message":"err-5"}',
    ].join("\n");
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });

    workspace.testQuery.intent.setFilter("errors");
    flush();

    workspace.model.intent.selectRecord(result.records[0]!);
    flush();
    expect(workspace.model.active.id).toBe(result.records[0]!.id);

    workspace.model.intent.selectRecord(result.records[4]!);
    flush();
    expect(workspace.model.active.id).toBe(result.records[4]!.id);

    workspace.testQuery.intent.setFilter("all");
    flush();
    workspace.model.intent.selectRecord(result.records[1]!);
    flush();
    expect(workspace.model.active.id).toBe(result.records[1]!.id);

    workspace.testQuery.intent.setFilter("errors");
    flush();
    expect(workspace.model.active.id).toBe(result.records[0]!.id);
  });

  it("ignores unknown record ids on Agent navigation and hydration capabilities", () => {
    const sourceText = '{"value":1}';
    const result = parseInput(sourceText, { forcedFormat: "jsonl" });
    const { result: workspace } = renderWorkspace({
      sourceRevision: 0,
      resultRevision: 0,
      sourceText,
      result,
      recordAppend: null,
    });
    const selection = {
      kind: "trajectory",
      id: "tool-call:evidence-0",
      recordId: result.records[0]!.id,
    } as const;

    expect(workspace.agent.openRecord("record-999")).toBe(false);
    expect(workspace.agent.openEndpoint(selection, "record-999")).toBe(false);
    expect(workspace.agent.resolveRecordById("record-999")).toBeNull();
    expect(() => workspace.agent.requestFullRecordById(result.records[0]!.id)).not.toThrow();
    expect(() => workspace.agent.requestFullRecordById("record-999")).not.toThrow();
  });
});
