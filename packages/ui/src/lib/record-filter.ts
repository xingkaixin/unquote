import type { JsonNode, JsonlRecord } from "@unquote/core";
import { hasJsonNodeChildren, isParsed, isStringifiedNode } from "@unquote/core";
import { emptyMatchLineIndex, isMatchLineIndex } from "./match-line-index";
import type { MatchLineNumbers } from "./match-line-index";
import type { RecordInsights } from "./record-derivation";
import type { RecordInsight } from "./record-insight";

export type RecordFilterMode =
  | "all"
  | "matches"
  | "errors"
  | "nested"
  | "tool"
  | "message"
  | "events";

export type NestedFilterScope = "all-levels" | "top-level";

const containsStringifiedNode = (node: JsonNode): boolean => {
  if (isStringifiedNode(node)) {
    return true;
  }

  if (!hasJsonNodeChildren(node)) {
    return false;
  }

  return Array.isArray(node.children)
    ? node.children.some(containsStringifiedNode)
    : Object.values(node.children).some(containsStringifiedNode);
};

export const recordContainsStringifiedJson = (record: JsonlRecord) =>
  record.status === "preview" && record.preview
    ? (record.preview.nestedFieldKeys?.length ?? 0) > 0
    : isParsed(record) && containsStringifiedNode(record.node);

const filterMatchedRecords = (records: JsonlRecord[], matchLineNumbers: MatchLineNumbers) => {
  const lineNumbers = isMatchLineIndex(matchLineNumbers)
    ? matchLineNumbers.lineNumbers
    : matchLineNumbers;
  const matchedRecords: JsonlRecord[] = [];
  let matchIndex = 0;
  for (const record of records) {
    while (matchIndex < lineNumbers.length && lineNumbers[matchIndex]! < record.lineNumber) {
      matchIndex += 1;
    }
    if (lineNumbers[matchIndex] === record.lineNumber) {
      matchedRecords.push(record);
    }
  }
  return matchedRecords;
};

type RecordInsightLookup = RecordInsights | Pick<ReadonlyMap<string, RecordInsight>, "get">;

export const filterRecords = (
  records: JsonlRecord[],
  mode: RecordFilterMode,
  matchLineNumbers: MatchLineNumbers | null,
  insights: RecordInsightLookup = new Map(),
) => {
  if (mode === "all") {
    return records;
  }

  if (mode === "matches") {
    return filterMatchedRecords(records, matchLineNumbers ?? emptyMatchLineIndex);
  }

  const getForRecord = "getForRecord" in insights ? insights.getForRecord : undefined;
  const matched: JsonlRecord[] = [];

  if (mode === "errors") {
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index]!;
      const insight = getForRecord ? getForRecord(record, index) : insights.get(record.id);
      if (!isParsed(record) || insight?.kind === "error") {
        matched.push(record);
      }
    }
    return matched;
  }

  if (mode === "nested") {
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index]!;
      const insight = getForRecord ? getForRecord(record, index) : insights.get(record.id);
      if ((insight?.nestedJsonCount ?? 0) > 0) {
        matched.push(record);
      }
    }
    return matched;
  }

  const expectedKind = mode === "events" ? "event" : mode;
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!;
    const insight = getForRecord ? getForRecord(record, index) : insights.get(record.id);
    if (insight?.kind === expectedKind) {
      matched.push(record);
    }
  }
  return matched;
};
