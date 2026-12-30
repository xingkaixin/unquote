import { truncateAtCodePointBoundary } from "@unquote/core";
import type { AgentSessionDetail, AgentSessionModel } from "./model-types";
import type {
  AgentTrajectoryItem,
  AgentTrajectoryItemKind,
  AgentTrajectoryTurn,
} from "./trajectory-types";
import { finiteTrajectoryNumber, type AgentTrajectoryTimeRange } from "./trajectory-time";
import { collapseWhitespaceBounded, trimTextBounded } from "./agent-value-format";
import type {
  AgentTrajectoryLane,
  AgentTrajectoryPresentation,
  AgentTrajectoryPresentationItem,
} from "./trajectory-presentation-types";
import {
  EMPTY_WARNING_GROUPS,
  addWarningCandidate,
  associateWarnings,
  type AgentTrajectoryWarningGroup,
  type WarningCandidateIndex,
} from "./trajectory-presentation-warnings";
import {
  createTrajectoryPresentationSummary,
  createTrajectoryTimeDomain,
} from "./trajectory-presentation-summary";

export type { AgentTrajectoryTimeRange } from "./trajectory-time";

export type {
  AgentTrajectoryLane,
  AgentTrajectoryPresentation,
  AgentTrajectoryPresentationGroup,
  AgentTrajectoryPresentationItem,
  AgentTrajectoryPresentationSummary,
  AgentTrajectoryToolSummary,
} from "./trajectory-presentation-types";

export {
  agentTrajectoryFilterKinds,
  agentTrajectoryFilterStatuses,
  filterAgentTrajectoryPresentation,
} from "./trajectory-presentation-filter";

export type {
  AgentTrajectoryFilterKind,
  AgentTrajectoryFilterStatus,
  AgentTrajectoryLedgerItemRow,
  AgentTrajectoryLedgerRow,
  AgentTrajectoryLedgerTurnHeader,
  AgentTrajectoryPresentationFilter,
  FilteredAgentTrajectoryPresentation,
} from "./trajectory-presentation-filter";

export { agentTrajectoryWarningKinds } from "./trajectory-presentation-warnings";

export type { AgentTrajectoryWarningGroup } from "./trajectory-presentation-warnings";

const TRAJECTORY_DISPLAY_CHARACTER_LIMIT = 240;

const TRAJECTORY_TRUNCATION_PREFIX_LIMIT = TRAJECTORY_DISPLAY_CHARACTER_LIMIT - 1;

const UNASSIGNED_GROUP_ID = "unassigned";

export const truncateTrajectoryDisplayText = (text: string) => {
  if (text.length <= TRAJECTORY_DISPLAY_CHARACTER_LIMIT) {
    return text;
  }
  return `${truncateAtCodePointBoundary(text, TRAJECTORY_TRUNCATION_PREFIX_LIMIT)}…`;
};

const boundedNonEmptyText = (value: string | undefined) => {
  if (!value) {
    return undefined;
  }
  const bounded = trimTextBounded(
    value,
    TRAJECTORY_DISPLAY_CHARACTER_LIMIT,
    TRAJECTORY_TRUNCATION_PREFIX_LIMIT,
    "…",
  );
  return bounded || undefined;
};

const boundedPreviewFor = (detail: AgentSessionDetail | null): string | undefined => {
  const blockText = detail?.conversationItem?.block?.text;
  if (blockText) {
    const collapsed = collapseWhitespaceBounded(
      blockText,
      TRAJECTORY_DISPLAY_CHARACTER_LIMIT,
      TRAJECTORY_TRUNCATION_PREFIX_LIMIT,
      "…",
    );
    if (collapsed) {
      return collapsed;
    }
  }
  return boundedNonEmptyText(detail?.event.preview);
};

export const agentTrajectoryLaneFor = (kind: AgentTrajectoryItemKind): AgentTrajectoryLane => {
  switch (kind) {
    case "user":
    case "system":
    case "compaction":
    case "api-error":
      return "activity";
    case "assistant":
    case "reasoning":
      return "model";
    case "tool":
    case "subagent":
      return "tool";
  }
};

const intervalFor = (item: AgentTrajectoryItem): AgentTrajectoryTimeRange | null => {
  if (item.kind !== "tool") {
    const timestamp = finiteTrajectoryNumber(item.timestamp);
    return timestamp === undefined ? null : { start: timestamp, end: timestamp };
  }

  const startedAt = finiteTrajectoryNumber(item.startedAt);
  const endedAt = finiteTrajectoryNumber(item.endedAt);
  if (startedAt !== undefined && endedAt !== undefined) {
    return startedAt <= endedAt ? { start: startedAt, end: endedAt } : null;
  }

  const point = finiteTrajectoryNumber(item.timestamp);
  return point === undefined ? null : { start: point, end: point };
};

