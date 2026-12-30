import type { JsonlRecord } from "@unquote/core";
import { isParsed } from "@unquote/core";
import type { JSX } from "@solidjs/web";
import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { MessageKey } from "../i18n/i18n";
import { formatClockTime } from "../lib/format";
import { preferredScrollBehavior } from "../lib/motion-preference";
import type { RecordInsights } from "../lib/record-derivation";
import type { RecordInsight, RecordInsightKind } from "../lib/record-insight";
import { resolveRecordScrollIndex, type ScrollIntent } from "../lib/scroll-intent";
import { createVirtualizer } from "../lib/solid-virtualizer";

export const recordRailVirtualizationThreshold = 160;

// Rows are three truncated lines, so the virtualizer runs without measuring
// them — which only holds while the rendered row is exactly this tall.
export const railRowHeight = 76;

const emptyRecords: readonly JsonlRecord[] = [];

// The rail always paints the four real RecordInsight kinds plus `error` for
// records that never parsed; the agent-only six-way category split is not
// available for plain JSON and would need a second labelling system.
const kindDot: Record<RecordInsightKind, string> = {
  error: "var(--dot-error)",
  tool: "var(--dot-tool)",
  message: "var(--dot-message)",
  event: "var(--dot-event)",
};

const kindLabel: Record<RecordInsightKind, MessageKey> = {
  error: "insight.kind.error",
  tool: "insight.kind.tool",
  message: "insight.kind.message",
  event: "insight.kind.event",
};

interface RailRowProps {
  record: JsonlRecord;
  insight: RecordInsight | undefined;
  turnIndex: number | undefined;
  active: boolean;
  onSelect: (record: JsonlRecord) => void;
  virtualized?: boolean | undefined;
  virtualIndex?: number | undefined;
  collectionSize?: number | undefined;
  positionInSet?: number | undefined;
  style?: JSX.CSSProperties | undefined;
}

const RailRow = (props: RailRowProps) => {
  const i18n = useTranslation();
  // Memoize derived lookups so streaming wrapper updates do not re-run formatting for unchanged rows.
  const insight = createMemo(() => props.insight);
  const turnIndex = createMemo(() => props.turnIndex);
  const active = createMemo(() => props.active);
  const parsed = () => isParsed(props.record);
  const kind = (): RecordInsightKind => (parsed() ? (insight()?.kind ?? "event") : "error");
  const meta = createMemo(() => {
    const time = formatClockTime(insight()?.timestamp, i18n.locale);
    const turn = turnIndex();
    return [
      i18n.t("rail.line", { line: props.record.lineNumber }),
      time,
      turn === undefined ? "" : i18n.t("rail.turn", { turn }),
    ]
      .filter(Boolean)
      .join(" · ");
  });

  return (
    <div
      role="listitem"
      aria-current={active() ? "true" : undefined}
      aria-setsize={props.collectionSize}
      aria-posinset={props.positionInSet}
      data-index={props.virtualized ? props.virtualIndex : undefined}
      class={props.virtualized ? "absolute left-0 top-0 w-full" : undefined}
      style={props.style}
    >
      <button
        type="button"
        data-record-id={props.record.id}
        onClick={() => props.onSelect(props.record)}
        style={{ height: `${railRowHeight}px` }}
        class={`flex w-full gap-2 overflow-hidden border-b border-l-[3px] border-b-border px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
          active() ? "border-l-accent bg-accent-soft" : "border-l-transparent hover:bg-surface-50"
        }`}
      >
        <span
          class={`min-w-[2.25rem] shrink-0 whitespace-nowrap pt-px font-mono text-[11px] tabular-nums ${
            active() ? "font-medium text-accent" : parsed() ? "text-text-tertiary" : "text-error"
          }`}
        >
          #{props.record.lineNumber}
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex items-center justify-between gap-2">
            <Show when={insight()?.event}>
              {(eventName) => (
                <span
                  class={`min-w-0 truncate font-mono text-[11.5px] font-medium ${
                    active() ? "text-text-primary" : "text-text-secondary"
                  }`}
                >
                  {eventName()}
                </span>
              )}
            </Show>
            <span
              class={`ml-auto flex shrink-0 items-center gap-1.5 text-[10.5px] font-medium ${
                parsed() ? "text-text-tertiary" : "text-error"
              }`}
            >
              <span
                class="size-[7px] shrink-0 rounded-full"
                style={{ background: kindDot[kind()] }}
              />
              {parsed() ? i18n.t(kindLabel[kind()]) : i18n.t("error.parseFailed")}
            </span>
          </span>
          <span class="truncate text-[12px] text-text-secondary">
            {insight()?.title ?? props.record.summary}
          </span>
          <span class="truncate font-mono text-[10.5px] text-text-tertiary">{meta()}</span>
        </span>
      </button>
    </div>
  );
};

