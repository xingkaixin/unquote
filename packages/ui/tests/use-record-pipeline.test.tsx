import { cleanup, renderHook } from "@solidjs/testing-library";
import type { JsonlRecord, ParseResult } from "@unquote/core";
import { parseInput } from "@unquote/core";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { useRecordPipeline } from "../src/hooks/use-record-pipeline";
import type { SearchMatch, SearchResultSet } from "../src/lib/record-search";
import type { RecordAppend } from "../src/lib/record-sequence";
import { createMemorySearch } from "../src/lib/memory-search";

const result = parseInput('{"value":1}\ninvalid\n{"value":2}', { forcedFormat: "jsonl" });

const createMatch = (recordId: string): SearchMatch => ({
  recordId,
  pathText: "$.value",
  keyRanges: [],
  valueRanges: [],
  pathRanges: [],
  stringifiedPathChain: [],
});

const createSearchResult = (matches: SearchMatch[]): SearchResultSet => ({
  total: matches.length,
  matchLineNumbers: Float64Array.from(
    matches.map((match) => Number(match.recordId.replace("record-", ""))),
  ),
  window: {
    matchIndexes: Float64Array.from(matches.map((_, index) => index)),
    matches,
  },
});

const rec = (id: string): JsonlRecord => ({
  ...parseInput("not-json", { forcedFormat: "jsonl" }).records[0]!,
  id,
  summary: id,
});

const buildResult = (records: JsonlRecord[]): ParseResult => ({
  format: "jsonl",
  records,
  stats: { total: records.length, success: records.length, failed: 0 },
});

interface StreamedPipelineProps {
  result: ParseResult;
  recordAppend: RecordAppend | null;
}

