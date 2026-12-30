import type { AgentTrajectoryStatus } from "./session-types";
import type { AgentTrajectoryItemKind } from "./trajectory-types";
import type { AgentTrajectoryLane, AgentTrajectoryPresentation } from "./trajectory-presentation";
import { createTrajectoryTimeScale, type TrajectoryTimeScale } from "./trajectory-time-scale";
import {
  clampTrajectoryRangeToDomain,
  finiteTrajectoryNumber,
  trajectoryRangesOverlap,
  type AgentTrajectoryTimeRange,
  validTrajectoryRange,
} from "./trajectory-time";

const MINIMUM_BUCKET_WIDTH_PX = 6;

const MAXIMUM_BUCKET_COUNT = 512;

const ITEM_KIND_COUNT = 8;

export interface AgentTrajectoryOverviewBucket {
  readonly count: number;
  readonly interval: AgentTrajectoryTimeRange | null;
  readonly status: AgentTrajectoryStatus | null;
  // Dominant item kind by count; ties keep the first observed kind.
  readonly kind: AgentTrajectoryItemKind | null;
}

export interface AgentTrajectoryOverview {
  readonly viewport: AgentTrajectoryTimeRange | null;
  readonly bucketCount: number;
  readonly lanes: Readonly<Record<AgentTrajectoryLane, readonly AgentTrajectoryOverviewBucket[]>>;
  readonly turnBoundaries: readonly AgentTrajectoryOverviewBucket[];
}

interface MutableOverviewBucket {
  count: number;
  interval: { start: number; end: number } | null;
  status: AgentTrajectoryStatus | null;
  statusRank: number;
  kind: AgentTrajectoryItemKind | null;
  kindCount: number;
}

const kindIndexFor = (kind: AgentTrajectoryItemKind): number => {
  switch (kind) {
    case "user":
      return 0;
    case "system":
      return 1;
    case "assistant":
      return 2;
    case "reasoning":
      return 3;
    case "tool":
      return 4;
    case "subagent":
      return 5;
    case "compaction":
      return 6;
    case "api-error":
      return 7;
  }
};

export const trajectoryOverviewBucketCount = (widthPx: number, timedItemCount: number) => {
  if (!Number.isFinite(timedItemCount) || timedItemCount <= 0) {
    return 0;
  }
  if (!Number.isFinite(widthPx) || widthPx <= 0) {
    return 1;
  }
  return Math.min(MAXIMUM_BUCKET_COUNT, Math.max(1, Math.floor(widthPx / MINIMUM_BUCKET_WIDTH_PX)));
};

const emptyBuckets = (bucketCount: number) => {
  const buckets: MutableOverviewBucket[] = [];
  for (let index = 0; index < bucketCount; index += 1) {
    buckets.push({
      count: 0,
      interval: null,
      status: null,
      statusRank: -1,
      kind: null,
      kindCount: 0,
    });
  }
  return buckets;
};

const statusPriority = (status: AgentTrajectoryStatus) => {
  if (status === "failed" || status === "aborted") {
    return 2;
  }
  return status === "running" ? 1 : 0;
};

const includeBucketFact = (
  bucket: MutableOverviewBucket,
  start: number,
  end: number,
  status: AgentTrajectoryStatus,
) => {
  bucket.count += 1;
  if (bucket.interval) {
    if (start < bucket.interval.start) {
      bucket.interval.start = start;
    }
    if (end > bucket.interval.end) {
      bucket.interval.end = end;
    }
  } else {
    bucket.interval = { start, end };
  }
  const rank = statusPriority(status);
  if (rank > bucket.statusRank) {
    bucket.statusRank = rank;
    bucket.status = status;
  }
};

const includeLaneFact = (
  bucket: MutableOverviewBucket,
  kindCounts: Int32Array,
  bucketIndex: number,
  start: number,
  end: number,
  status: AgentTrajectoryStatus,
  kind: AgentTrajectoryItemKind,
) => {
  includeBucketFact(bucket, start, end, status);
  const slot = bucketIndex * ITEM_KIND_COUNT + kindIndexFor(kind);
  const nextKindCount = kindCounts[slot]! + 1;
  kindCounts[slot] = nextKindCount;
  if (nextKindCount > bucket.kindCount) {
    bucket.kindCount = nextKindCount;
    bucket.kind = kind;
  }
};

const midpoint = (interval: AgentTrajectoryTimeRange) =>
  interval.start + (interval.end - interval.start) / 2;

const safeBucketCount = (bucketCount: number) =>
  Number.isFinite(bucketCount) && bucketCount > 0
    ? Math.min(MAXIMUM_BUCKET_COUNT, Math.floor(bucketCount))
    : 0;

