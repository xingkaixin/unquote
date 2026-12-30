import type { JsonlRecord } from "@unquote/core";
import CaretRightIcon from "@phosphor-icons/core/regular/caret-right.svg?solid";
import CopyIcon from "@phosphor-icons/core/regular/copy.svg?solid";
import FileXIcon from "@phosphor-icons/core/regular/file-x.svg?solid";
import type { JSX } from "@solidjs/web";
import { For, Show, createEffect, createMemo, createSignal } from "solid-js";
import { useTranslation } from "../i18n/context";
import { preferredScrollBehavior } from "../lib/motion-preference";
import { isPathWithin } from "../lib/path-codec";
import { measurePerfFn } from "../lib/perf";
import type { SearchMatch, TextRange } from "../lib/record-search";
import type { RecordViewActions } from "../lib/record-view";
import {
  resolvePathScrollIndex,
  targetsPathInRecord,
  type ScrollIntent,
} from "../lib/scroll-intent";
import type { DomEvent } from "../lib/solid-events";
import { createVirtualizer } from "../lib/solid-virtualizer";
import { buildDisplayRows, getDisplayValueClassName } from "../lib/tree-display";
import type { DisplayTreeRow } from "../lib/tree-display";
import { buildRecordRows } from "../lib/tree";
import type { TreeRow } from "../lib/tree";
import { Button } from "./button";

const virtualizationRowThreshold = 180;

const rowEstimateSize = 24;

const emptyDisplayRows: DisplayTreeRow[] = [];

const findInteractiveIndex = (rows: readonly DisplayTreeRow[], start: number, step: 1 | -1) => {
  for (let index = start; index >= 0 && index < rows.length; index += step) {
    if (rows[index]!.kind !== "close") {
      return index;
    }
  }
  return -1;
};

interface JsonTreeProps {
  record: JsonlRecord;
  expandedStringifiedPaths: ReadonlySet<string>;
  searchMatches: SearchMatch[];
  activeMatchPath: string | null;
  scrollIntent: ScrollIntent | null;
  selectedPath: string | null;
  bottomBarInset?: boolean | undefined;
  actions: RecordViewActions;
}

