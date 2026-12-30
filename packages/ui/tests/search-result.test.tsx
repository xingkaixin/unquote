import { parseInput } from "@unquote/core";
import { describe, expect, it } from "vitest";
import {
  expandMatchLineNumbers,
  firstMatchIndexForLine,
  MatchLineIndexBuilder,
  matchLineCount,
  matchLineNumberAt,
} from "../src/lib/match-line-index";
import { searchRecords, searchResultWindowSize } from "../src/lib/record-search";
import { createSearchResultVisibility, projectSearchResult } from "../src/lib/search-result";

const options = { syntax: "text", caseSensitive: true } as const;

const makeRecords = (count: number) =>
  parseInput(
    Array.from({ length: count }, (_, index) => JSON.stringify({ index, message: "needle" })).join(
      "\n",
    ),
    { forcedFormat: "jsonl" },
  ).records;

const project = (
  result: NonNullable<ReturnType<typeof searchRecords>>,
  records: ReturnType<typeof makeRecords>,
  currentIndex: number,
) =>
  projectSearchResult(
    result,
    createSearchResultVisibility(result.matchLineNumbers, records),
    currentIndex,
  );

describe("search result windows", () => {
  it("keeps rich matches bounded while retaining the exact total", () => {
    const records = makeRecords(300);
    const result = searchRecords(records, "needle", options)!;

    expect(result.total).toBe(300);
    expect(matchLineCount(result.matchLineNumbers)).toBe(300);
    expect(result.window.matches).toHaveLength(searchResultWindowSize);
    expect(result.window.matchIndexes[0]).toBe(0);
    expect(result.window.matchIndexes.at(-1)).toBe(searchResultWindowSize - 1);
  });

  it("loads forward and reverse windows without changing navigation order", () => {
    const records = makeRecords(300);
    const initial = searchRecords(records, "needle", options)!;
    const forwardRequest = project(initial, records, 128);

    expect(forwardRequest.matchCount).toBe(300);
    expect(forwardRequest.activeMatch).toBeNull();
    expect(forwardRequest.requestedWindowIndexes[0]).toBe(96);
    expect(forwardRequest.requestedWindowIndexes.at(-1)).toBe(223);

    const forward = searchRecords(
      records,
      "needle",
      options,
      forwardRequest.requestedWindowIndexes,
    )!;
    expect(project(forward, records, 128).activeMatch).toMatchObject({
      recordId: "record-129",
      pathText: "$.message",
    });

    const reverseRequest = project(forward, records, 95);
    expect(reverseRequest.activeMatch).toBeNull();
    const reverse = searchRecords(
      records,
      "needle",
      options,
      reverseRequest.requestedWindowIndexes,
    )!;
    expect(project(reverse, records, 95).activeMatch).toMatchObject({
      recordId: "record-96",
      pathText: "$.message",
    });
  });

  it("projects filtered navigation to exact global match indexes", () => {
    const records = makeRecords(300);
    const visibleRecords = records.filter((record) => record.lineNumber % 3 === 0);
    const initial = searchRecords(records, "needle", options)!;
    const projection = project(initial, visibleRecords, 40);

    expect(projection.matchCount).toBe(100);
    expect(projection.requestedWindowIndexes[40]).toBe(122);

    const filtered = searchRecords(records, "needle", options, projection.requestedWindowIndexes)!;
    expect(project(filtered, visibleRecords, 40).activeMatch).toMatchObject({
      recordId: "record-123",
      pathText: "$.message",
    });
  });

  it("preserves stringified expansion chains in a distant window", () => {
    const records = parseInput(
      Array.from({ length: 140 }, () =>
        JSON.stringify({ payload: JSON.stringify({ message: "needle" }) }),
      ).join("\n"),
      { forcedFormat: "jsonl" },
    ).records;
    const initial = searchRecords(records, "needle", options)!;
    const request = project(initial, records, 128);
    const distant = searchRecords(records, "needle", options, request.requestedWindowIndexes)!;

    expect(initial.total).toBe(140);
    expect(project(distant, records, 128).activeMatch).toMatchObject({
      recordId: "record-129",
      pathText: "$.payload.message",
      stringifiedPathChain: ["$.payload"],
    });
  });

  it("enforces the window bound at the execution seam", () => {
    const records = makeRecords(300);
    const requested = Float64Array.from({ length: 300 }, (_, index) => index);
    const result = searchRecords(records, "needle", options, requested)!;

    expect(result.window.matches).toHaveLength(searchResultWindowSize);
    expect(result.window.matchIndexes).toHaveLength(searchResultWindowSize);
  });

  it("supports O(log L) RLE match-line lookups across multi-hit runs and gaps", () => {
    const builder = new MatchLineIndexBuilder();
    builder.add(2, 3);
    builder.add(2, 2);
    builder.add(10, 1);
    builder.add(500, 4);
    const index = builder.build();

    expect(index.lineNumbers).toEqual(Uint32Array.from([2, 10, 500]));
    expect(index.prefixMatchCounts).toEqual(Uint32Array.from([5, 6, 10]));
    expect(matchLineCount(index)).toBe(10);
    expect(expandMatchLineNumbers(index)).toEqual([2, 2, 2, 2, 2, 10, 500, 500, 500, 500]);
    expect(matchLineNumberAt(index, -1)).toBeUndefined();
    expect(matchLineNumberAt(index, 0)).toBe(2);
    expect(matchLineNumberAt(index, 4)).toBe(2);
    expect(matchLineNumberAt(index, 5)).toBe(10);
    expect(matchLineNumberAt(index, 6)).toBe(500);
    expect(matchLineNumberAt(index, 9)).toBe(500);
    expect(matchLineNumberAt(index, 10)).toBeUndefined();
    expect(firstMatchIndexForLine(index, 2)).toBe(0);
    expect(firstMatchIndexForLine(index, 10)).toBe(5);
    expect(firstMatchIndexForLine(index, 500)).toBe(6);

    // Grow past initial 64-run capacity and verify Float64Array compatibility helpers.
    const largeBuilder = new MatchLineIndexBuilder();
    for (let line = 1; line <= 80; line += 1) {
      largeBuilder.add(line * 2, 2);
    }
    const large = largeBuilder.build();
    expect(matchLineCount(large)).toBe(160);
    expect(matchLineNumberAt(large, 159)).toBe(160);

    const flat = Float64Array.from([1, 1, 4, 4, 4]);
    expect(matchLineCount(flat)).toBe(5);
    expect(matchLineNumberAt(flat, 2)).toBe(4);
    expect(firstMatchIndexForLine(flat, 4)).toBe(2);
    expect(expandMatchLineNumbers(flat)).toEqual([1, 1, 4, 4, 4]);
  });
});