export interface AgentTrajectoryOverviewOptions {
  scale?: TrajectoryTimeScale | null;
  includeLanes?: boolean;
}

export const createAgentTrajectoryOverview = (
  presentation: AgentTrajectoryPresentation,
  viewport: AgentTrajectoryTimeRange | null,
  bucketCount: number,
  options?: AgentTrajectoryOverviewOptions,
): AgentTrajectoryOverview => {
  const domain = validTrajectoryRange(presentation.timeDomain);
  const count = safeBucketCount(bucketCount);
  if (!domain || count === 0) {
    return {
      viewport: null,
      bucketCount: 0,
      lanes: { activity: [], model: [], tool: [] },
      turnBoundaries: [],
    };
  }

  const activeViewport = clampTrajectoryRangeToDomain(domain, viewport);
  const scale =
    options && "scale" in options
      ? options.scale
      : createTrajectoryTimeScale(presentation, activeViewport);
  const includeLanes = options?.includeLanes !== false;
  const lanes: Record<AgentTrajectoryLane, MutableOverviewBucket[]> | null = includeLanes
    ? {
        activity: emptyBuckets(count),
        model: emptyBuckets(count),
        tool: emptyBuckets(count),
      }
    : null;
  const laneKindCounts: Record<AgentTrajectoryLane, Int32Array> | null = includeLanes
    ? {
        activity: new Int32Array(count * ITEM_KIND_COUNT),
        model: new Int32Array(count * ITEM_KIND_COUNT),
        tool: new Int32Array(count * ITEM_KIND_COUNT),
      }
    : null;
  const turnBoundaries = emptyBuckets(count);

  const maxIndex = count - 1;
  const linearViewport =
    scale && scale.gaps.length > 0 ? null : (scale?.viewport ?? activeViewport);
  const linearSpan = linearViewport ? linearViewport.end - linearViewport.start : 0;
  const useLinearIndex = linearViewport !== null && linearSpan > 0 && Number.isFinite(linearSpan);
  const linearStart = linearViewport ? linearViewport.start : 0;
  const linearEnd = linearViewport ? linearViewport.end : 0;

  const bucketIndex = (time: number) => {
    if (useLinearIndex) {
      const clamped = time < linearStart ? linearStart : time > linearEnd ? linearEnd : time;
      const index = Math.floor(((clamped - linearStart) / linearSpan) * count);
      return index > maxIndex ? maxIndex : index < 0 ? 0 : index;
    }
    if (scale) {
      const index = Math.floor(scale.toRatio(time) * count);
      return index > maxIndex ? maxIndex : index < 0 ? 0 : index;
    }
    return 0;
  };

  if (lanes && laneKindCounts) {
    for (const item of presentation.items) {
      const interval = item.interval;
      if (!interval || !trajectoryRangesOverlap(interval, activeViewport)) {
        continue;
      }
      const index = bucketIndex(midpoint(interval));
      includeLaneFact(
        lanes[item.lane][index]!,
        laneKindCounts[item.lane],
        index,
        interval.start,
        interval.end,
        item.item.status,
        item.item.kind,
      );
    }
  }

  for (const group of presentation.groups) {
    const turn = group.turn;
    const status = turn?.status;
    if (!turn || !status) {
      continue;
    }
    const startedAt = finiteTrajectoryNumber(turn.startedAt);
    if (
      startedAt !== undefined &&
      startedAt >= activeViewport.start &&
      startedAt <= activeViewport.end
    ) {
      includeBucketFact(turnBoundaries[bucketIndex(startedAt)]!, startedAt, startedAt, status);
    }
    const endedAt = finiteTrajectoryNumber(turn.endedAt);
    if (endedAt !== undefined && endedAt >= activeViewport.start && endedAt <= activeViewport.end) {
      includeBucketFact(turnBoundaries[bucketIndex(endedAt)]!, endedAt, endedAt, status);
    }
  }

  return {
    viewport: activeViewport,
    bucketCount: count,
    lanes: lanes
      ? {
          activity: finalizeBuckets(lanes.activity),
          model: finalizeBuckets(lanes.model),
          tool: finalizeBuckets(lanes.tool),
        }
      : { activity: [], model: [], tool: [] },
    turnBoundaries: finalizeBuckets(turnBoundaries),
  };
};

const finalizeBuckets = (
  buckets: readonly MutableOverviewBucket[],
): AgentTrajectoryOverviewBucket[] =>
  buckets.map(({ count, interval, status, kind }) => ({ count, interval, status, kind }));