export const JsonTree = (props: JsonTreeProps) => {
  const { t } = useTranslation();
  const [scrollElement, setScrollElement] = createSignal<HTMLDivElement | null>(null);
  const failedRecord = createMemo(() => (props.record.status === "failed" ? props.record : null));
  const activeScrollElement = createMemo(() => (failedRecord() ? null : scrollElement()));
  const rows = createMemo(() =>
    measurePerfFn("recordRows:build", () =>
      buildRecordRows(props.record, props.expandedStringifiedPaths),
    ),
  );
  const displayRows = createMemo(() => buildDisplayRows(rows()));
  const interactiveCount = createMemo(() => {
    const current = displayRows();
    const lastIndex = findInteractiveIndex(current, current.length - 1, -1);
    return lastIndex === -1 ? 0 : (current[lastIndex]!.interactiveIndex ?? lastIndex) + 1;
  });
  const firstInteractiveRowId = createMemo(() => {
    const current = displayRows();
    const firstIndex = findInteractiveIndex(current, 0, 1);
    return firstIndex === -1 ? undefined : current[firstIndex]!.id;
  });
  const [activeRowId, setActiveRowId] = createSignal<string | undefined>(undefined);
  let lastActivatedScrollIntent: ScrollIntent | null = null;
  let lastSyncedSelectedRowId: string | null = null;
  // Avoid allocating O(N) id->index Maps on every Expand All; active navigation
  // and clicks maintain a display-index hint for O(1) lookups with a linear
  // fallback only after the row set shifts underneath an existing selection.
  let hintDisplayIndex = -1;

  const findInteractiveDisplayIndex = (
    currentDisplayRows: readonly DisplayTreeRow[],
    rowId: string | undefined,
  ) => {
    if (rowId === undefined) {
      return -1;
    }
    const hinted = currentDisplayRows[hintDisplayIndex];
    if (hinted && hinted.kind !== "close" && hinted.id === rowId) {
      return hintDisplayIndex;
    }
    for (let index = 0; index < currentDisplayRows.length; index += 1) {
      const candidate = currentDisplayRows[index]!;
      if (candidate.kind !== "close" && candidate.id === rowId) {
        hintDisplayIndex = index;
        return index;
      }
    }
    return -1;
  };

  const resolvedActiveRowId = createMemo(() => {
    const current = activeRowId();
    if (current === undefined) {
      return firstInteractiveRowId();
    }
    return findInteractiveDisplayIndex(displayRows(), current) !== -1
      ? current
      : firstInteractiveRowId();
  });

  const searchMatchMap = createMemo(() => {
    const map = new Map<string, SearchMatch>();
    for (const match of props.searchMatches) {
      map.set(match.pathText, match);
    }
    return map;
  });

  const [scrollPaddingEnd, setScrollPaddingEnd] = createSignal(0);

  createEffect(
    () => ({
      bottomBarInset: props.bottomBarInset ?? false,
      scroller: activeScrollElement(),
    }),
    ({ bottomBarInset, scroller }) => {
      if (!bottomBarInset || !scroller) {
        setScrollPaddingEnd(0);
        return;
      }

      const measure = () => {
        if (scroller.clientHeight <= 0) {
          setScrollPaddingEnd(0);
          return;
        }
        const style = window.getComputedStyle(scroller);
        const raw = parseFloat(style.scrollPaddingBottom) || 0;
        setScrollPaddingEnd(Math.min(raw, Math.max(0, scroller.clientHeight - rowEstimateSize)));
      };

      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(scroller);
      return () => observer.disconnect();
    },
  );

  const shouldVirtualize = createMemo(() => displayRows().length > virtualizationRowThreshold);
  const rowVirtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>(() => {
    const currentDisplayRows = displayRows();
    const scroller = activeScrollElement();
    return {
      count: currentDisplayRows.length,
      getScrollElement: () => scroller,
      getItemKey: (index) => currentDisplayRows[index]?.id ?? index,
      estimateSize: () => rowEstimateSize,
      overscan: 12,
      scrollPaddingEnd: scrollPaddingEnd(),
      measureElement: (element, entry) =>
        entry?.borderBoxSize?.[0]?.blockSize ||
        element?.getBoundingClientRect().height ||
        rowEstimateSize,
      enabled: !failedRecord() && shouldVirtualize(),
    };
  });

  const activeDescendantId = createMemo(() => {
    const currentActive = resolvedActiveRowId();
    if (!shouldVirtualize() || currentActive === undefined) {
      return currentActive;
    }
    const currentDisplayRows = displayRows();
    return rowVirtualizer
      .getVirtualItems()
      .some(({ index }) => currentDisplayRows[index]?.id === currentActive)
      ? currentActive
      : undefined;
  });

  const toggleRow = (row: DisplayTreeRow) => {
    if (props.record.status === "preview") {
      props.actions.requestFullRecord(props.record);
    }
    props.actions.togglePath(props.record.id, row.source.pathText);
  };

  const selectNode = (row: TreeRow) => {
    props.actions.selectNode(props.record, row);
  };

  const activateRow = (row: DisplayTreeRow) => {
    hintDisplayIndex = row.displayIndex ?? -1;
    setActiveRowId(row.id);
  };

  const handleTreeKeyDown = (event: DomEvent<HTMLDivElement, KeyboardEvent>) => {
    const currentDisplayRows = displayRows();
    const currentActiveId = resolvedActiveRowId();
    const resolvedIndex = findInteractiveDisplayIndex(currentDisplayRows, currentActiveId);
    const currentIndex =
      resolvedIndex === -1 ? findInteractiveIndex(currentDisplayRows, 0, 1) : resolvedIndex;
    const activeRow = currentDisplayRows[currentIndex];
    if (!activeRow) {
      return;
    }

    let nextIndex: number | undefined;
    switch (event.key) {
      case "ArrowDown": {
        const next = findInteractiveIndex(currentDisplayRows, currentIndex + 1, 1);
        nextIndex = next === -1 ? currentIndex : next;
        break;
      }
      case "ArrowUp": {
        const prev = findInteractiveIndex(currentDisplayRows, currentIndex - 1, -1);
        nextIndex = prev === -1 ? currentIndex : prev;
        break;
      }
      case "Home":
        nextIndex = findInteractiveIndex(currentDisplayRows, 0, 1);
        break;
      case "End":
        nextIndex = findInteractiveIndex(currentDisplayRows, currentDisplayRows.length - 1, -1);
        break;
      case "ArrowRight":
        if (activeRow.showToggle && !activeRow.source.expanded) {
          toggleRow(activeRow);
        } else if (activeRow.kind === "open") {
          const firstChildIndex = findInteractiveIndex(currentDisplayRows, currentIndex + 1, 1);
          if (
            firstChildIndex !== -1 &&
            currentDisplayRows[firstChildIndex]!.depth > activeRow.depth
          ) {
            nextIndex = firstChildIndex;
          }
        }
        break;
      case "ArrowLeft":
        if (activeRow.showToggle && activeRow.source.expanded) {
          toggleRow(activeRow);
        } else {
          for (let index = currentIndex - 1; index >= 0; index -= 1) {
            const candidate = currentDisplayRows[index]!;
            if (candidate.kind !== "close" && candidate.depth < activeRow.depth) {
              nextIndex = index;
              break;
            }
          }
        }
        break;
      case "Enter":
      case " ":
        selectNode(activeRow.source);
        break;
      default:
        return;
    }

    event.preventDefault();
    if (nextIndex !== undefined && nextIndex >= 0) {
      const nextRowId = currentDisplayRows[nextIndex]!.id;
      hintDisplayIndex = nextIndex;
      setActiveRowId(nextRowId);
      if (shouldVirtualize()) {
        rowVirtualizer.scrollToIndex(nextIndex, { align: "auto" });
      } else {
        document.getElementById(nextRowId)?.scrollIntoView({ block: "nearest" });
      }
    }
  };

  createEffect(
    () => ({
      recordId: props.record.id,
      selectedPath: props.selectedPath,
      currentDisplayRows: displayRows(),
    }),
    ({ recordId, selectedPath, currentDisplayRows }) => {
      const rowId = selectedPath ? `${recordId}:${selectedPath}` : null;
      if (!rowId) {
        lastSyncedSelectedRowId = null;
        return;
      }
      if (rowId !== lastSyncedSelectedRowId) {
        const index = findInteractiveDisplayIndex(currentDisplayRows, rowId);
        if (index !== -1) {
          lastSyncedSelectedRowId = rowId;
          setActiveRowId(rowId);
        }
      }
    },
  );

  createEffect(
    () => ({
      scrollIntent: props.scrollIntent,
      recordId: props.record.id,
      currentDisplayRows: displayRows(),
      virtualized: shouldVirtualize(),
      scroller: activeScrollElement(),
    }),
    ({ scrollIntent, recordId, currentDisplayRows, virtualized, scroller }) => {
      if (!targetsPathInRecord(scrollIntent, recordId)) {
        return;
      }

      const index = resolvePathScrollIndex(currentDisplayRows, recordId, scrollIntent);
      if (index === -1) {
        return;
      }

      const targetRowId = currentDisplayRows[index]!.id;
      if (lastActivatedScrollIntent !== scrollIntent) {
        lastActivatedScrollIntent = scrollIntent;
        hintDisplayIndex = index;
        setActiveRowId(targetRowId);
      }

      if (!scroller) {
        return;
      }

      const frame = requestAnimationFrame(() => {
        if (virtualized) {
          rowVirtualizer.scrollToIndex(index, { align: "center" });
        } else {
          const element = document.getElementById(targetRowId);
          element?.scrollIntoView({ block: "center", behavior: preferredScrollBehavior() });
        }
      });

      return () => cancelAnimationFrame(frame);
    },
  );

  return (
    <Show
      when={failedRecord()}
      fallback={
        <div
          ref={(el) => setScrollElement(el)}
          data-tree-scroller=""
          data-bottom-inset={props.bottomBarInset ? "" : undefined}
          class="group/tree min-h-0 flex-1 overflow-auto py-2 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
          role="tree"
          aria-label={props.record.summary}
          aria-activedescendant={activeDescendantId()}
          tabindex={0}
          onKeyDown={handleTreeKeyDown}
        >
          <Show
            when={shouldVirtualize()}
            fallback={
              <div role="presentation">
                <For
                  each={shouldVirtualize() ? emptyDisplayRows : displayRows()}
                  keyed={(row) => row.id}
                >
                  {(row) => (
                    <RowItem
                      row={row()}
                      searchMatch={
                        row().kind === "close"
                          ? undefined
                          : searchMatchMap().get(row().source.pathText)
                      }
                      isActiveMatch={
                        row().kind !== "close" && props.activeMatchPath === row().source.pathText
                      }
                      isSelected={
                        props.selectedPath
                          ? isPathWithin(row().source.pathText, props.selectedPath)
                          : false
                      }
                      isSelectedAnchor={props.selectedPath === row().source.pathText}
                      isActiveDescendant={row().id === resolvedActiveRowId()}
                      onSelectNode={selectNode}
                      onActivate={activateRow}
                      onTogglePath={toggleRow}
                    />
                  )}
                </For>
              </div>
            }
          >
            <div
              role="presentation"
              class="relative w-full"
              style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
              <For each={rowVirtualizer.getVirtualItems()}>
                {(virtualRow) => (
                  <Show when={displayRows()[virtualRow.index]}>
                    {(row) => (
                      <RowItem
                        row={row()}
                        virtualized
                        virtualIndex={virtualRow.index}
                        collectionSize={interactiveCount()}
                        positionInSet={(row().interactiveIndex ?? -1) + 1}
                        style={{ transform: `translateY(${virtualRow.start}px)` }}
                        measureRef={rowVirtualizer.measureElement}
                        searchMatch={
                          row().kind === "close"
                            ? undefined
                            : searchMatchMap().get(row().source.pathText)
                        }
                        isActiveMatch={
                          row().kind !== "close" && props.activeMatchPath === row().source.pathText
                        }
                        isSelected={
                          props.selectedPath
                            ? isPathWithin(row().source.pathText, props.selectedPath)
                            : false
                        }
                        isSelectedAnchor={props.selectedPath === row().source.pathText}
                        isActiveDescendant={row().id === resolvedActiveRowId()}
                        onSelectNode={selectNode}
                        onActivate={activateRow}
                        onTogglePath={toggleRow}
                      />
                    )}
                  </Show>
                )}
              </For>
            </div>
          </Show>
        </div>
      }
    >
      {(failed) => (
        <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div class="flex flex-col gap-2 border-b border-border bg-surface-100 px-4 py-[11px] sm:flex-row sm:items-center sm:justify-between">
            <div class="flex min-w-0 items-center gap-2">
              <span class="font-mono text-[11px] text-text-secondary">#{failed().lineNumber}</span>
              <span
                class="size-[7px] shrink-0 rounded-full"
                style={{ background: "var(--dot-error)" }}
              />
              <span class="font-mono text-[10.5px] uppercase tracking-[var(--tracking-tag)] text-error">
                {t("error.parseFailed")}
              </span>
              <span class="min-w-0 truncate text-[11px] text-text-secondary">
                {failed().summary}
              </span>
            </div>
            <div class="flex flex-wrap items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => props.actions.copyRawLine(failed())}>
                <CopyIcon class="size-3" />
                {t("error.copyRawLine")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => props.actions.copyError(failed())}>
                <CopyIcon class="size-3" />
                {t("error.copyDetails")}
              </Button>
            </div>
          </div>
          <div class="flex flex-col gap-2 px-4 py-3">
            <div class="flex flex-wrap items-center gap-2 font-mono text-[11px]">
              <span class="inline-flex items-center gap-1 text-error">
                <FileXIcon class="size-3" />
                {t("error.parseFailed")}
              </span>
              <Show when={failed().errorMeta}>
                {(errorMeta) => (
                  <span class="rounded-sm border border-border px-1.5 py-0.5 text-text-secondary">
                    {t("error.location", { line: errorMeta().line, column: errorMeta().column })}
                  </span>
                )}
              </Show>
            </div>
            <div class="min-w-0 break-words font-mono text-[11px] leading-5 text-text-secondary">
              {failed().error ?? t("error.parseFailed")}
            </div>
            <Show when={failed().errorMeta}>
              {(errorMeta) => (
                <div class="flex flex-col gap-1.5">
                  <div class="text-[10px] font-medium uppercase tracking-wide text-text-tertiary">
                    {t("error.rawLine")}
                  </div>
                  <pre class="max-h-28 overflow-auto whitespace-pre-wrap break-all border border-border bg-surface-100 px-2 py-1.5 font-mono text-[10px] leading-5 text-text-secondary">
                    {failed().rawLine}
                  </pre>
                  <div class="text-[10px] font-medium uppercase tracking-wide text-text-tertiary">
                    {t("error.context")}
                  </div>
                  <pre class="max-h-36 overflow-auto whitespace-pre-wrap break-all border border-border bg-surface-100 px-2 py-1.5 font-mono text-[10px] leading-5 text-text-secondary">
                    {errorMeta().context}
                  </pre>
                </div>
              )}
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
};

interface HighlightTextProps {
  text: string;
  ranges: TextRange[];
  isActive: boolean;
}

interface HighlightSegment {
  text: string;
  highlighted: boolean;
}

const HighlightText = (props: HighlightTextProps) => {
  const segments = createMemo<HighlightSegment[]>(() => {
    const text = props.text;
    const ranges = props.ranges;
    if (ranges.length === 0) {
      return [];
    }

    const result: HighlightSegment[] = [];
    let lastEnd = 0;

    for (const range of ranges) {
      if (range.start > lastEnd) {
        result.push({ text: text.slice(lastEnd, range.start), highlighted: false });
      }
      result.push({ text: text.slice(range.start, range.end), highlighted: true });
      lastEnd = range.end;
    }

    if (lastEnd < text.length) {
      result.push({ text: text.slice(lastEnd), highlighted: false });
    }

    return result;
  });

  return (
    <Show when={segments().length > 0} fallback={props.text}>
      <For each={segments()}>
        {(segment) => (
          <Show when={segment.highlighted} fallback={<span>{segment.text}</span>}>
            <mark
              class={
                props.isActive
                  ? "bg-accent/45 font-medium ring-1 ring-accent/70"
                  : "bg-accent/25 font-medium"
              }
            >
              {segment.text}
            </mark>
          </Show>
        )}
      </For>
    </Show>
  );
};

const clampRanges = (ranges: TextRange[], textLength: number) =>
  ranges.flatMap((range) =>
    range.start < textLength ? [{ start: range.start, end: Math.min(range.end, textLength) }] : [],
  );

interface RowItemProps {
  row: DisplayTreeRow;
  searchMatch?: SearchMatch | undefined;
  isActiveMatch: boolean;
  isSelected: boolean;
  isSelectedAnchor: boolean;
  isActiveDescendant: boolean;
  onSelectNode: (row: TreeRow) => void;
  onActivate: (row: DisplayTreeRow) => void;
  onTogglePath: (row: DisplayTreeRow) => void;
  virtualized?: boolean | undefined;
  virtualIndex?: number | undefined;
  collectionSize?: number | undefined;
  positionInSet?: number | undefined;
  style?: JSX.CSSProperties | undefined;
  measureRef?: ((node: HTMLDivElement | null) => void) | undefined;
}

const RowItem = (props: RowItemProps) => {
  let rowEl: HTMLDivElement | null = null;

  const valueRanges = createMemo(() => {
    const row = props.row;
    const searchMatch = props.searchMatch;
    return row.kind === "value" && searchMatch?.valueRanges.length
      ? clampRanges(searchMatch.valueRanges, row.valueText.length)
      : [];
  });

  createEffect(
    () => {
      const measureRef = props.measureRef;
      if (!measureRef) {
        return null;
      }
      // Only re-measure when this row's rendered content geometry can change,
      // not on selection, active-match, or virtualIndex shifts.
      return {
        measureRef,
        kind: props.row.kind,
        valueText: props.row.valueText,
        hasValueHighlight: valueRanges().length > 0,
      };
    },
    (current) => {
      if (!current || !rowEl) {
        return;
      }
      current.measureRef(rowEl);
      return () => {
        if (rowEl && !rowEl.isConnected) {
          current.measureRef(null);
        }
      };
    },
  );
  const rowTone = () =>
    props.isActiveMatch
      ? "bg-accent-soft"
      : props.searchMatch
        ? "bg-[color-mix(in_srgb,var(--color-accent)_6%,transparent)]"
        : props.isSelected
          ? "bg-accent-soft"
          : props.row.source.insideStringified
            ? props.row.source.stringifiedDepth >= 2
              ? "bg-accent-soft"
              : "bg-unquote-soft hover:bg-surface-50"
            : "hover:bg-surface-50";
  // The accent bar marks the active match or deep L2+ unquoted seams; the teal
  // unquote seam marks L1 payloads unwrapped out of escaped strings.
  const railTone = () =>
    props.isActiveMatch || props.isSelectedAnchor
      ? "shadow-[inset_3px_0_0_var(--color-accent)]"
      : props.row.source.insideStringified
        ? props.row.source.stringifiedDepth >= 2
          ? "shadow-[inset_3px_0_0_var(--color-accent)]"
          : "shadow-[inset_3px_0_0_var(--color-unquote)]"
        : "";
  const activeDescendantTone = () =>
    props.isActiveDescendant
      ? "group-focus-visible/tree:outline group-focus-visible/tree:outline-1 group-focus-visible/tree:-outline-offset-1 group-focus-visible/tree:outline-accent"
      : "";

  return (
    <div
      ref={(el) => {
        rowEl = el;
      }}
      id={props.row.id}
      data-index={props.virtualIndex}
      class={`group flex min-h-[24px] w-full items-start px-4 ${
        props.virtualized ? "absolute left-0 top-0" : ""
      } ${props.row.kind === "close" ? "cursor-default" : "cursor-pointer"} ${rowTone()} ${railTone()} ${activeDescendantTone()}`}
      style={props.style}
      onClick={(event) => {
        const row = props.row;
        if (row.kind === "close") {
          return;
        }

        props.onActivate(row);
        if (event.target instanceof Element && event.target.closest("[data-tree-toggle]")) {
          props.onTogglePath(row);
          return;
        }
        props.onSelectNode(row.source);
      }}
      role={props.row.kind === "close" ? "presentation" : "treeitem"}
      aria-level={props.row.kind === "close" ? undefined : props.row.depth + 1}
      aria-selected={
        props.row.kind === "close" ? undefined : props.isSelectedAnchor ? "true" : "false"
      }
      aria-expanded={
        props.row.showToggle ? (props.row.source.expanded ? "true" : "false") : undefined
      }
      aria-setsize={props.row.kind === "close" ? undefined : props.collectionSize}
      aria-posinset={props.row.kind === "close" ? undefined : props.positionInSet}
      tabindex={props.row.kind === "close" ? undefined : -1}
    >
      <span style={{ width: `${props.row.depth * 16}px` }} class="shrink-0" />
      <div class="flex min-w-0 flex-1 items-start py-0.5">
        <Show when={props.row.showToggle} fallback={<span class="w-[21px] shrink-0" />}>
          <span
            data-tree-toggle=""
            aria-hidden="true"
            class={`relative mr-1.5 mt-0.5 inline-flex size-[15px] shrink-0 items-center justify-center rounded-xs border before:absolute before:-inset-[5px] before:content-[''] ${
              props.row.source.stringifiedDepth >= 2
                ? "border-accent bg-accent-soft text-accent"
                : "border-unquote bg-unquote-soft text-unquote"
            }`}
          >
            <CaretRightIcon
              class={`uq-motion-transform size-2.5 transition-transform ${
                props.row.source.expanded ? "rotate-90" : ""
              }`}
            />
          </span>
        </Show>
        <Show when={props.row.keyLabel}>
          {(keyLabel) => (
            <>
              <span class="font-mono text-[11.5px] leading-[1.85] text-code-key">"</span>
              <span class="font-mono text-[11.5px] leading-[1.85] text-code-key">
                <Show
                  when={props.searchMatch?.keyRanges.length}
                  fallback={
                    <Show when={props.searchMatch?.pathRanges.length} fallback={keyLabel()}>
                      <HighlightText
                        text={keyLabel()}
                        ranges={[{ start: 0, end: keyLabel().length }]}
                        isActive={props.isActiveMatch}
                      />
                    </Show>
                  }
                >
                  <HighlightText
                    text={keyLabel()}
                    ranges={props.searchMatch?.keyRanges ?? []}
                    isActive={props.isActiveMatch}
                  />
                </Show>
              </span>
              <span class="font-mono text-[11.5px] leading-[1.85] text-code-key">"</span>
              <span class="pr-1 font-mono text-[11.5px] leading-[1.85] text-text-secondary">:</span>
            </>
          )}
        </Show>
        <span
          class={`min-w-0 break-all whitespace-pre-wrap font-mono text-[11.5px] leading-[1.85] ${getDisplayValueClassName(props.row)}`}
        >
          <Show when={valueRanges().length > 0} fallback={props.row.valueText}>
            <HighlightText
              text={props.row.valueText}
              ranges={valueRanges()}
              isActive={props.isActiveMatch}
            />
          </Show>
        </span>
        <Show when={props.row.comma}>
          <span class="font-mono text-[11.5px] leading-[1.85] text-text-secondary">,</span>
        </Show>
        <Show
          when={
            props.row.source.wasStringified &&
            props.row.source.expanded &&
            props.row.kind === "open"
          }
        >
          <span
            aria-hidden="true"
            class={`ml-1.5 mt-0.5 shrink-0 rounded-xs border px-1 font-mono text-[10px] leading-4 ${
              props.row.source.stringifiedDepth >= 2
                ? "border-accent bg-accent-soft text-accent"
                : "border-unquote bg-unquote-soft text-unquote"
            }`}
          >
            {`L${props.row.source.stringifiedDepth}`}
          </span>
        </Show>
      </div>
    </div>
  );
};
