import ArrowCounterClockwiseIcon from "@phosphor-icons/core/regular/arrow-counter-clockwise.svg?solid";
import MagnifyingGlassMinusIcon from "@phosphor-icons/core/regular/magnifying-glass-minus.svg?solid";
import MagnifyingGlassPlusIcon from "@phosphor-icons/core/regular/magnifying-glass-plus.svg?solid";
import { For, Show, createEffect, createMemo, createProjection, createSignal } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { AgentTrajectoryItemKind } from "../lib/agent-session";
import {
  createAgentTrajectoryOverview,
  trajectoryOverviewBucketCount,
  type AgentTrajectoryOverviewBucket,
} from "../lib/agent-session/trajectory-overview";
import type {
  AgentTrajectoryLane,
  AgentTrajectoryPresentation,
  AgentTrajectoryTimeRange,
} from "../lib/agent-session/trajectory-presentation";
import { agentTrajectoryLaneFor } from "../lib/agent-session/trajectory-presentation";
import {
  createTrajectoryTimeScale,
  trajectoryOverviewSpans,
  zoomTrajectoryViewport,
} from "../lib/agent-session/trajectory-time-scale";
import {
  clampTrajectoryRange,
  coordinateForTrajectoryRangeValue,
  finiteTrajectoryRange,
  formatTrajectoryRangeValue,
  rangeCoordinateMax,
  trajectoryRangeStep,
  trajectoryRangeValueFromInput,
  trajectoryTickOffsetLabel,
  trajectoryTickTimeLabel,
} from "./agent-trajectory-overview-range";
import { formatTrajectoryDuration, trajectoryKindMessageKey } from "./agent-trajectory-format";
import { Button } from "./button";
import { RangeSlider } from "./range-slider";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";

const ZOOM_FACTOR = 2;

const SVG_HEIGHT = 3;

const BUCKET_SEGMENT_INSET = 0.15;

// Above this many visible items the chart falls back to aggregated buckets so
// the DOM stays bounded for large sessions. Typical sessions run a few hundred
// items, so they get per-event spans; the trajectory DOM budget in
// docs/performance.md derives from this cap.
export const trajectoryOverviewSpanLimit = 1000;

// API errors are always failed, so the failure color is the only one they draw with.
type ChartItemKind = Exclude<AgentTrajectoryItemKind, "api-error">;

type ChartColorKey = ChartItemKind | "error";

interface ChartVisualDefinition {
  strokeClass: string;
  fillClass: string;
}

const laneDefinitions = {
  activity: { labelKey: "trajectory.lane.activity", position: 0.5 },
  model: { labelKey: "trajectory.lane.model", position: 1.5 },
  tool: { labelKey: "trajectory.lane.tool", position: 2.5 },
} satisfies Record<
  AgentTrajectoryLane,
  {
    labelKey: "trajectory.lane.activity" | "trajectory.lane.model" | "trajectory.lane.tool";
    position: number;
  }
>;

const itemChartDefinitions = {
  user: {
    strokeClass: "stroke-code-boolean",
    fillClass: "bg-code-boolean",
  },
  system: {
    strokeClass: "stroke-text-tertiary",
    fillClass: "bg-text-tertiary",
  },
  assistant: {
    strokeClass: "stroke-code-string",
    fillClass: "bg-code-string",
  },
  reasoning: {
    strokeClass: "stroke-code-number",
    fillClass: "bg-code-number",
  },
  tool: { strokeClass: "stroke-accent", fillClass: "bg-accent" },
  subagent: { strokeClass: "stroke-code-key", fillClass: "bg-code-key" },
  compaction: {
    strokeClass: "stroke-code-null",
    fillClass: "bg-code-null",
  },
} satisfies Record<ChartItemKind, ChartVisualDefinition>;

const chartDefinitions = {
  ...itemChartDefinitions,
  error: { strokeClass: "stroke-error", fillClass: "bg-error" },
} satisfies Record<ChartColorKey, ChartVisualDefinition>;

// SAFETY: The local definition literal is checked with satisfies and cannot have keys outside its declared union.
const laneEntries = Object.entries(laneDefinitions) as [
  AgentTrajectoryLane,
  (typeof laneDefinitions)[AgentTrajectoryLane],
][];