export interface RecordRailProps {
  records: readonly JsonlRecord[];
  recordInsights: RecordInsights;
  turnIndexByRecordId: ReadonlyMap<string, number> | null;
  activeRecordId: string | null;
  scrollIntent: ScrollIntent | null;
  onSelect: (record: JsonlRecord) => void;
}

export const RecordRail = (props: RecordRailProps) => {
  const { t } = useTranslation();
  const [scrollEl, setScrollEl] = createSignal<HTMLDivElement | null>(null);
  const shouldVirtualize = createMemo(
    () => props.records.length > recordRailVirtualizationThreshold,
  );
  const rowVirtualizer = createVirtualizer<HTMLDivElement, HTMLElement>(() => {
    const records = props.records;
    const scrollElement = scrollEl();
    return {
      count: records.length,
      getScrollElement: () => scrollElement,
      estimateSize: () => railRowHeight,
      overscan: 12,
      getItemKey: (index) => records[index]?.id ?? index,
      enabled: shouldVirtualize(),
    };
  });

  createEffect(
    () => ({
      records: props.records,
      scrollIntent: props.scrollIntent,
      virtualized: shouldVirtualize(),
      scrollElement: scrollEl(),
    }),
    ({ records, scrollIntent, virtualized, scrollElement }) => {
      if (!scrollElement) {
        return;
      }

      const index = resolveRecordScrollIndex(records, scrollIntent);
      if (index === -1) {
        return;
      }

      const frame = requestAnimationFrame(() => {
        if (virtualized) {
          rowVirtualizer.scrollToIndex(index, { align: "center" });
          return;
        }

        const record = records[index]!;
        scrollElement
          .querySelector<HTMLElement>(`[data-record-id="${record.id}"]`)
          ?.scrollIntoView({ block: "center", behavior: preferredScrollBehavior() });
      });

      return () => cancelAnimationFrame(frame);
    },
  );

  return (
    <div ref={(el) => setScrollEl(el)} data-record-rail="" class="min-h-0 flex-1 overflow-y-auto">
      <Switch
        fallback={
          <div role="list" aria-label={t("rail.records")}>
            {/* Guard against Solid 2 updating the child For before Switch swaps to the virtual branch. */}
            <For
              each={shouldVirtualize() ? emptyRecords : props.records}
              keyed={(record) => record.id}
            >
              {(record) => (
                <RailRow
                  record={record()}
                  insight={props.recordInsights.get(record().id)}
                  turnIndex={props.turnIndexByRecordId?.get(record().id)}
                  active={record().id === props.activeRecordId}
                  onSelect={(nextRecord) => props.onSelect(nextRecord)}
                />
              )}
            </For>
          </div>
        }
      >
        <Match when={props.records.length === 0}>
          <p class="m-0 px-3.5 py-4 text-[12px] text-text-tertiary">{t("rail.empty")}</p>
        </Match>
        <Match when={shouldVirtualize()}>
          <div
            role="list"
            aria-label={t("rail.records")}
            class="relative w-full"
            style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
          >
            <For each={rowVirtualizer.getVirtualItems()}>
              {(virtualItem) => (
                <Show when={props.records[virtualItem.index]}>
                  {(record) => (
                    <RailRow
                      record={record()}
                      insight={props.recordInsights.get(record().id)}
                      turnIndex={props.turnIndexByRecordId?.get(record().id)}
                      active={record().id === props.activeRecordId}
                      onSelect={(nextRecord) => props.onSelect(nextRecord)}
                      virtualized
                      virtualIndex={virtualItem.index}
                      collectionSize={props.records.length}
                      positionInSet={virtualItem.index + 1}
                      style={{ transform: `translateY(${virtualItem.start}px)` }}
                    />
                  )}
                </Show>
              )}
            </For>
          </div>
        </Match>
      </Switch>
    </div>
  );
};
