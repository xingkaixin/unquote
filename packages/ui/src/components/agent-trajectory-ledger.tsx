import type { JSX } from "@solidjs/web";
import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createRenderEffect,
  onSettled,
  untrack,
} from "solid-js";
import { useTranslation } from "../i18n/context";
import type { AgentTrajectoryStatus } from "../lib/agent-session";
import {
  truncateTrajectoryDisplayText,
  type AgentTrajectoryLedgerItemRow,
  type AgentTrajectoryLedgerRow,
  type AgentTrajectoryLedgerTurnHeader,
} from "../lib/agent-session/trajectory-presentation";
import { formatClockTime } from "../lib/format";
import { createVirtualizer } from "../lib/solid-virtualizer";
import {
  formatTrajectoryDuration,
  trajectoryKindMessageKey,
  trajectoryRetryValue,
  trajectoryStatusMessageKey,
} from "./agent-trajectory-format";

export const trajectoryLedgerVirtualizationThreshold = 160;

export const trajectoryLedgerRowEstimateSize = 72;

const trajectoryLedgerOverscan = 8;

const emptyLedgerRows: readonly AgentTrajectoryLedgerRow[] = [];

const statusTone: Record<AgentTrajectoryStatus, string> = {
  completed: "border-success text-success",
  running: "border-warning text-warning",
  failed: "border-error text-error",
  aborted: "border-error text-error",
};

const statusTextTone: Record<AgentTrajectoryStatus, string> = {
  completed: "text-success",
  running: "text-warning",
  failed: "text-error",
  aborted: "text-error",
};

interface LedgerRowLayout {
  readonly virtualIndex?: number | undefined;
  readonly style?: JSX.CSSProperties | undefined;
  readonly onMeasure?: ((node: HTMLDivElement | null) => void) | undefined;
}

const rowIdentityKey = (row: AgentTrajectoryLedgerRow) =>
  `${row.type}:${row.type === "turn-header" ? row.group.ordinal : row.item.ordinal}`;

const ledgerRowKey = (row: AgentTrajectoryLedgerRow | undefined, index: number) =>
  row ? rowIdentityKey(row) : index;

const LedgerTurnHeader = (props: LedgerRowLayout & { row: AgentTrajectoryLedgerTurnHeader }) => {
  const i18n = useTranslation();
  let rowEl: HTMLDivElement | null = null;

  const turn = () => props.row.group.turn;
  const label = () => {
    const currentTurn = turn();
    if (currentTurn === null) {
      return i18n.t("trajectory.unassigned");
    }
    return currentTurn.turnIndex === undefined
      ? i18n.t("trajectory.turnUnindexed")
      : i18n.t("trajectory.turn", { turn: currentTurn.turnIndex });
  };
  const facts = createMemo(() => {
    const currentTurn = turn();
    if (!currentTurn) {
      return [];
    }
    const duration = formatTrajectoryDuration(currentTurn.durationMs, i18n.locale);
    return [
      duration,
      i18n.t("trajectory.itemCount", { count: props.row.group.items.length }),
    ].filter(Boolean);
  });
  const apiErrorCount = createMemo(() => {
    let count = 0;
    for (const { item } of props.row.group.items) {
      if (item.kind === "api-error") {
        count += 1;
      }
    }
    return count;
  });

  createEffect(
    () => ({ index: props.virtualIndex, measure: props.onMeasure }),
    ({ measure }) => {
      if (!rowEl || !measure) {
        return;
      }
      measure(rowEl);
      return () => measure(null);
    },
  );

  return (
    <div
      ref={(el) => {
        rowEl = el;
      }}
      role="presentation"
      data-index={props.virtualIndex}
      class={
        props.virtualIndex === undefined ? "px-3 pt-4" : "absolute left-0 top-0 w-full px-3 pt-4"
      }
      style={props.style}
    >
      <div class="flex items-baseline gap-2 border-b border-border pb-1.5">
        <h3 class="uq-label m-0">{label()}</h3>
        <Show when={turn()}>
          {(currentTurn) => (
            <span class={`font-mono text-[10px] ${statusTextTone[currentTurn().status]}`}>
              {i18n.t(trajectoryStatusMessageKey[currentTurn().status])}
            </span>
          )}
        </Show>
        <Show when={apiErrorCount() > 0}>
          <span data-trajectory-turn-api-errors class="font-mono text-[10px] text-warning">
            {i18n.t("trajectory.apiErrorCount", { count: apiErrorCount() })}
          </span>
        </Show>
        <span class="flex-1" />
        <Show when={facts().length > 0}>
          <span class="font-mono text-[10px] text-text-tertiary">{facts().join(" · ")}</span>
        </Show>
      </div>
    </div>
  );
};