// SAFETY: The local definition literal is checked with satisfies and cannot have keys outside its declared union.
const itemChartEntries = Object.entries(itemChartDefinitions) as [
  ChartItemKind,
  ChartVisualDefinition,
][];

// SAFETY: The local definition literal is checked with satisfies and cannot have keys outside its declared union.
const chartEntries = Object.entries(chartDefinitions) as [ChartColorKey, ChartVisualDefinition][];

const colorKeysForLane = (lane: AgentTrajectoryLane): readonly ChartColorKey[] => {
  const keys: ChartColorKey[] = [];
  for (const [key] of itemChartEntries) {
    if (agentTrajectoryLaneFor(key) === lane) {
      keys.push(key);
    }
  }
  keys.push("error");
  return keys;
};

const isFailureStatus = (status: AgentTrajectoryOverviewBucket["status"]) =>
  status === "failed" || status === "aborted";

const bucketColorKey = (bucket: AgentTrajectoryOverviewBucket): ChartColorKey | null => {
  if (isFailureStatus(bucket.status) || bucket.kind === "api-error") {
    return "error";
  }
  return bucket.kind;
};

// Ascending stroke widths so denser buckets read as heavier marks.
const DENSITY_STROKE_WIDTHS = [0.08, 0.14, 0.22] as const;

interface AggregatedPathDescriptor {
  readonly lane: AgentTrajectoryLane;
  readonly position: number;
  readonly colorKey: ChartColorKey;
  readonly tier: number;
  readonly strokeWidth: number;
}

const aggregatedPathDescriptors: readonly AggregatedPathDescriptor[] = laneEntries.flatMap(
  ([lane, definition]) =>
    colorKeysForLane(lane).flatMap((colorKey) =>
      DENSITY_STROKE_WIDTHS.map((strokeWidth, tier) => ({
        lane,
        position: definition.position,
        colorKey,
        tier,
        strokeWidth,
      })),
    ),
);

const densityTier = (count: number, maxCount: number) => {
  const ratio = maxCount > 0 ? count / maxCount : 0;
  return ratio > 2 / 3 ? 2 : ratio > 1 / 3 ? 1 : 0;
};

const laneMaxCount = (buckets: readonly AgentTrajectoryOverviewBucket[]) => {
  let max = 0;
  for (const bucket of buckets) {
    if (bucket.count > max) {
      max = bucket.count;
    }
  }
  return max;
};

const lanePath = (
  buckets: readonly AgentTrajectoryOverviewBucket[],
  position: number,
  colorKey: ChartColorKey,
  tier: number,
  maxCount: number,
) => {
  let d = "";
  for (let index = 0; index < buckets.length; index += 1) {
    const bucket = buckets[index]!;
    if (bucketColorKey(bucket) !== colorKey || densityTier(bucket.count, maxCount) !== tier) {
      continue;
    }
    d += `M${index + BUCKET_SEGMENT_INSET} ${position}H${index + 1 - BUCKET_SEGMENT_INSET}`;
  }
  return d;
};

const turnBoundaryPath = (buckets: readonly AgentTrajectoryOverviewBucket[]) => {
  let d = "";
  for (let index = 0; index < buckets.length; index += 1) {
    if (buckets[index]!.count > 0) {
      d += `M${index + 0.5} 0V${SVG_HEIGHT}`;
    }
  }
  return d;
};

export interface AgentTrajectoryOverviewProps {
  presentation: AgentTrajectoryPresentation;
  timeRange: AgentTrajectoryTimeRange | null;
  onTimeRangeChange: (range: AgentTrajectoryTimeRange | null) => void;
  selectedItemId?: string | undefined;
  onSelectItem?: ((itemId: string) => void) | undefined;
  class?: string | undefined;
}

