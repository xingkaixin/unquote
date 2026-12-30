import type { JSX } from "@solidjs/web";
import { For, Show, createMemo } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { AgentTimelineEvent } from "../lib/agent-session";
import { formatClockTime } from "../lib/format";
import { createVirtualizer } from "../lib/solid-virtualizer";
import { categoryConfig, formatEventMeta } from "./agent-session-format";

export const timelineVirtualizationThreshold = 160;

const timelineEventEstimateSize = 44;

const emptyEvents: readonly AgentTimelineEvent[] = [];

const TimelineEvent = (props: {
  event: AgentTimelineEvent;
  selected: boolean;
  onSelect: (eventId: string) => void;
  virtualized?: boolean | undefined;
  virtualIndex?: number | undefined;
  collectionSize?: number | undefined;
  positionInSet?: number | undefined;
  style?: JSX.CSSProperties | undefined;
}) => {
  const i18n = useTranslation();
  const config = createMemo(() => categoryConfig(props.event.category, i18n.t));
  const time = createMemo(() =>
    formatClockTime(props.event.timestamp ?? props.event.timestampLabel, i18n.locale),
  );

  return (
    <div
      role="listitem"
      aria-current={props.selected ? "true" : undefined}
      aria-setsize={props.collectionSize}
      aria-posinset={props.positionInSet}
      data-index={props.virtualized ? props.virtualIndex : undefined}
      class={props.virtualized ? "absolute left-0 top-0 w-full" : ""}
      style={props.style}
    >
      <button
        type="button"
        aria-label={`${i18n.t("agent.timeline")}: ${config().label} · ${props.event.label}`}
        class={`flex h-11 w-full min-w-0 items-start gap-2.5 rounded-md px-2.5 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
          props.selected ? "bg-accent-soft" : "hover:bg-surface-200"
        }`}
        onClick={() => props.onSelect(props.event.id)}
      >
        <span class="flex shrink-0 flex-col items-center gap-1 pt-1">
          <span class="size-[7px] shrink-0 rounded-full" style={{ background: config().dot }} />
          <span class="w-px flex-1 bg-border" />
        </span>
        <span class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex min-w-0 items-center gap-1.5">
            <span class="shrink-0 text-[12px] font-medium text-text-primary">{config().label}</span>
            <span class="truncate text-[10px] text-text-tertiary">· {props.event.label}</span>
          </span>
          <span class="truncate font-mono text-[10px] text-text-tertiary">
            {formatEventMeta(props.event.lineNumber, time(), props.event.turnIndex, i18n.t)}
          </span>
        </span>
      </button>
    </div>
  );
};

interface AgentTimelinePaneProps {
  events: readonly AgentTimelineEvent[];
  highlightedRecordId: string | undefined;
  onSelectEvent: (eventId: string) => void;
}

export const AgentTimelinePane = (props: AgentTimelinePaneProps) => {
  const i18n = useTranslation();
  let scrollEl: HTMLDivElement | null = null;
  const shouldVirtualize = createMemo(() => props.events.length > timelineVirtualizationThreshold);
  const rowVirtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>(() => {
    const events = props.events;
    const enabled = shouldVirtualize();
    return {
      count: events.length,
      getScrollElement: () => scrollEl,
      estimateSize: () => timelineEventEstimateSize,
      overscan: 12,
      getItemKey: (index) => events[index]?.id ?? index,
      enabled,
    };
  });
  const firstTurnIndex = createMemo(() => props.events[0]?.turnIndex);

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <h2 class="uq-label m-0 flex shrink-0 items-center gap-1 px-3.5 pb-2 pt-4">
        {i18n.t("agent.timeline")}
        <Show when={firstTurnIndex() !== undefined}>
          <span>· {i18n.t("agent.turn", { turn: firstTurnIndex() ?? 0 })}</span>
        </Show>
      </h2>
      <div
        ref={(el) => {
          scrollEl = el;
        }}
        role="list"
        aria-label={i18n.t("agent.timeline")}
        class="min-h-0 flex-1 overflow-y-auto px-2 pb-3"
      >
        <Show
          when={shouldVirtualize()}
          fallback={
            <For each={shouldVirtualize() ? emptyEvents : props.events} keyed={(event) => event.id}>
              {(event) => (
                <TimelineEvent
                  event={event()}
                  selected={props.highlightedRecordId === event().recordId}
                  onSelect={(eventId) => props.onSelectEvent(eventId)}
                />
              )}
            </For>
          }
        >
          <div
            role="presentation"
            class="relative w-full"
            style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
          >
            <For each={rowVirtualizer.getVirtualItems()}>
              {(virtualItem) => {
                const event = createMemo(() => props.events[virtualItem.index]);
                return (
                  <Show when={event()}>
                    {(resolvedEvent) => (
                      <TimelineEvent
                        event={resolvedEvent()}
                        selected={props.highlightedRecordId === resolvedEvent().recordId}
                        onSelect={(eventId) => props.onSelectEvent(eventId)}
                        virtualized
                        virtualIndex={virtualItem.index}
                        collectionSize={props.events.length}
                        positionInSet={virtualItem.index + 1}
                        style={{ transform: `translateY(${virtualItem.start}px)` }}
                      />
                    )}
                  </Show>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
};