const LedgerItemRow = (
  props: LedgerRowLayout & {
    row: AgentTrajectoryLedgerItemRow;
    selected: boolean;
    onSelectItem: (itemId: string) => void;
    onSetItemRef?: ((itemId: string, node: HTMLDivElement) => void) | undefined;
    onClearItemRef?: ((itemId: string, node: HTMLDivElement) => void) | undefined;
  },
) => {
  const i18n = useTranslation();
  let rowEl: HTMLDivElement | null = null;
  let registeredId: string | undefined;

  const syncItemRef = (nextId: string) => {
    if (!rowEl || nextId === registeredId) {
      return;
    }
    if (registeredId !== undefined) {
      props.onClearItemRef?.(registeredId, rowEl);
    }
    registeredId = nextId;
    props.onSetItemRef?.(nextId, rowEl);
  };

  createRenderEffect(
    () => props.row.item.item.id,
    (nextId) => {
      syncItemRef(nextId);
    },
  );

  createEffect(
    () => ({ index: props.virtualIndex, measure: props.onMeasure }),
    ({ measure }) => {
      if (!rowEl || !measure) {
        return;
      }
      measure(rowEl);
      return () => measure(null);
    },
  );

  onSettled(() => () => {
    if (rowEl && registeredId !== undefined) {
      props.onClearItemRef?.(registeredId, rowEl);
    }
    rowEl = null;
  });

  const item = () => props.row.item.item;
  const kind = () => i18n.t(trajectoryKindMessageKey[item().kind]);
  const status = () => i18n.t(trajectoryStatusMessageKey[item().status]);
  const toolName = () => {
    const current = item();
    return current.kind === "tool" && current.toolName
      ? truncateTrajectoryDisplayText(current.toolName)
      : undefined;
  };
  const summary = () => truncateTrajectoryDisplayText(props.row.item.summary) || kind();
  const derivedStep = () => {
    const current = item();
    return current.kind === "assistant" || current.kind === "reasoning" ? current.step : undefined;
  };
  const retry = () => {
    const current = item();
    return current.kind === "api-error" ? trajectoryRetryValue(current, i18n.t) : "";
  };
  const metadata = createMemo(() => {
    const current = item();
    const turnIndex = current.turnIndex ?? props.row.group.turn?.turnIndex;
    const time = formatClockTime(current.timestamp, i18n.locale);
    const duration =
      current.kind === "tool" ? formatTrajectoryDuration(current.durationMs, i18n.locale) : "";
    const callId =
      current.kind === "tool" && current.callId
        ? truncateTrajectoryDisplayText(current.callId)
        : undefined;
    return [
      i18n.t("trajectory.line", { line: current.lineNumber }),
      turnIndex === undefined ? "" : i18n.t("trajectory.turn", { turn: turnIndex }),
      time,
      duration ? `${i18n.t("trajectory.duration")}: ${duration}` : "",
      callId ? `${i18n.t("trajectory.callId")}: ${callId}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  });

  return (
    <div
      ref={(el) => {
        rowEl = el;
        syncItemRef(untrack(() => props.row.item.item.id));
      }}
      role="listitem"
      aria-setsize={props.row.setSize}
      aria-posinset={props.row.positionInSet}
      data-index={props.virtualIndex}
      class={props.virtualIndex === undefined ? "px-2" : "absolute left-0 top-0 w-full px-2"}
      style={props.style}
    >
      <button
        type="button"
        data-trajectory-item-token={props.row.item.ordinal}
        aria-current={props.selected ? "true" : undefined}
        aria-label={`${kind()}: ${summary()}`}
        class={`flex min-h-[72px] w-full min-w-0 flex-col gap-1.5 rounded-md border border-transparent px-3 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
          props.selected ? "border-accent bg-accent-soft" : "hover:bg-surface-200"
        }`}
        onClick={() => props.onSelectItem(item().id)}
      >
        <span class="flex min-w-0 items-center gap-2">
          <span class="shrink-0 text-[12px] font-medium text-text-primary">{kind()}</span>
          <Show when={toolName()}>
            {(name) => (
              <span class="min-w-0 truncate font-mono text-[11px] text-text-secondary">
                {name()}
              </span>
            )}
          </Show>
          <Show when={derivedStep()}>
            {(step) => (
              <span
                title={i18n.t("trajectory.derivedStepHint")}
                class="min-w-0 truncate font-mono text-[10px] text-text-tertiary"
              >
                {i18n.t("trajectory.derivedStep", { step: step().index })}
                <span class="sr-only">. {i18n.t("trajectory.derivedStepHint")}</span>
              </span>
            )}
          </Show>
          <Show when={retry()}>
            {(retryText) => (
              <span class="min-w-0 truncate font-mono text-[10px] text-warning">
                {i18n.t("trajectory.retry")} {retryText()}
              </span>
            )}
          </Show>
          <span class="flex-1" />
          <span
            class={`shrink-0 rounded-xs border px-1.5 py-0.5 font-mono text-[10px] ${statusTone[item().status]}`}
          >
            {status()}
          </span>
        </span>
        <span title={summary()} class="truncate text-[12px] text-text-secondary">
          {summary()}
        </span>
        <span class="truncate font-mono text-[10px] text-text-tertiary">{metadata()}</span>
      </button>
    </div>
  );
};

const LedgerRow = (
  props: LedgerRowLayout & {
    row: AgentTrajectoryLedgerRow;
    selectedItemId: string | undefined;
    onSelectItem: (itemId: string) => void;
    onSetItemRef?: ((itemId: string, node: HTMLDivElement) => void) | undefined;
    onClearItemRef?: ((itemId: string, node: HTMLDivElement) => void) | undefined;
  },
) => {
  const turnHeaderRow = createMemo(() => (props.row.type === "turn-header" ? props.row : null));
  const itemRow = createMemo(() => (props.row.type === "item" ? props.row : null));

  return (
    <>
      <Show when={turnHeaderRow()}>
        {(headerRow) => (
          <LedgerTurnHeader
            row={headerRow()}
            virtualIndex={props.virtualIndex}
            style={props.style}
            onMeasure={props.onMeasure}
          />
        )}
      </Show>
      <Show when={itemRow()}>
        {(currentItemRow) => (
          <LedgerItemRow
            row={currentItemRow()}
            selected={props.selectedItemId === currentItemRow().item.item.id}
            onSelectItem={props.onSelectItem}
            virtualIndex={props.virtualIndex}
            style={props.style}
            onMeasure={props.onMeasure}
            onSetItemRef={props.onSetItemRef}
            onClearItemRef={props.onClearItemRef}
          />
        )}
      </Show>
    </>
  );
};

const findRowIndexByItemId = (rows: readonly AgentTrajectoryLedgerRow[], itemId: string) => {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.type === "item" && row.item.item.id === itemId) {
      return index;
    }
  }
  return undefined;
};

export interface AgentTrajectoryLedgerProps {
  rows: readonly AgentTrajectoryLedgerRow[];
  selectedItemId: string | undefined;
  onSelectItem: (itemId: string) => void;
}

export const AgentTrajectoryLedger = (props: AgentTrajectoryLedgerProps) => {
  const i18n = useTranslation();
  let scrollEl: HTMLDivElement | null = null;
  const itemRefs = new Map<string, HTMLDivElement>();
  let lastScrolledItemId: string | undefined;

  const shouldVirtualize = createMemo(
    () => props.rows.length > trajectoryLedgerVirtualizationThreshold,
  );
  const rowVirtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>(() => {
    const rows = props.rows;
    return {
      count: rows.length,
      getScrollElement: () => scrollEl,
      estimateSize: () => trajectoryLedgerRowEstimateSize,
      overscan: trajectoryLedgerOverscan,
      getItemKey: (index) => ledgerRowKey(rows[index], index),
      enabled: shouldVirtualize(),
    };
  });

  createEffect(
    () => {
      const selectedItemId = props.selectedItemId;
      return {
        selectedItemId,
        index: selectedItemId ? findRowIndexByItemId(props.rows, selectedItemId) : undefined,
        virtualized: shouldVirtualize(),
      };
    },
    ({ selectedItemId, index, virtualized }) => {
      if (!selectedItemId || index === undefined) {
        lastScrolledItemId = undefined;
        return;
      }
      if (lastScrolledItemId === selectedItemId) {
        return;
      }

      lastScrolledItemId = selectedItemId;
      if (virtualized) {
        rowVirtualizer.scrollToIndex(index, { align: "center" });
        return;
      }

      // Scroll only the ledger container: scrollIntoView would also scroll the
      // page, and its smooth animation is cancelled by the follow-up re-render.
      const container = scrollEl;
      const node = itemRefs.get(selectedItemId);
      if (container && node) {
        const containerRect = container.getBoundingClientRect();
        const nodeRect = node.getBoundingClientRect();
        container.scrollTop +=
          nodeRect.top - containerRect.top - (container.clientHeight - nodeRect.height) / 2;
      }
    },
  );

  const setItemRef = (itemId: string, node: HTMLDivElement) => {
    itemRefs.set(itemId, node);
  };

  const clearItemRef = (itemId: string, node: HTMLDivElement) => {
    if (itemRefs.get(itemId) === node) {
      itemRefs.delete(itemId);
    }
  };

  return (
    <div
      ref={(el) => {
        scrollEl = el;
      }}
      role="list"
      aria-label={i18n.t("trajectory.ledger")}
      class="min-h-0 flex-1 overflow-y-auto pb-3"
    >
      <Switch
        fallback={
          <For each={shouldVirtualize() ? emptyLedgerRows : props.rows} keyed={rowIdentityKey}>
            {(row) => (
              <LedgerRow
                row={row()}
                selectedItemId={props.selectedItemId}
                onSelectItem={props.onSelectItem}
                onSetItemRef={setItemRef}
                onClearItemRef={clearItemRef}
              />
            )}
          </For>
        }
      >
        <Match when={props.rows.length === 0}>
          <p class="m-0 px-3 py-6 text-center text-[12px] text-text-tertiary">
            {i18n.t("trajectory.empty")}
          </p>
        </Match>
        <Match when={shouldVirtualize()}>
          <div
            role="presentation"
            data-trajectory-ledger-virtual
            class="relative w-full"
            style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
          >
            <For each={rowVirtualizer.getVirtualItems()}>
              {(virtualItem) => {
                const row = createMemo(() => props.rows[virtualItem.index]);
                return (
                  <Show when={row()}>
                    {(currentRow) => (
                      <LedgerRow
                        row={currentRow()}
                        selectedItemId={props.selectedItemId}
                        onSelectItem={props.onSelectItem}
                        virtualIndex={virtualItem.index}
                        style={{ transform: `translateY(${virtualItem.start}px)` }}
                        onMeasure={rowVirtualizer.measureElement}
                      />
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Match>
      </Switch>
    </div>
  );
};