describe("useRecordPipeline", () => {
  afterEach(() => cleanup());

  it("preserves core stats for the unfiltered record set", () => {
    const matches = [createMatch("record-1"), createMatch("record-2")];
    const { result: pipeline } = renderHook(() =>
      useRecordPipeline({
        sourceRevision: 0,
        result,
        searchResult: createSearchResult(matches),
        recordFilter: "all",
      }),
    );

    expect(pipeline.visibleRecords).toEqual(result.records);
    expect(pipeline.visibleStats).toBe(result.stats);
    expect(pipeline.visibleMatches).toEqual(matches);
    expect(pipeline.matchCount).toBe(2);
  });

  it("recalculates stats and matches from filtered records", () => {
    const matches = [createMatch("record-1"), createMatch("record-2")];
    const { result: pipeline } = renderHook(() =>
      useRecordPipeline({
        sourceRevision: 0,
        result,
        searchResult: createSearchResult(matches),
        recordFilter: "errors",
      }),
    );

    expect(pipeline.visibleRecords.map((record) => record.id)).toEqual(["record-2"]);
    expect(pipeline.visibleStats).toEqual({ total: 1, success: 0, failed: 1 });
    expect(pipeline.visibleMatches).toEqual([matches[1]]);
    expect(pipeline.matchCount).toBe(1);
  });

  it("keeps idle search results nullable", () => {
    const { result: pipeline } = renderHook(() =>
      useRecordPipeline({
        sourceRevision: 0,
        result,
        searchResult: null,
        recordFilter: "matches",
      }),
    );

    expect(pipeline.visibleRecords).toEqual([]);
    expect(pipeline.visibleMatches).toBeNull();
    expect(pipeline.matchCount).toBe(0);
  });

  it.each(["all", "matches"] as const)(
    "reuses the %s record projection when only the search window changes",
    (recordFilter) => {
      const parsed = parseInput(
        Array.from({ length: 300 }, (_, index) =>
          JSON.stringify({ value: `needle-${index}` }),
        ).join("\n"),
        { forcedFormat: "jsonl" },
      );
      const search = createMemorySearch(parsed.records);
      const options = { syntax: "text", caseSensitive: true } as const;
      const initial = search("needle", options)!;
      const distant = search("needle", options, Float64Array.of(299))!;
      const differentQuery = search("needle-299", options)!;
      let lineReads = 0;
      for (const record of parsed.records) {
        const lineNumber = record.lineNumber;
        Object.defineProperty(record, "lineNumber", {
          get: () => {
            lineReads += 1;
            return lineNumber;
          },
        });
      }
      const [searchResult, setSearchResult] = createSignal(initial);
      const [currentMatchIndex, setCurrentMatchIndex] = createSignal(0);
      const { result: pipeline } = renderHook(() =>
        useRecordPipeline({
          sourceRevision: 0,
          result: parsed,
          get searchResult() {
            return searchResult();
          },
          get currentMatchIndex() {
            return currentMatchIndex();
          },
          recordFilter,
        }),
      );
      const visibleRecords = pipeline.visibleRecords;
      lineReads = 0;

      setSearchResult(distant);
      setCurrentMatchIndex(299);
      flush();

      expect(lineReads).toBe(0);
      expect(pipeline.visibleRecords).toBe(visibleRecords);
      expect(pipeline.activeSearchMatch?.recordId).toBe("record-300");
      expect(pipeline.matchCount).toBe(300);

      setSearchResult(differentQuery);
      setCurrentMatchIndex(0);
      flush();

      expect(pipeline.activeSearchMatch?.recordId).toBe("record-300");
      expect(pipeline.matchCount).toBe(1);
      if (recordFilter === "matches") {
        expect(pipeline.visibleRecords.map((record) => record.id)).toEqual(["record-300"]);
      }
    },
  );

  it("keeps the previous record lookup bounded when records append", () => {
    const r1 = rec("r1");
    const r2 = rec("r2");
    const initialResult = buildResult([r1, r2]);
    const [props, setProps] = createSignal<StreamedPipelineProps>({
      result: initialResult,
      recordAppend: null,
    });
    const { result: pipeline } = renderHook(() =>
      useRecordPipeline({
        sourceRevision: 0,
        get result() {
          return props().result;
        },
        searchResult: null,
        recordFilter: "all",
        get recordAppend() {
          return props().recordAppend;
        },
      }),
    );

    const lookupBeforeAppend = pipeline.recordsById;

    const r3 = rec("r3");
    setProps({
      result: buildResult([r1, r2, r3]),
      recordAppend: { previousRecords: initialResult.records },
    });
    flush();

    expect(pipeline.recordsById).not.toBe(lookupBeforeAppend);
    expect(lookupBeforeAppend.size).toBe(2);
    expect(lookupBeforeAppend.get("r1")).toBe(r1);
    expect(lookupBeforeAppend.get("r2")).toBe(r2);
    expect(lookupBeforeAppend.get("r3")).toBeUndefined();
    expect(pipeline.visibleRecordAppend).toEqual({
      previousRecords: initialResult.records,
    });
    expect(pipeline.recordsById.size).toBe(3);
    expect(pipeline.recordsById.get("r1")).toBe(r1);
    expect(pipeline.recordsById.get("r2")).toBe(r2);
    expect(pipeline.recordsById.get("r3")).toBe(r3);
  });

  it("rebuilds recordsById without stale entries when the source changes", () => {
    const r1 = rec("r1");
    const r2 = rec("r2");
    const [streamed, setStreamed] = createSignal<ParseResult>(buildResult([r1, r2]));
    const { result: pipeline } = renderHook(() =>
      useRecordPipeline({
        sourceRevision: 0,
        get result() {
          return streamed();
        },
        searchResult: null,
        recordFilter: "all",
      }),
    );

    const lookupBeforeSwitch = pipeline.recordsById;

    const r4 = rec("r4");
    const r5 = rec("r5");
    setStreamed(buildResult([r4, r5]));
    flush();

    expect(pipeline.recordsById).not.toBe(lookupBeforeSwitch);
    expect(lookupBeforeSwitch.get("r1")).toBe(r1);
    expect(lookupBeforeSwitch.get("r4")).toBeUndefined();
    expect(pipeline.recordsById.has("r1")).toBe(false);
    expect(pipeline.recordsById.has("r2")).toBe(false);
    expect(pipeline.recordsById.size).toBe(2);
    expect(pipeline.recordsById.get("r4")).toBe(r4);
    expect(pipeline.recordsById.get("r5")).toBe(r5);
  });
});
