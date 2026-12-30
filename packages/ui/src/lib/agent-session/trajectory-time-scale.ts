import type {
  AgentTrajectoryPresentation,
  AgentTrajectoryPresentationItem,
} from "./trajectory-presentation";
import {
  clampTrajectoryRangeToDomain,
  expandedTrajectoryDomain,
  finiteTrajectoryNumber,
  trajectoryRangesOverlap,
  type AgentTrajectoryTimeRange,
  validTrajectoryRange,
} from "./trajectory-time";

// An idle stretch must span at least this fraction of the viewport before the
// axis compresses it — high enough that ordinary pauses between sparse events
// never fold — and it then occupies this much of the compressed width.
const TIME_SCALE_GAP_MIN_FRACTION = 0.25;

const TIME_SCALE_GAP_MIN_MS = 60_000;

const TIME_SCALE_GAP_COMPRESSED_FRACTION = 0.03;

export interface TrajectoryTimeScale {
  readonly viewport: AgentTrajectoryTimeRange;
  // Idle stretches (in real time) that the axis compresses.
  readonly gaps: readonly AgentTrajectoryTimeRange[];
  readonly toRatio: (time: number) => number;
  readonly fromRatio: (ratio: number) => number;
}

interface TimeScaleSegment {
  readonly start: number;
  readonly end: number;
  readonly weight: number;
  readonly cumulativeBefore: number;
}

const linearTimeScale = (
  viewport: AgentTrajectoryTimeRange,
  span: number,
): TrajectoryTimeScale => ({
  viewport,
  gaps: [],
  toRatio: (time) => Math.min(1, Math.max(0, (time - viewport.start) / span)),
  fromRatio: (ratio) => viewport.start + Math.min(1, Math.max(0, ratio)) * span,
});

const splitRangeWithPoints = (
  rangeStart: number,
  rangeEnd: number,
  points: number[],
  minGap: number,
  out: AgentTrajectoryTimeRange[],
) => {
  points.sort((left, right) => left - right);
  let cursor = rangeStart;
  for (const point of points) {
    if (point - cursor > minGap) {
      out.push({ start: cursor, end: point });
    }
    if (point > cursor) {
      cursor = point;
    }
  }
  if (rangeEnd - cursor > minGap) {
    out.push({ start: cursor, end: rangeEnd });
  }
};

const collectTurnPoint = (
  time: number | undefined,
  active: AgentTrajectoryTimeRange,
  visit: (point: number) => void,
) => {
  const point = finiteTrajectoryNumber(time);
  if (point !== undefined && point >= active.start && point <= active.end) {
    visit(point);
  }
};

const findIdleGapsSortedFallback = (
  presentation: AgentTrajectoryPresentation,
  active: AgentTrajectoryTimeRange,
  minGap: number,
): AgentTrajectoryTimeRange[] => {
  const covered: { start: number; end: number }[] = [];
  for (const item of presentation.items) {
    const interval = item.interval;
    if (!interval || !trajectoryRangesOverlap(interval, active)) {
      continue;
    }
    covered.push({
      start: Math.max(active.start, interval.start),
      end: Math.min(active.end, interval.end),
    });
  }
  for (const group of presentation.groups) {
    const turn = group.turn;
    if (!turn) {
      continue;
    }
    collectTurnPoint(turn.startedAt, active, (point) => covered.push({ start: point, end: point }));
    collectTurnPoint(turn.endedAt, active, (point) => covered.push({ start: point, end: point }));
  }
  if (covered.length === 0) {
    return [];
  }

  covered.sort((left, right) => left.start - right.start);
  const gaps: AgentTrajectoryTimeRange[] = [];
  let coveredUntil = active.start;
  for (const range of covered) {
    if (range.start - coveredUntil > minGap) {
      gaps.push({ start: coveredUntil, end: range.start });
    }
    if (range.end > coveredUntil) {
      coveredUntil = range.end;
    }
  }
  if (active.end - coveredUntil > minGap) {
    gaps.push({ start: coveredUntil, end: active.end });
  }
  return gaps;
};

