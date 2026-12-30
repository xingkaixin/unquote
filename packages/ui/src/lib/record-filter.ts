import type { JsonNode, JsonlRecord } from "@unquote/core";
import { hasJsonNodeChildren, isParsed, isStringifiedNode } from "@unquote/core";
import { emptyMatchLineIndex, isMatchLineIndex } from "./match-line-index";
import type { MatchLineNumbers } from "./match-line-index";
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

export const filterRecords = (
  records: JsonlRecord[],
  mode: RecordFilterMode,
  matchLineNumbers: MatchLineNumbers | null,
  insights: Pick<ReadonlyMap<string, RecordInsight>, "get"> = new Map(),
) => {
  if (mode === "all") {
    return records;
  }

  if (mode === "matches") {
    return filterMatchedRecords(records, matchLineNumbers ?? emptyMatchLineIndex);
  }

  if (mode === "errors") {
    return records.filter(
      (record) => !isParsed(record) || insights.get(record.id)?.kind === "error",
    );
  }

  if (mode === "nested") {
    return records.filter((record) => (insights.get(record.id)?.nestedJsonCount ?? 0) > 0);
  }

  if (mode === "tool") {
    return records.filter((record) => insights.get(record.id)?.kind === "tool");
  }

  if (mode === "message") {
    return records.filter((record) => insights.get(record.id)?.kind === "message");
  }

  if (mode === "events") {
    return records.filter((record) => insights.get(record.id)?.kind === "event");
  }

  return records;
};
