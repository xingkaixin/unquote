import { agentSelectionKey } from "./identity";
import type { AgentTrajectoryItem, AgentTrajectoryWarning } from "./trajectory-types";

const agentTrajectoryWarningKindOrder = {
  "missing-timestamp": true,
  "missing-turn-start": true,
  "reversed-timestamp": true,
  "unpaired-tool-call": true,
  "unpaired-tool-result": true,
  "unpaired-tool-completion": true,
  "duplicate-tool-call-id": true,
  "duplicate-tool-result-id": true,
  "duplicate-tool-completion-id": true,
  "open-turn": true,
  "unattached-token-usage": true,
} as const satisfies Record<AgentTrajectoryWarning["kind"], true>;

// SAFETY: The local ordering literal is checked against the complete warning-kind union.
export const agentTrajectoryWarningKinds = Object.freeze(
  Object.keys(agentTrajectoryWarningKindOrder) as AgentTrajectoryWarning["kind"][],
);

export const EMPTY_WARNING_GROUPS: readonly AgentTrajectoryWarningGroup[] = Object.freeze([]);

export interface AgentTrajectoryWarningGroup {
  readonly warning: AgentTrajectoryWarning;
  readonly count: number;
}

interface MutableWarningGroup {
  warning: AgentTrajectoryWarning;
  count: number;
}

export interface WarningGroupCollector {
  groups: MutableWarningGroup[];
  groupsByKind: Map<AgentTrajectoryWarning["kind"], MutableWarningGroup>;
}

export interface MutableWarningTarget {
  warningGroups: readonly AgentTrajectoryWarningGroup[];
}

interface WarningCandidateGroup<TTarget extends MutableWarningTarget> {
  uniqueCandidate: TTarget | null;
  candidatesByCallId: Map<string, TTarget | null> | null;
}

export type WarningCandidateIndex<TTarget extends MutableWarningTarget> = Map<
  string,
  WarningCandidateGroup<TTarget>
>;

const nonEmptyCallId = (value: string | undefined) =>
  value !== undefined && value.length > 0 ? value : undefined;

const warningCallId = (warning: AgentTrajectoryWarning) =>
  "callId" in warning ? nonEmptyCallId(warning.callId) : undefined;

const registerCandidateKey = <TTarget extends MutableWarningTarget>(
  candidates: WarningCandidateIndex<TTarget>,
  target: TTarget,
  callId: string | undefined,
  key: string,
) => {
  let group = candidates.get(key);
  if (!group) {
    group = { uniqueCandidate: target, candidatesByCallId: null };
    candidates.set(key, group);
  } else if (group.uniqueCandidate !== target) {
    group.uniqueCandidate = null;
  }

  if (callId === undefined) {
    return;
  }
  let byCallId = group.candidatesByCallId;
  if (!byCallId) {
    byCallId = new Map();
    group.candidatesByCallId = byCallId;
  }
  const candidateForCallId = byCallId.get(callId);
  if (candidateForCallId === undefined) {
    byCallId.set(callId, target);
  } else if (candidateForCallId !== target) {
    byCallId.set(callId, null);
  }
};

export const createWarningGroupCollector = (): WarningGroupCollector => ({
  groups: [],
  groupsByKind: new Map(),
});

export const addWarningCandidate = <TTarget extends MutableWarningTarget>(
  candidates: WarningCandidateIndex<TTarget>,
  target: TTarget,
  item: AgentTrajectoryItem,
) => {
  if (item.kind !== "tool") {
    registerCandidateKey(candidates, target, undefined, agentSelectionKey(item.selection));
    return;
  }

  const callId = nonEmptyCallId(item.callId);
  const key0 = agentSelectionKey(item.selection);
  registerCandidateKey(candidates, target, callId, key0);

  let key1: string | undefined;
  if (item.callSelection) {
    const candidate = agentSelectionKey(item.callSelection);
    if (candidate !== key0) {
      key1 = candidate;
      registerCandidateKey(candidates, target, callId, candidate);
    }
  }

  let key2: string | undefined;
  if (item.resultSelection) {
    const candidate = agentSelectionKey(item.resultSelection);
    if (candidate !== key0 && candidate !== key1) {
      key2 = candidate;
      registerCandidateKey(candidates, target, callId, candidate);
    }
  }

  if (item.completionSelection) {
    const candidate = agentSelectionKey(item.completionSelection);
    if (candidate !== key0 && candidate !== key1 && candidate !== key2) {
      registerCandidateKey(candidates, target, callId, candidate);
    }
  }
};

const addWarningToGroups = (collector: WarningGroupCollector, warning: AgentTrajectoryWarning) => {
  const existing = collector.groupsByKind.get(warning.kind);
  if (existing) {
    existing.count += 1;
    return;
  }
  if (collector.groups.length === agentTrajectoryWarningKinds.length) {
    return;
  }
  const group = { warning, count: 1 };
  collector.groups.push(group);
  collector.groupsByKind.set(warning.kind, group);
};

export const associateWarnings = <TTarget extends MutableWarningTarget>(
  warnings: readonly AgentTrajectoryWarning[],
  candidates: ReadonlyMap<string, WarningCandidateGroup<TTarget>>,
): readonly AgentTrajectoryWarningGroup[] => {
  if (warnings.length === 0) {
    return EMPTY_WARNING_GROUPS;
  }

  const collectorsByTarget = new Map<TTarget, WarningGroupCollector>();
  let unattached: WarningGroupCollector | undefined;

  for (const warning of warnings) {
    const group = candidates.get(agentSelectionKey(warning.selection));
    const callId = warningCallId(warning);
    const target = group
      ? callId === undefined
        ? group.uniqueCandidate
        : group.candidatesByCallId?.get(callId)
      : undefined;

    if (target) {
      let collector = collectorsByTarget.get(target);
      if (!collector) {
        collector = createWarningGroupCollector();
        collectorsByTarget.set(target, collector);
        target.warningGroups = collector.groups;
      }
      addWarningToGroups(collector, warning);
    } else {
      unattached ??= createWarningGroupCollector();
      addWarningToGroups(unattached, warning);
    }
  }

  return unattached ? unattached.groups : EMPTY_WARNING_GROUPS;
};
