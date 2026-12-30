import type { JsonlRecord } from "@unquote/core";
import { isMatchLineIndex } from "./match-line-index";
import type { MatchLineNumbers } from "./match-line-index";
import { reconcileMatchIndex } from "./query-interaction";
import type { SearchMatch, SearchResultSet } from "./record-search";
import { searchResultWindowSize } from "./record-search";

export interface SearchResultProjection {
  activeMatch: SearchMatch | null;
  currentMatchIndex: number;
  matchCount: number;
  requestedWindowIndexes: Float64Array;
  windowMatches: SearchMatch[] | null;
}

interface VisibleMatchRuns {
  readonly globalStarts: Uint32Array;
  readonly visiblePrefixCounts: Uint32Array;
}

export interface SearchResultVisibility {
  visibleRuns: VisibleMatchRuns | null;
  matchCount: number;
}

const emptyWindowIndexes = new Float64Array();

const emptyVisibility: SearchResultVisibility = {
  visibleRuns: null,
  matchCount: 0,
};

export const createSearchResultVisibility = (
  matchLineNumbers: MatchLineNumbers | null,
  visibleRecords: readonly JsonlRecord[],
): SearchResultVisibility => {
  if (!matchLineNumbers) {
    return emptyVisibility;
  }

  let visibleCount = 0;
  let recordIndex = 0;
  let globalStarts: number[] | null = null;
  let visiblePrefixCounts: number[] | null = null;

  const pushVisibleRun = (runGlobalStart: number, runLength: number) => {
    if (runLength <= 0) {
      return;
    }
    if (!globalStarts) {
      if (runGlobalStart !== visibleCount) {
        globalStarts = visibleCount > 0 ? [0] : [];
        visiblePrefixCounts = visibleCount > 0 ? [visibleCount] : [];
        globalStarts.push(runGlobalStart);
        visiblePrefixCounts.push(visibleCount + runLength);
      }
      visibleCount += runLength;
      return;
    }

    const lastIndex = globalStarts.length - 1;
    if (lastIndex >= 0) {
      const prevVisibleStart = lastIndex === 0 ? 0 : visiblePrefixCounts![lastIndex - 1]!;
      const prevLength = visiblePrefixCounts![lastIndex]! - prevVisibleStart;
      if (globalStarts[lastIndex]! + prevLength === runGlobalStart) {
        visiblePrefixCounts![lastIndex] = visibleCount + runLength;
        visibleCount += runLength;
        return;
      }
    }

    globalStarts.push(runGlobalStart);
    visiblePrefixCounts!.push(visibleCount + runLength);
    visibleCount += runLength;
  };

  if (isMatchLineIndex(matchLineNumbers)) {
    const { lineNumbers, prefixMatchCounts } = matchLineNumbers;
    let runStart = 0;
    for (let run = 0; run < lineNumbers.length; run += 1) {
      const lineNumber = lineNumbers[run]!;
      const runEnd = prefixMatchCounts[run]!;
      while (
        recordIndex < visibleRecords.length &&
        visibleRecords[recordIndex]!.lineNumber < lineNumber
      ) {
        recordIndex += 1;
      }
      if (visibleRecords[recordIndex]?.lineNumber === lineNumber) {
        pushVisibleRun(runStart, runEnd - runStart);
      }
      runStart = runEnd;
    }
  } else {
    let globalIndex = 0;
    while (globalIndex < matchLineNumbers.length) {
      const lineNumber = matchLineNumbers[globalIndex]!;
      let runEnd = globalIndex + 1;
      while (runEnd < matchLineNumbers.length && matchLineNumbers[runEnd] === lineNumber) {
        runEnd += 1;
      }
      while (
        recordIndex < visibleRecords.length &&
        visibleRecords[recordIndex]!.lineNumber < lineNumber
      ) {
        recordIndex += 1;
      }
      if (visibleRecords[recordIndex]?.lineNumber === lineNumber) {
        pushVisibleRun(globalIndex, runEnd - globalIndex);
      }
      globalIndex = runEnd;
    }
  }

  return {
    visibleRuns:
      globalStarts && visiblePrefixCounts
        ? {
            globalStarts: Uint32Array.from(globalStarts),
            visiblePrefixCounts: Uint32Array.from(visiblePrefixCounts),
          }
        : null,
    matchCount: visibleCount,
  };
};

