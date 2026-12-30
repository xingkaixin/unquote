import { formatJsonValueLabel, maxStringValueLabelLength } from "./json-walk";
import { isArrayElementPath } from "./path-codec";
import type { TreeRow } from "./tree";

export type DisplayRowKind = "value" | "open" | "close" | "empty" | "collapsed";

export interface DisplayTreeRow {
  id: string;
  source: TreeRow;
  kind: DisplayRowKind;
  depth: number;
  keyLabel: string | null;
  valueText: string;
  comma: boolean;
  showToggle: boolean;
  displayIndex?: number | undefined;
  interactiveIndex?: number | undefined;
}

const isContainer = (row: TreeRow) => row.kind === "object" || row.kind === "array";

export const getDisplayKeyLabel = (row: TreeRow) => {
  if (row.pathText === "$" || (row.isArrayElement ?? isArrayElementPath(row.pathText))) {
    return null;
  }

  return row.keyLabel;
};

const getContainerOpen = (row: TreeRow) => (row.kind === "array" ? "[" : "{");

const getContainerClose = (row: TreeRow) => (row.kind === "array" ? "]" : "}");

const getEmptyContainer = (row: TreeRow) => (row.kind === "array" ? "[]" : "{}");

export const getCollapsedValue = (row: TreeRow) => {
  const rawString = row.node.rawString;
  if (typeof rawString === "string") {
    return formatJsonValueLabel(
      { kind: "string", value: rawString, childCount: 0 },
      maxStringValueLabelLength,
    );
  }

  return row.valueLabel;
};

export const buildDisplayRows = (rows: TreeRow[]): DisplayTreeRow[] => {
  const displayRows: DisplayTreeRow[] = [];
  const openStack: TreeRow[] = [];
  let nextInteractiveIndex = 0;

  const closeUntilSiblingScope = (currentDepth: number) => {
    while (openStack.length > 0 && openStack[openStack.length - 1]!.depth >= currentDepth) {
      const source = openStack.pop()!;
      displayRows.push({
        id: `${source.id}:close`,
        source,
        kind: "close",
        depth: source.depth,
        keyLabel: null,
        valueText: getContainerClose(source),
        comma: source.depth === currentDepth,
        showToggle: false,
        displayIndex: displayRows.length,
        interactiveIndex: -1,
      });
    }
  };

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    closeUntilSiblingScope(row.depth);

    const nextRow = rows[index + 1];
    const hasVisibleChildren = isContainer(row) && row.expanded && nextRow?.depth === row.depth + 1;
    const comma = nextRow?.depth === row.depth;
    const displayIndex = displayRows.length;
    const interactiveIndex = nextInteractiveIndex;
    nextInteractiveIndex += 1;

    if (hasVisibleChildren) {
      displayRows.push({
        id: row.id,
        source: row,
        kind: "open",
        depth: row.depth,
        keyLabel: getDisplayKeyLabel(row),
        valueText: getContainerOpen(row),
        comma: false,
        showToggle: row.wasStringified,
        displayIndex,
        interactiveIndex,
      });
      openStack.push(row);
      continue;
    }

    if (isContainer(row) && row.wasStringified && !row.expanded) {
      displayRows.push({
        id: row.id,
        source: row,
        kind: "collapsed",
        depth: row.depth,
        keyLabel: getDisplayKeyLabel(row),
        valueText: getCollapsedValue(row),
        comma,
        showToggle: true,
        displayIndex,
        interactiveIndex,
      });
      continue;
    }

    if (isContainer(row)) {
      displayRows.push({
        id: row.id,
        source: row,
        kind: "empty",
        depth: row.depth,
        keyLabel: getDisplayKeyLabel(row),
        valueText: getEmptyContainer(row),
        comma,
        showToggle: row.wasStringified,
        displayIndex,
        interactiveIndex,
      });
      continue;
    }

    displayRows.push({
      id: row.id,
      source: row,
      kind: "value",
      depth: row.depth,
      keyLabel: getDisplayKeyLabel(row),
      valueText: row.valueLabel,
      comma,
      showToggle: false,
      displayIndex,
      interactiveIndex,
    });
  }

  while (openStack.length > 0) {
    const source = openStack.pop()!;
    displayRows.push({
      id: `${source.id}:close`,
      source,
      kind: "close",
      depth: source.depth,
      keyLabel: null,
      valueText: getContainerClose(source),
      comma: false,
      showToggle: false,
      displayIndex: displayRows.length,
      interactiveIndex: -1,
    });
  }

  return displayRows;
};

export const getDisplayValueClassName = (row: DisplayTreeRow) => {
  if (row.kind === "open" || row.kind === "close" || row.kind === "empty") {
    return "text-text-secondary";
  }

  if (row.kind === "collapsed") {
    return "text-code-string";
  }

  return getValueClassName(row.source);
};

export const getValueClassName = (row: TreeRow) => {
  switch (row.kind) {
    case "string":
      return "text-code-string";
    case "number":
      return "text-code-number";
    case "boolean":
      return "text-code-boolean";
    case "null":
      return "text-code-null";
    case "object":
    case "array":
      return "text-text-tertiary";
    default:
      return "text-text-secondary";
  }
};