const findIdleGaps = (
  presentation: AgentTrajectoryPresentation,
  active: AgentTrajectoryTimeRange,
  minGap: number,
): AgentTrajectoryTimeRange[] => {
  let hasCovered = false;
  let monotonic = true;
  let prevStart = Number.NEGATIVE_INFINITY;
  let coveredUntil = active.start;
  const itemGaps: AgentTrajectoryTimeRange[] = [];

  for (const item of presentation.items) {
    const interval = item.interval;
    if (!interval || interval.start > active.end || interval.end < active.start) {
      continue;
    }
    const start = interval.start > active.start ? interval.start : active.start;
    const end = interval.end < active.end ? interval.end : active.end;
    hasCovered = true;
    if (start < prevStart) {
      monotonic = false;
      break;
    }
    prevStart = start;
    if (start - coveredUntil > minGap) {
      itemGaps.push({ start: coveredUntil, end: start });
    }
    if (end > coveredUntil) {
      coveredUntil = end;
    }
  }

  if (!monotonic) {
    return findIdleGapsSortedFallback(presentation, active, minGap);
  }

  if (!hasCovered) {
    const turnPoints: number[] = [];
    for (const group of presentation.groups) {
      const turn = group.turn;
      if (!turn) {
        continue;
      }
      collectTurnPoint(turn.startedAt, active, (point) => turnPoints.push(point));
      collectTurnPoint(turn.endedAt, active, (point) => turnPoints.push(point));
    }
    if (turnPoints.length === 0) {
      return [];
    }
    const gaps: AgentTrajectoryTimeRange[] = [];
    splitRangeWithPoints(active.start, active.end, turnPoints, minGap, gaps);
    return gaps;
  }

  if (active.end - coveredUntil > minGap) {
    itemGaps.push({ start: coveredUntil, end: active.end });
  }
  if (itemGaps.length === 0) {
    return [];
  }

  // Zero-width turn boundaries can only split an existing gap, never open a new
  // one, and minGap >= 0.25 * span bounds itemGaps to at most three entries.
  let interiorPointsByGap: (number[] | undefined)[] | null = null;
  const recordTurnPoint = (point: number) => {
    for (let index = 0; index < itemGaps.length; index += 1) {
      const gap = itemGaps[index]!;
      if (point > gap.start && point < gap.end) {
        interiorPointsByGap ??= [];
        let bucket = interiorPointsByGap[index];
        if (!bucket) {
          bucket = [];
          interiorPointsByGap[index] = bucket;
        }
        bucket.push(point);
        return;
      }
    }
  };

  for (const group of presentation.groups) {
    const turn = group.turn;
    if (!turn) {
      continue;
    }
    collectTurnPoint(turn.startedAt, active, recordTurnPoint);
    collectTurnPoint(turn.endedAt, active, recordTurnPoint);
  }

  if (!interiorPointsByGap) {
    return itemGaps;
  }

  const refinedGaps: AgentTrajectoryTimeRange[] = [];
  for (let index = 0; index < itemGaps.length; index += 1) {
    const gap = itemGaps[index]!;
    const points = interiorPointsByGap[index];
    if (!points) {
      refinedGaps.push(gap);
    } else {
      splitRangeWithPoints(gap.start, gap.end, points, minGap, refinedGaps);
    }
  }
  return refinedGaps;
};

/**
 * A piecewise-linear axis over the viewport: stretches with no observed
 * activity longer than a quarter of the viewport collapse to a sliver so the
 * active clusters get the horizontal space instead of real idle time.
 */
