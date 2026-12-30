import type {
  AgentTrajectoryPresentation,
  AgentTrajectoryPresentationGroup,
  AgentTrajectoryPresentationItem,
} from "./trajectory-presentation-types";
import {
  trajectoryRangesOverlap,
  type AgentTrajectoryTimeRange,
  validTrajectoryRange,
} from "./trajectory-time";

export const agentTrajectoryFilterKinds = [
  "all",
  "user",
  "system",
  "assistant",
  "reasoning",
  "tool",
  "subagent",
  "compaction",
  "api-error",
] as const;

export type AgentTrajectoryFilterKind = (typeof agentTrajectoryFilterKinds)[number];

export const agentTrajectoryFilterStatuses = [
  "all",
  "completed",
  "running",
  "failed",
  "aborted",
] as const;

export type AgentTrajectoryFilterStatus = (typeof agentTrajectoryFilterStatuses)[number];

export interface AgentTrajectoryPresentationFilter {
  readonly query?: string;
  readonly kind?: AgentTrajectoryFilterKind;
  readonly status?: AgentTrajectoryFilterStatus;
  readonly toolName?: string | null;
  readonly timeRange?: AgentTrajectoryTimeRange | null;
}

export interface AgentTrajectoryLedgerTurnHeader {
  readonly type: "turn-header";
  readonly group: AgentTrajectoryPresentationGroup;
}

export interface AgentTrajectoryLedgerItemRow {
  readonly type: "item";
  readonly group: AgentTrajectoryPresentationGroup;
  readonly item: AgentTrajectoryPresentationItem;
  readonly positionInSet: number;
  readonly setSize: number;
}

export type AgentTrajectoryLedgerRow =
  | AgentTrajectoryLedgerTurnHeader
  | AgentTrajectoryLedgerItemRow;

export interface FilteredAgentTrajectoryPresentation {
  readonly visibleItems: readonly AgentTrajectoryPresentationItem[];
  readonly ledgerRows: readonly AgentTrajectoryLedgerRow[];
}

const matchesFilter = (
  item: AgentTrajectoryPresentationItem,
  query: string,
  kind: AgentTrajectoryFilterKind,
  status: AgentTrajectoryFilterStatus,
  toolName: string | null,
  timeRange: AgentTrajectoryTimeRange | null,
) => {
  if (kind !== "all" && item.item.kind !== kind) {
    return false;
  }
  if (status !== "all" && item.item.status !== status) {
    return false;
  }
  if (toolName !== null && (item.item.kind !== "tool" || item.item.toolName !== toolName)) {
    return false;
  }
  if (query && !item.searchText.includes(query)) {
    return false;
  }
  return !timeRange || !item.interval || trajectoryRangesOverlap(item.interval, timeRange);
};

export const filterAgentTrajectoryPresentation = (
  presentation: AgentTrajectoryPresentation,
  filter: AgentTrajectoryPresentationFilter = {},
): FilteredAgentTrajectoryPresentation => {
  const query = filter.query?.trim().toLowerCase() ?? "";
  const kind = filter.kind ?? "all";
  const status = filter.status ?? "all";
  const toolName = filter.toolName ?? null;
  const timeRange = validTrajectoryRange(filter.timeRange);

  if (!query && kind === "all" && status === "all" && toolName === null && !timeRange) {
    const ledgerRows: AgentTrajectoryLedgerRow[] = [];
    const setSize = presentation.items.length;
    let positionInSet = 0;
    for (const group of presentation.groups) {
      if (group.items.length === 0) {
        continue;
      }
      ledgerRows.push({ type: "turn-header", group });
      for (const item of group.items) {
        positionInSet += 1;
        ledgerRows.push({ type: "item", group, item, positionInSet, setSize });
      }
    }
    return { visibleItems: presentation.items, ledgerRows };
  }

  const totalItems = presentation.items.length;
  const visibleItems: AgentTrajectoryPresentationItem[] = [];
  let visibleMask: Uint8Array | null = new Uint8Array(totalItems);
  let visibleSet: Set<AgentTrajectoryPresentationItem> | null = null;

  for (let index = 0; index < totalItems; index += 1) {
    const item = presentation.items[index]!;
    if (visibleMask && item.ordinal !== index) {
      visibleSet = new Set(visibleItems);
      visibleMask = null;
    }
    if (matchesFilter(item, query, kind, status, toolName, timeRange)) {
      visibleItems.push(item);
      if (visibleMask) {
        visibleMask[index] = 1;
      } else {
        visibleSet!.add(item);
      }
    }
  }

  const ledgerRows: AgentTrajectoryLedgerRow[] = [];
  const setSize = visibleItems.length;
  let positionInSet = 0;
  for (const group of presentation.groups) {
    let headerAdded = false;
    for (const item of group.items) {
      const visible = visibleMask ? visibleMask[item.ordinal] === 1 : visibleSet!.has(item);
      if (!visible) {
        continue;
      }
      if (!headerAdded) {
        ledgerRows.push({ type: "turn-header", group });
        headerAdded = true;
      }
      positionInSet += 1;
      ledgerRows.push({ type: "item", group, item, positionInSet, setSize });
    }
  }

  return { visibleItems, ledgerRows };
};