export const AgentTrajectoryOverview = (props: AgentTrajectoryOverviewProps) => {
  const i18n = useTranslation();
  const [containerEl, setContainerEl] = createSignal<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = createSignal<number | null>(null);
  // Key-scoped selection firewall so clicking one span updates 2 buttons instead of 1,000.
  let previousSelectedKey: string | undefined;
  const selectedByItemKey = createProjection<Record<string, boolean>>((draft) => {
    const nextId = props.selectedItemId;
    const nextKey = nextId === undefined ? undefined : `:${nextId}`;
    if (previousSelectedKey !== undefined && previousSelectedKey !== nextKey) {
      delete draft[previousSelectedKey];
    }
    if (nextKey !== undefined) {
      draft[nextKey] = true;
    }
    previousSelectedKey = nextKey;
  }, {});
  const isSelectedItem = (itemId: string) => Boolean(selectedByItemKey[`:${itemId}`]);
  const domain = createMemo(() => finiteTrajectoryRange(props.presentation.timeDomain), {
    equals: (a, b) => a?.start === b?.start && a?.end === b?.end,
  });
  const timeFactCount = createMemo(() =>
    domain() ? Math.max(1, props.presentation.timedItemCount) : 0,
  );
  // The selected time range IS the viewport: narrowing the range zooms the
  // chart into it while the same range filters the ledger below.
  const activeViewport = createMemo(
    () => {
      const currentDomain = domain();
      const currentRange = props.timeRange;
      return zoomTrajectoryViewport(currentDomain, currentRange ?? currentDomain, 1);
    },
    {
      equals: (a, b) => a?.start === b?.start && a?.end === b?.end,
    },
  );
  const hasViewport = createMemo(() => activeViewport() !== null);
  const bucketCount = createMemo(() => {
    const width = measuredWidth();
    return width === null ? 0 : trajectoryOverviewBucketCount(width, timeFactCount());
  });
  const timeScale = createMemo(() =>
    createTrajectoryTimeScale(props.presentation, activeViewport()),
  );
  const spans = createMemo(() =>
    trajectoryOverviewSpans(
      props.presentation,
      activeViewport(),
      trajectoryOverviewSpanLimit,
      timeScale(),
    ),
  );
  const visibleSpans = createMemo(() => {
    const current = spans();
    return current !== null && current.length > 0 ? current : null;
  });
  const overview = createMemo(() =>
    createAgentTrajectoryOverview(props.presentation, activeViewport(), bucketCount(), {
      scale: timeScale(),
      includeLanes: spans() === null,
    }),
  );
  const laneMaxCounts = createMemo(() => {
    const lanes = overview().lanes;
    return {
      activity: laneMaxCount(lanes.activity),
      model: laneMaxCount(lanes.model),
      tool: laneMaxCount(lanes.tool),
    };
  });

  createEffect(
    () => ({
      element: hasViewport() ? containerEl() : null,
      domain: domain(),
    }),
    ({ element }) => {
      if (!element) {
        return;
      }
      const initialWidth = element.getBoundingClientRect().width;
      if (typeof ResizeObserver === "undefined") {
        setMeasuredWidth(initialWidth);
        return;
      }
      if (initialWidth > 0 && Number.isFinite(initialWidth)) {
        setMeasuredWidth((current) => (current === initialWidth ? current : initialWidth));
      }

      const observer = new ResizeObserver((entries) => {
        const width = entries[0]?.contentRect.width;
        const nextWidth = typeof width === "number" && Number.isFinite(width) ? width : 0;
        setMeasuredWidth((current) => (current === nextWidth ? current : nextWidth));
      });
      observer.observe(element);
      return () => observer.disconnect();
    },
  );

  const selectedRange = createMemo(() => {
    const currentDomain = domain();
    return currentDomain ? clampTrajectoryRange(props.timeRange, currentDomain) : null;
  });
  // Left tick anchors the viewport in absolute time; the middle and right
  // ticks read as offsets so zooming stays legible without repeating dates.
  // The middle tick follows the compressed axis so it lands mid-chart.
  const tickLabels = createMemo(() => {
    const viewport = activeViewport();
    if (!viewport) {
      return [];
    }
    const scale = timeScale();
    const locale = i18n.locale;
    return [
      trajectoryTickTimeLabel(Math.trunc(viewport.start), locale),
      trajectoryTickOffsetLabel(
        scale ? scale.fromRatio(0.5) - viewport.start : (viewport.end - viewport.start) / 2,
        locale,
      ),
      trajectoryTickOffsetLabel(viewport.end - viewport.start, locale),
    ];
  });
  const controlsDisabled = () => !domain();
  const inputMin = 0;
  const inputMax = createMemo(() => {
    const currentDomain = domain();
    return currentDomain ? rangeCoordinateMax(currentDomain) : 0;
  });
  const inputStart = createMemo(() => {
    const currentDomain = domain();
    const range = selectedRange();
    return currentDomain && range
      ? coordinateForTrajectoryRangeValue(range.start, currentDomain)
      : 0;
  });
  const inputEnd = createMemo(() => {
    const currentDomain = domain();
    const range = selectedRange();
    return currentDomain && range ? coordinateForTrajectoryRangeValue(range.end, currentDomain) : 0;
  });
  const inputStep = createMemo(() => trajectoryRangeStep(domain()));
  const rangeStartText = createMemo(() => {
    const currentDomain = domain();
    const range = selectedRange();
    return currentDomain && range
      ? formatTrajectoryRangeValue(range.start, currentDomain, i18n.locale)
      : "";
  });
  const rangeEndText = createMemo(() => {
    const currentDomain = domain();
    const range = selectedRange();
    return currentDomain && range
      ? formatTrajectoryRangeValue(range.end, currentDomain, i18n.locale)
      : "";
  });

  const changeRange = (next: readonly number[]) => {
    const currentDomain = domain();
    const range = selectedRange();
    if (!currentDomain || !range || next.length !== 2) {
      return;
    }
    // Only convert the thumb that moved: coordinate round-trips can drift on
    // extreme domains and would shift the untouched end of the range.
    const nextStart =
      next[0] === inputStart()
        ? range.start
        : trajectoryRangeValueFromInput(String(next[0]), range.start, currentDomain);
    const nextEnd =
      next[1] === inputEnd()
        ? range.end
        : trajectoryRangeValueFromInput(String(next[1]), range.end, currentDomain);
    if (nextStart === null || nextEnd === null) {
      return;
    }
    // Whole milliseconds read naturally on ordinary domains; sub-millisecond
    // domains keep the fractional precision they need.
    const quantize = (value: number) =>
      currentDomain.end - currentDomain.start >= 1_000 ? Math.round(value) : value;
    const boundedStart = Math.min(
      currentDomain.end,
      Math.max(currentDomain.start, quantize(nextStart)),
    );
    const boundedEnd = Math.min(
      currentDomain.end,
      Math.max(currentDomain.start, quantize(nextEnd)),
    );
    props.onTimeRangeChange({
      start: Math.min(boundedStart, boundedEnd),
      end: Math.max(boundedStart, boundedEnd),
    });
  };

  const zoom = (factor: number) => {
    const currentDomain = domain();
    if (!currentDomain) {
      return;
    }
    const next = zoomTrajectoryViewport(currentDomain, props.timeRange ?? currentDomain, factor);
    if (!next || (next.start === currentDomain.start && next.end === currentDomain.end)) {
      props.onTimeRangeChange(null);
      return;
    }
    props.onTimeRangeChange(next);
  };

  const reset = () => {
    if (!domain()) {
      return;
    }
    props.onTimeRangeChange(null);
  };

  return (
    <section
      aria-label={i18n.t("trajectory.overview")}
      data-trajectory-overview
      data-bucket-count={overview().bucketCount}
      data-viewport-start={activeViewport()?.start}
      data-viewport-end={activeViewport()?.end}
      class={[
        "flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-surface-100 p-3",
        props.class,
      ]}
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2 class="uq-label m-0">{i18n.t("trajectory.overview")}</h2>
        <div class="flex items-center gap-1" aria-label={i18n.t("trajectory.overview")}>
          <Tooltip>
            <TooltipTrigger
              render={(triggerProps) => (
                <Button
                  {...triggerProps}
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="shrink-0"
                  aria-label={i18n.t("trajectory.zoomIn")}
                  disabled={controlsDisabled()}
                  onClick={() => zoom(ZOOM_FACTOR)}
                >
                  <MagnifyingGlassPlusIcon class="size-3.5" aria-hidden="true" />
                </Button>
              )}
            />
            <TooltipContent>{i18n.t("trajectory.zoomIn")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(triggerProps) => (
                <Button
                  {...triggerProps}
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="shrink-0"
                  aria-label={i18n.t("trajectory.zoomOut")}
                  disabled={controlsDisabled()}
                  onClick={() => zoom(1 / ZOOM_FACTOR)}
                >
                  <MagnifyingGlassMinusIcon class="size-3.5" aria-hidden="true" />
                </Button>
              )}
            />
            <TooltipContent>{i18n.t("trajectory.zoomOut")}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={(triggerProps) => (
                <Button
                  {...triggerProps}
                  type="button"
                  variant="ghost"
                  size="icon"
                  class="shrink-0"
                  aria-label={i18n.t("trajectory.reset")}
                  disabled={controlsDisabled()}
                  onClick={() => reset()}
                >
                  <ArrowCounterClockwiseIcon class="size-3.5" aria-hidden="true" />
                </Button>
              )}
            />
            <TooltipContent>{i18n.t("trajectory.reset")}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <div class="flex min-w-0 flex-col gap-1">
        <div class="flex min-w-0 items-baseline justify-between gap-3 text-[11px] text-text-secondary">
          <span class="inline-flex min-w-0 items-baseline gap-2">
            <span class="shrink-0">{i18n.t("trajectory.rangeStart")}</span>
            <output
              aria-hidden="true"
              class="min-w-0 truncate font-mono text-[10px] text-text-tertiary"
              title={rangeStartText()}
            >
              {rangeStartText()}
            </output>
          </span>
          <span class="inline-flex min-w-0 items-baseline gap-2">
            <output
              aria-hidden="true"
              class="min-w-0 truncate text-right font-mono text-[10px] text-text-tertiary"
              title={rangeEndText()}
            >
              {rangeEndText()}
            </output>
            <span class="shrink-0">{i18n.t("trajectory.rangeEnd")}</span>
          </span>
        </div>
        <RangeSlider
          value={[inputStart(), inputEnd()]}
          min={inputMin}
          max={inputMax() > inputMin ? inputMax() : inputMin + 1}
          step={inputStep()}
          disabled={controlsDisabled()}
          onValueChange={changeRange}
          getAriaLabel={(index) =>
            index === 0 ? i18n.t("trajectory.rangeStart") : i18n.t("trajectory.rangeEnd")
          }
          getAriaValueText={(index) => (index === 0 ? rangeStartText() : rangeEndText())}
        />
      </div>

      <Show
        when={hasViewport()}
        fallback={
          <p class="m-0 text-[11px] text-text-tertiary">{i18n.t("trajectory.noTimeline")}</p>
        }
      >
        <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-text-secondary">
          <For each={chartEntries}>
            {([key, definition]) => (
              <span class="inline-flex items-center gap-1">
                <span class={["size-1.5 rounded-full", definition.fillClass]} aria-hidden="true" />
                {key === "error"
                  ? `${i18n.t("trajectory.status.failed")} / ${i18n.t("trajectory.status.aborted")}`
                  : i18n.t(trajectoryKindMessageKey[key])}
              </span>
            )}
          </For>
        </div>
        <div class="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-2">
          <div class="grid grid-rows-3 gap-1 py-0.5 text-right font-mono text-[10px] text-text-tertiary">
            <For each={laneEntries}>
              {([, definition]) => <span>{i18n.t(definition.labelKey)}</span>}
            </For>
          </div>
          <div
            ref={(el) => {
              setContainerEl(el);
            }}
            class="min-w-0"
          >
            <div class="relative">
              <svg
                aria-hidden="true"
                data-trajectory-chart
                viewBox={`0 0 ${Math.max(overview().bucketCount, 1)} ${SVG_HEIGHT}`}
                preserveAspectRatio="none"
                class="block h-16 w-full overflow-visible"
              >
                <path
                  data-trajectory-turn-boundary
                  d={turnBoundaryPath(overview().turnBoundaries)}
                  fill="none"
                  stroke-width="0.04"
                  class="stroke-border-medium"
                />
                <For each={laneEntries}>
                  {([, definition]) => (
                    <line
                      x1="0"
                      x2={Math.max(overview().bucketCount, 1)}
                      y1={definition.position}
                      y2={definition.position}
                      stroke-width="0.04"
                      class="stroke-border"
                    />
                  )}
                </For>
                <Show when={spans() === null}>
                  <For each={aggregatedPathDescriptors}>
                    {(descriptor) => (
                      <path
                        data-trajectory-kind={`${descriptor.lane}-${descriptor.colorKey}`}
                        data-trajectory-density={descriptor.tier}
                        d={lanePath(
                          overview().lanes[descriptor.lane],
                          descriptor.position,
                          descriptor.colorKey,
                          descriptor.tier,
                          laneMaxCounts()[descriptor.lane],
                        )}
                        fill="none"
                        stroke-width={descriptor.strokeWidth}
                        stroke-linecap="round"
                        style={{ "vector-effect": "non-scaling-stroke" }}
                        class={chartDefinitions[descriptor.colorKey].strokeClass}
                      />
                    )}
                  </For>
                </Show>
              </svg>
              <Show when={timeScale()}>
                {(scale) => (
                  <Show when={scale().gaps.length > 0}>
                    <div aria-hidden="true" class="pointer-events-none absolute inset-0">
                      <For each={scale().gaps}>
                        {(gap, index) => {
                          const left = () => scale().toRatio(gap.start) * 100;
                          const width = () => scale().toRatio(gap.end) * 100 - left();
                          const label = () =>
                            i18n.t("trajectory.idleGap", {
                              duration: formatTrajectoryDuration(gap.end - gap.start, i18n.locale),
                            });
                          return (
                            <div
                              data-trajectory-gap={index()}
                              title={label()}
                              class="pointer-events-auto absolute inset-y-0 flex items-center justify-center border-x border-dashed border-border-medium bg-surface-50"
                              style={{ left: `${left()}%`, width: `${width()}%` }}
                            >
                              <span
                                class="font-mono text-[9px] whitespace-nowrap text-text-tertiary"
                                style={{ "writing-mode": "vertical-rl" }}
                              >
                                {label()}
                              </span>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  </Show>
                )}
              </Show>
              <Show when={visibleSpans()}>
                {(currentSpans) => (
                  <div data-trajectory-spans class="absolute inset-0">
                    <For each={currentSpans()} keyed={(span) => span.item.ordinal}>
                      {(span) => {
                        const colorKey = (): ChartColorKey => {
                          const item = span().item.item;
                          return isFailureStatus(item.status) || item.kind === "api-error"
                            ? "error"
                            : item.kind;
                        };
                        const selected = () => isSelectedItem(span().item.item.id);
                        const label = () => {
                          const item = span().item;
                          const kindLabel = i18n.t(trajectoryKindMessageKey[item.item.kind]);
                          return `#${item.ordinal + 1} ${kindLabel}: ${item.summary || kindLabel}`;
                        };
                        return (
                          <button
                            type="button"
                            data-trajectory-span={span().item.ordinal}
                            aria-label={label()}
                            aria-current={selected() ? "true" : undefined}
                            title={label()}
                            onClick={() => props.onSelectItem?.(span().item.item.id)}
                            class={`absolute h-2 -translate-y-1/2 rounded-[2px] ${
                              chartDefinitions[colorKey()].fillClass
                            } ${
                              selected()
                                ? "outline outline-2 outline-offset-1 outline-accent"
                                : "hover:outline hover:outline-1 hover:outline-border-medium"
                            }`}
                            style={{
                              left: `${span().startRatio * 100}%`,
                              width: `max(3px, ${(span().endRatio - span().startRatio) * 100}%)`,
                              top: `${(laneDefinitions[span().item.lane].position / SVG_HEIGHT) * 100}%`,
                            }}
                          />
                        );
                      }}
                    </For>
                  </div>
                )}
              </Show>
            </div>
            <div
              data-trajectory-ticks
              aria-hidden="true"
              class="flex justify-between pt-1 font-mono text-[9px] text-text-tertiary"
            >
              <For each={tickLabels()} keyed={false}>
                {(label, index) => (
                  <span class={index === 1 ? "text-center" : index === 2 ? "text-right" : ""}>
                    {label()}
                  </span>
                )}
              </For>
            </div>
          </div>
        </div>
      </Show>
    </section>
  );
};