const findWindowPosition = (indexes: Float64Array, globalIndex: number) => {
  let low = 0;
  let high = indexes.length - 1;
  while (low <= high) {
    const middle = low + Math.floor((high - low) / 2);
    const candidate = indexes[middle]!;
    if (candidate === globalIndex) {
      return middle;
    }
    if (candidate < globalIndex) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return -1;
};

const globalMatchIndexAt = (visibility: SearchResultVisibility, visibleIndex: number) => {
  const runs = visibility.visibleRuns;
  if (!runs) {
    return visibleIndex;
  }

  const { globalStarts, visiblePrefixCounts } = runs;
  let low = 0;
  let high = visiblePrefixCounts.length - 1;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (visiblePrefixCounts[mid]! <= visibleIndex) {
      low = mid + 1;
    } else {
      high = mid;
    }
  }
  const prevVisible = low === 0 ? 0 : visiblePrefixCounts[low - 1]!;
  return globalStarts[low]! + (visibleIndex - prevVisible);
};

const isGlobalMatchVisible = (visibility: SearchResultVisibility, globalIndex: number) => {
  const runs = visibility.visibleRuns;
  if (!runs) {
    return globalIndex >= 0 && globalIndex < visibility.matchCount;
  }

  const { globalStarts, visiblePrefixCounts } = runs;
  if (globalStarts.length === 0 || globalIndex < globalStarts[0]!) {
    return false;
  }
  let low = 0;
  let high = globalStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (globalStarts[mid]! <= globalIndex) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  const runStart = globalStarts[low]!;
  const prevVisible = low === 0 ? 0 : visiblePrefixCounts[low - 1]!;
  const runLength = visiblePrefixCounts[low]! - prevVisible;
  return globalIndex >= runStart && globalIndex < runStart + runLength;
};

export const projectSearchResult = (
  result: SearchResultSet | null,
  visibility: SearchResultVisibility,
  currentIndex: number,
): SearchResultProjection => {
  if (!result) {
    return {
      activeMatch: null,
      currentMatchIndex: 0,
      matchCount: 0,
      requestedWindowIndexes: emptyWindowIndexes,
      windowMatches: null,
    };
  }

  const { matchCount } = visibility;
  const currentMatchIndex = reconcileMatchIndex(currentIndex, matchCount);
  if (matchCount === 0) {
    return {
      activeMatch: null,
      currentMatchIndex,
      matchCount,
      requestedWindowIndexes: emptyWindowIndexes,
      windowMatches: [],
    };
  }

  const precedingMatches = Math.floor(searchResultWindowSize / 4);
  const windowStart = Math.max(
    0,
    Math.min(currentMatchIndex - precedingMatches, matchCount - searchResultWindowSize),
  );
  const windowEnd = Math.min(matchCount, windowStart + searchResultWindowSize);
  const requestedWindowIndexes = new Float64Array(windowEnd - windowStart);
  for (let visibleIndex = windowStart; visibleIndex < windowEnd; visibleIndex += 1) {
    requestedWindowIndexes[visibleIndex - windowStart] = globalMatchIndexAt(
      visibility,
      visibleIndex,
    );
  }

  const activeGlobalIndex = globalMatchIndexAt(visibility, currentMatchIndex);
  const activeWindowPosition = findWindowPosition(result.window.matchIndexes, activeGlobalIndex);
  const windowMatches = result.window.matches.filter((_, index) => {
    const globalIndex = result.window.matchIndexes[index];
    return globalIndex !== undefined && isGlobalMatchVisible(visibility, globalIndex);
  });

  return {
    activeMatch: result.window.matches[activeWindowPosition] ?? null,
    currentMatchIndex,
    matchCount,
    requestedWindowIndexes,
    windowMatches,
  };
};