export const createTrajectoryTimeScale = (
  presentation: AgentTrajectoryPresentation,
  viewport: AgentTrajectoryTimeRange | null,
): TrajectoryTimeScale | null => {
  const active = validTrajectoryRange(viewport);
  if (!active) {
    return null;
  }
  const span = active.end - active.start;
  if (!Number.isFinite(span) || span <= 0) {
    return null;
  }

  const minGap = Math.max(span * TIME_SCALE_GAP_MIN_FRACTION, TIME_SCALE_GAP_MIN_MS);
  const gaps = findIdleGaps(presentation, active, minGap);
  if (gaps.length === 0) {
    return linearTimeScale(active, span);
  }

  // Each gap should occupy a fixed share of the *compressed* width, so solve
  // w / (activeWeight + gapCount * w) = share for the gap weight w.
  const gapShare = TIME_SCALE_GAP_COMPRESSED_FRACTION;
  const activeWeight = span - gaps.reduce((total, gap) => total + (gap.end - gap.start), 0);
  const compressedWeight =
    activeWeight > 0 && gaps.length * gapShare < 1
      ? (gapShare * activeWeight) / (1 - gaps.length * gapShare)
      : span * gapShare;
  const segments: TimeScaleSegment[] = [];
  let cursor = active.start;
  let cumulative = 0;
  const pushSegment = (start: number, end: number, weight: number) => {
    if (end <= start) {
      return;
    }
    segments.push({ start, end, weight, cumulativeBefore: cumulative });
    cumulative += weight;
  };
  for (const gap of gaps) {
    pushSegment(cursor, gap.start, gap.start - cursor);
    pushSegment(gap.start, gap.end, compressedWeight);
    cursor = gap.end;
  }
  pushSegment(cursor, active.end, active.end - cursor);
  const totalWeight = cumulative;
  if (!Number.isFinite(totalWeight) || totalWeight <= 0) {
    return linearTimeScale(active, span);
  }

  const toRatio = (time: number) => {
    const clamped = Math.min(active.end, Math.max(active.start, time));
    for (const segment of segments) {
      if (clamped <= segment.end) {
        const within = (clamped - segment.start) / (segment.end - segment.start);
        return (segment.cumulativeBefore + within * segment.weight) / totalWeight;
      }
    }
    return 1;
  };
  const fromRatio = (ratio: number) => {
    const target = Math.min(1, Math.max(0, ratio)) * totalWeight;
    for (const segment of segments) {
      if (target <= segment.cumulativeBefore + segment.weight) {
        const within =
          segment.weight > 0 ? (target - segment.cumulativeBefore) / segment.weight : 0;
        return segment.start + within * (segment.end - segment.start);
      }
    }
    return active.end;
  };

  return { viewport: active, gaps, toRatio, fromRatio };
};

export interface AgentTrajectoryOverviewSpan {
  readonly item: AgentTrajectoryPresentationItem;
  // Position within the viewport, both clamped to [0, 1].
  readonly startRatio: number;
  readonly endRatio: number;
}

/**
 * Projects each timed item inside the viewport onto viewport-relative ratios,
 * or returns null when more than `limit` items intersect it — the signal to
 * fall back to bucket aggregation.
 */
export const trajectoryOverviewSpans = (
  presentation: AgentTrajectoryPresentation,
  viewport: AgentTrajectoryTimeRange | null,
  limit: number,
  precomputedScale?: TrajectoryTimeScale | null,
): AgentTrajectoryOverviewSpan[] | null => {
  const scale =
    precomputedScale !== undefined
      ? precomputedScale
      : createTrajectoryTimeScale(presentation, viewport);
  if (!scale || !Number.isFinite(limit) || limit <= 0) {
    return null;
  }

  const spans: AgentTrajectoryOverviewSpan[] = [];
  for (const item of presentation.items) {
    if (!item.interval || !trajectoryRangesOverlap(item.interval, scale.viewport)) {
      continue;
    }
    if (spans.length >= limit) {
      return null;
    }
    spans.push({
      item,
      startRatio: scale.toRatio(item.interval.start),
      endRatio: scale.toRatio(item.interval.end),
    });
  }
  return spans;
};

export const zoomTrajectoryViewport = (
  domain: AgentTrajectoryTimeRange | null,
  viewport: AgentTrajectoryTimeRange | null,
  factor: number,
): AgentTrajectoryTimeRange | null => {
  const fullDomain = expandedTrajectoryDomain(domain);
  if (!fullDomain || !Number.isFinite(factor) || factor <= 0) {
    return fullDomain;
  }
  const requestedViewport = validTrajectoryRange(viewport);
  if (!requestedViewport) {
    return fullDomain;
  }
  const currentViewport = clampTrajectoryRangeToDomain(fullDomain, requestedViewport);
  const domainSpan = fullDomain.end - fullDomain.start;
  const currentSpan = currentViewport.end - currentViewport.start;
  const nextSpan = Math.min(domainSpan, currentSpan / factor);
  if (!Number.isFinite(nextSpan) || nextSpan <= 0) {
    return fullDomain;
  }

  const center = currentViewport.start + currentSpan / 2;
  let start = center - nextSpan / 2;
  let end = center + nextSpan / 2;
  if (start < fullDomain.start) {
    start = fullDomain.start;
    end = start + nextSpan;
  }
  if (end > fullDomain.end) {
    end = fullDomain.end;
    start = end - nextSpan;
  }
  return { start, end };
};