const searchTextFor = (
  item: AgentTrajectoryItem,
  detail: AgentSessionDetail | null,
  summary: string,
  hasPreview: boolean,
  turn: AgentTrajectoryTurn | null,
) => {
  const parts: string[] = [];
  const label = boundedNonEmptyText(detail?.event.label);
  if (label) {
    parts.push(label);
  }
  if (hasPreview) {
    parts.push(summary);
  }
  parts.push(item.kind, item.status);
  if (item.kind === "tool") {
    const toolName = boundedNonEmptyText(item.toolName);
    if (toolName) {
      parts.push(toolName);
    }
    const callId = boundedNonEmptyText(item.callId);
    if (callId) {
      parts.push(callId);
    }
  }
  parts.push(`line ${item.lineNumber}`, String(item.lineNumber));
  if (turn) {
    const turnId = boundedNonEmptyText(turn.id);
    if (turnId) {
      parts.push(turnId);
    }
    if (turn.turnIndex !== undefined) {
      parts.push(`turn ${turn.turnIndex}`);
    }
  }
  if (item.turnIndex !== undefined) {
    parts.push(`turn ${item.turnIndex}`);
  }
  return parts.join("\n").toLowerCase();
};

class TrajectoryPresentationItem implements AgentTrajectoryPresentationItem {
  readonly ordinal: number;
  readonly item: AgentTrajectoryItem;
  readonly detail: AgentSessionDetail | null;
  readonly summary: string;
  readonly lane: AgentTrajectoryLane;
  readonly interval: AgentTrajectoryTimeRange | null;
  warningGroups: readonly AgentTrajectoryWarningGroup[];
  readonly turn: AgentTrajectoryTurn | null;
  #hasPreview: boolean;
  #searchText: string | undefined;

  constructor(
    ordinal: number,
    item: AgentTrajectoryItem,
    detail: AgentSessionDetail | null,
    summary: string,
    hasPreview: boolean,
    lane: AgentTrajectoryLane,
    interval: AgentTrajectoryTimeRange | null,
    turn: AgentTrajectoryTurn | null,
  ) {
    this.ordinal = ordinal;
    this.item = item;
    this.detail = detail;
    this.summary = summary;
    this.#hasPreview = hasPreview;
    this.lane = lane;
    this.interval = interval;
    this.warningGroups = EMPTY_WARNING_GROUPS;
    this.turn = turn;
  }

  get searchText(): string {
    this.#searchText ??= searchTextFor(
      this.item,
      this.detail,
      this.summary,
      this.#hasPreview,
      this.turn,
    );
    return this.#searchText;
  }
}

interface MutablePresentationGroup {
  readonly ordinal: number;
  readonly id: string;
  readonly turn: AgentTrajectoryTurn | null;
  readonly items: TrajectoryPresentationItem[];
}

export const createAgentTrajectoryPresentation = (
  model: AgentSessionModel,
): AgentTrajectoryPresentation => {
  const trajectory = model.trajectory;
  const hasWarnings = trajectory.warnings.length > 0;

  const groups: MutablePresentationGroup[] = [];
  const groupByTurnId = new Map<string, MutablePresentationGroup>();
  for (const turn of trajectory.turns) {
    const group: MutablePresentationGroup = {
      ordinal: groups.length,
      id: turn.id,
      turn,
      items: [],
    };
    groups.push(group);
    groupByTurnId.set(turn.id, group);
  }

  const unassignedItems: TrajectoryPresentationItem[] = [];
  const presentationItems: TrajectoryPresentationItem[] = [];
  const candidatesBySelection: WarningCandidateIndex<TrajectoryPresentationItem> | null =
    hasWarnings ? new Map() : null;
  let timedItemCount = 0;

  for (const item of trajectory.items) {
    const detail = model.resolveDetail(item.selection);
    const group = item.turnId ? groupByTurnId.get(item.turnId) : undefined;
    const turn = group ? group.turn : null;
    const preview = boundedPreviewFor(detail);
    const summary =
      preview ??
      boundedNonEmptyText(detail?.event.label) ??
      (item.kind === "tool" ? boundedNonEmptyText(item.toolName) : undefined) ??
      "";
    const interval = intervalFor(item);
    if (interval) {
      timedItemCount += 1;
    }

    const presentationItem = new TrajectoryPresentationItem(
      presentationItems.length,
      item,
      detail,
      summary,
      preview !== undefined,
      agentTrajectoryLaneFor(item.kind),
      interval,
      turn,
    );
    presentationItems.push(presentationItem);
    (group ? group.items : unassignedItems).push(presentationItem);

    if (candidatesBySelection) {
      addWarningCandidate(candidatesBySelection, presentationItem, item);
    }
  }

  if (unassignedItems.length > 0) {
    groups.push({
      ordinal: groups.length,
      id: UNASSIGNED_GROUP_ID,
      turn: null,
      items: unassignedItems,
    });
  }

  const unattachedWarningGroups = candidatesBySelection
    ? associateWarnings(trajectory.warnings, candidatesBySelection)
    : EMPTY_WARNING_GROUPS;

  return {
    items: presentationItems,
    groups,
    summary: createTrajectoryPresentationSummary(trajectory),
    unattachedWarningGroups,
    timeDomain: createTrajectoryTimeDomain(presentationItems, trajectory.turns),
    timedItemCount,
  };
};
