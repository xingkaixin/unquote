import type { JsonlRecord, ParseResult } from "@unquote/core";
import { isParsed } from "@unquote/core";
import { createMemo } from "solid-js";
import type { FileOverview } from "../lib/file-overview";
import type { QueryInteractionState } from "../lib/query-interaction";
import { createRecordDerivationState, updateRecordDerivations } from "../lib/record-derivation";
import type { RecordInsights, RecordLookup } from "../lib/record-derivation";
import { filterRecords } from "../lib/record-filter";
import type { SearchMatch, SearchResultSet } from "../lib/record-search";
import type { RecordAppend } from "../lib/record-sequence";
import { createSearchResultVisibility, projectSearchResult } from "../lib/search-result";
import type { SourceRevision } from "../lib/source-revision";

export interface RecordPipelineParams {
  readonly sourceRevision: SourceRevision;
  readonly result: ParseResult;
  // The bounded result set covers both in-memory and whole-file search, and is
  // null while search is idle, pending, or errored.
  readonly searchResult: SearchResultSet | null;
  readonly currentMatchIndex?: number | undefined;
  readonly recordFilter: QueryInteractionState["recordFilter"];
  readonly recordAppend?: RecordAppend | null | undefined;
}

export interface RecordPipeline {
  readonly sourceRevision: SourceRevision;
  readonly activeSearchMatch: SearchMatch | null;
  readonly currentMatchIndex: number;
  readonly recordInsights: RecordInsights;
  readonly recordsById: RecordLookup;
  readonly visibleRecords: JsonlRecord[];
  readonly visibleRecordAppend: RecordAppend | null;
  readonly visibleStats: { total: number; success: number; failed: number };
  readonly fileOverview: FileOverview;
  readonly visibleMatches: SearchMatch[] | null;
  readonly matchCount: number;
  readonly requestedSearchWindowIndexes: Float64Array;
}

const getRecordStats = (records: JsonlRecord[]) => {
  let success = 0;
  for (let index = 0; index < records.length; index += 1) {
    if (isParsed(records[index]!)) {
      success += 1;
    }
  }
  return {
    total: records.length,
    success,
    failed: records.length - success,
  };
};

/**
 * Derives everything the app renders from the parse result and the current
 * query state: search matches, record insights, the filtered visible set with
 * its stats, and the file overview. Data flows one way: parse → pipeline →
 * interaction callbacks.
 */
export const useRecordPipeline = (params: RecordPipelineParams): RecordPipeline => {
  let derivationState = createRecordDerivationState();

  // Insights and the file overview share one traversal per record, so they are
  // derived together rather than as two independent memos.
  const derivations = createMemo(() => {
    const next = updateRecordDerivations(
      params.result.records,
      derivationState,
      params.recordAppend ?? null,
    );
    derivationState = next.state;
    return next;
  });

  const matchLineNumbers = createMemo(() => params.searchResult?.matchLineNumbers ?? null);
  const visibleRecords = createMemo(() =>
    filterRecords(
      params.result.records,
      params.recordFilter,
      matchLineNumbers(),
      derivations().insights,
    ),
  );
  const visibleStats = createMemo(() =>
    params.recordFilter === "all" ? params.result.stats : getRecordStats(visibleRecords()),
  );
  const searchVisibility = createMemo(() =>
    createSearchResultVisibility(matchLineNumbers(), visibleRecords()),
  );
  const searchProjection = createMemo(() =>
    projectSearchResult(params.searchResult, searchVisibility(), params.currentMatchIndex ?? 0),
  );

  return {
    get sourceRevision() {
      return params.sourceRevision;
    },
    get activeSearchMatch() {
      return searchProjection().activeMatch;
    },
    get currentMatchIndex() {
      return searchProjection().currentMatchIndex;
    },
    get recordInsights() {
      return derivations().insights;
    },
    get recordsById() {
      return derivations().recordsById;
    },
    get visibleRecords() {
      return visibleRecords();
    },
    get visibleRecordAppend() {
      return params.recordFilter === "all" ? (params.recordAppend ?? null) : null;
    },
    get visibleStats() {
      return visibleStats();
    },
    get fileOverview() {
      return derivations().overview;
    },
    get visibleMatches() {
      return searchProjection().windowMatches;
    },
    get matchCount() {
      return searchProjection().matchCount;
    },
    get requestedSearchWindowIndexes() {
      return searchProjection().requestedWindowIndexes;
    },
  };
};
