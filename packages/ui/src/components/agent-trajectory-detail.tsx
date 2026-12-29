import { For, Show, createMemo } from "solid-js";
import type { MessageKey } from "../i18n/i18n";
import { useTranslation } from "../i18n/context";
import { formatClockTime } from "../lib/format";
import type {
  AgentCanonicalSelection,
  AgentTrajectoryStatus,
} from "../lib/agent-session/session-types";
import { agentSelectionKey } from "../lib/agent-session/identity";
import type {
  AgentTrajectoryItem,
  AgentTrajectoryToolItem,
} from "../lib/agent-session/trajectory-types";
import {
  trajectoryRawRecordsFor,
  type AgentTrajectoryRawRecordRole,
} from "../lib/agent-session/trajectory-raw-records";
import {
  truncateTrajectoryDisplayText,
  type AgentTrajectoryPresentationItem,
  type AgentTrajectoryWarningGroup,
} from "../lib/agent-session/trajectory-presentation";
import {
  formatTrajectoryDuration,
  trajectoryKindMessageKey,
  trajectoryRetryValue,
  trajectoryStatusMessageKey,
  trajectoryWarningMessageKey,
} from "./agent-trajectory-format";
import { Button } from "./button";

const statusTone: Record<AgentTrajectoryStatus, string> = {
  completed: "border-success text-success",
  running: "border-warning text-warning",
  failed: "border-error text-error",
  aborted: "border-error text-error",
};

const rawRecordMessageKey: Record<AgentTrajectoryRawRecordRole, MessageKey> = {
  record: "trajectory.raw",
  call: "trajectory.rawCall",
  result: "trajectory.rawResult",
};

interface DetailAction {
  readonly id: "record" | "call" | "result" | "completion";
  readonly labelKey:
    | "trajectory.openRecord"
    | "trajectory.openCall"
    | "trajectory.openResult"
    | "trajectory.openCompletion";
  readonly selection: AgentCanonicalSelection;
}

interface TokenUsageFact {
  readonly labelKey: MessageKey;
  readonly value: number;
}

const nonEmptyText = (value: string | undefined) => {
  const text = value?.trim();
  return text || undefined;
};

const boundedNonEmptyText = (value: string | undefined) => {
  const text = nonEmptyText(value);
  return text ? truncateTrajectoryDisplayText(text) : undefined;
};

const finiteNumber = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const finiteNonNegativeNumber = (value: number | undefined) => {
  const number = finiteNumber(value);
  return number !== undefined && number >= 0 ? number : undefined;
};

const toolEndpointActions = (item: AgentTrajectoryToolItem): DetailAction[] => {
  const actions: DetailAction[] = [];
  if (item.callSelection) {
    actions.push({ id: "call", labelKey: "trajectory.openCall", selection: item.callSelection });
  }
  if (item.resultSelection) {
    actions.push({
      id: "result",
      labelKey: "trajectory.openResult",
      selection: item.resultSelection,
    });
  }
  if (item.completionSelection) {
    actions.push({
      id: "completion",
      labelKey: "trajectory.openCompletion",
      selection: item.completionSelection,
    });
  }
  return actions;
};

const detailActionsFor = (item: AgentTrajectoryItem): DetailAction[] => {
  if (item.kind !== "tool") {
    return [{ id: "record", labelKey: "trajectory.openRecord", selection: item.selection }];
  }

  const endpointActions = toolEndpointActions(item);
  return endpointActions.length > 0
    ? endpointActions
    : [{ id: "record", labelKey: "trajectory.openRecord", selection: item.selection }];
};

const warningActionVisibility = (
  warningGroups: readonly AgentTrajectoryWarningGroup[],
  actions: readonly DetailAction[],
) => {
  const displayedSelections = new Set(actions.map((action) => agentSelectionKey(action.selection)));
  return warningGroups.map((group) => {
    const identity = agentSelectionKey(group.warning.selection);
    if (displayedSelections.has(identity)) {
      return false;
    }
    displayedSelections.add(identity);
    return true;
  });
};

const tokenUsageFactsFor = (item: AgentTrajectoryItem): TokenUsageFact[] => {
  if (item.kind !== "assistant" && item.kind !== "reasoning") {
    return [];
  }

  const tokenUsage = item.tokenUsage;
  if (!tokenUsage) {
    return [];
  }

  const candidates: readonly [MessageKey, number | undefined][] = [
    ["trajectory.token.input", tokenUsage.inputTokens],
    ["trajectory.token.output", tokenUsage.outputTokens],
    ["trajectory.token.cacheWrite", tokenUsage.cacheCreationInputTokens],
    ["trajectory.token.cacheRead", tokenUsage.cacheReadInputTokens],
    ["trajectory.token.reasoning", tokenUsage.reasoningOutputTokens],
  ];
  const facts: TokenUsageFact[] = [];
  for (const [labelKey, candidate] of candidates) {
    const value = finiteNonNegativeNumber(candidate);
    if (value !== undefined) {
      facts.push({ labelKey, value });
    }
  }
  return facts;
};

const DetailFact = (props: {
  label: string;
  value: string | number;
  preserveWhitespace?: boolean | undefined;
}) => (
  <div class="flex min-w-0 flex-col gap-1">
    <dt class="uq-label">{props.label}</dt>
    <dd
      class={[
        "m-0 break-words font-mono text-[11px] text-text-secondary",
        props.preserveWhitespace ? "whitespace-pre-wrap" : "",
      ]}
    >
      {props.value}
    </dd>
  </div>
);

const UnattachedWarningGroups = (props: {
  groups: readonly AgentTrajectoryWarningGroup[];
  onOpenUnattachedWarning: (selection: AgentCanonicalSelection) => void;
}) => {
  const i18n = useTranslation();

  return (
    <Show when={props.groups.length > 0}>
      <section class="flex flex-col gap-2" aria-labelledby="trajectory-detail-unattached-warnings">
        <h3 id="trajectory-detail-unattached-warnings" class="uq-label m-0">
          {i18n.t("trajectory.warnings")}
        </h3>
        <ul class="m-0 flex list-none flex-col gap-2 p-0">
          <For each={props.groups} keyed={(group) => group.warning.kind}>
            {(group) => (
              <li class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning px-2 py-1.5 text-[11px] text-warning">
                <span>
                  {i18n.t(trajectoryWarningMessageKey(group().warning))} · {group().count} ·{" "}
                  {i18n.t("trajectory.line", { line: group().warning.lineNumber })}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`${i18n.t("trajectory.openRecord")}: ${i18n.t("trajectory.line", {
                    line: group().warning.lineNumber,
                  })}`}
                  onClick={() => props.onOpenUnattachedWarning(group().warning.selection)}
                >
                  {i18n.t("trajectory.openRecord")}
                </Button>
              </li>
            )}
          </For>
        </ul>
      </section>
    </Show>
  );
};

export type TrajectoryRawJson =
  | { readonly kind: "full"; readonly text: string; readonly truncated: boolean }
  | { readonly kind: "preview" };

const RawJsonBlock = (props: { title: string; raw: TrajectoryRawJson | null }) => {
  const i18n = useTranslation();

  return (
    <Show when={props.raw}>
      {(raw) => {
        const fullRaw = createMemo(() => {
          const current = raw();
          return current.kind === "full" ? current : null;
        });

        return (
          <section class="flex min-w-0 flex-col gap-1.5" data-trajectory-raw>
            <h3 class="uq-label m-0">{props.title}</h3>
            <Show
              when={fullRaw()}
              fallback={
                <p class="m-0 text-[11px] text-text-tertiary">
                  {i18n.t("trajectory.rawUnavailable")}
                </p>
              }
            >
              {(full) => (
                <>
                  <pre class="m-0 max-h-72 overflow-auto rounded-md border border-border bg-surface-50 p-2 font-mono text-[10.5px] leading-[1.6] break-words whitespace-pre-wrap text-text-secondary">
                    {full().text}
                  </pre>
                  <Show when={full().truncated}>
                    <p class="m-0 text-[10.5px] text-text-tertiary">
                      {i18n.t("trajectory.rawTruncated")}
                    </p>
                  </Show>
                </>
              )}
            </Show>
          </section>
        );
      }}
    </Show>
  );
};

export interface AgentTrajectoryDetailProps {
  item: AgentTrajectoryPresentationItem | null;
  unattachedWarningGroups: readonly AgentTrajectoryWarningGroup[];
  resolveRawJson: (recordId: string) => TrajectoryRawJson | null;
  onOpenSelection: (selection: AgentCanonicalSelection) => void;
  onOpenUnattachedWarning: (selection: AgentCanonicalSelection) => void;
}

export const AgentTrajectoryDetail = (props: AgentTrajectoryDetailProps) => {
  const i18n = useTranslation();

  return (
    <Show
      when={props.item}
      fallback={
        <div
          data-trajectory-detail-item-token=""
          class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
        >
          <h2 class="uq-label m-0">{i18n.t("trajectory.detail")}</h2>
          <p class="m-0 text-[12px] text-text-tertiary">{i18n.t("trajectory.detailEmpty")}</p>
          <UnattachedWarningGroups
            groups={props.unattachedWarningGroups}
            onOpenUnattachedWarning={props.onOpenUnattachedWarning}
          />
        </div>
      }
    >
      {(item) => {
        const actions = createMemo(() => detailActionsFor(item().item));
        const warningActions = createMemo(() =>
          warningActionVisibility(item().warningGroups, actions()),
        );
        const canonicalLabel = createMemo(() => boundedNonEmptyText(item().detail?.event.label));
        const toolName = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "tool"
            ? boundedNonEmptyText(trajectoryItem.toolName)
            : undefined;
        });
        const callId = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "tool" &&
            trajectoryItem.callId !== undefined &&
            trajectoryItem.callId.length > 0
            ? truncateTrajectoryDisplayText(trajectoryItem.callId)
            : undefined;
        });
        const metadata = createMemo(() => {
          const trajectoryItem = item().item;
          const turnIndex = trajectoryItem.turnIndex ?? item().turn?.turnIndex;
          return [
            i18n.t("trajectory.line", { line: trajectoryItem.lineNumber }),
            turnIndex === undefined ? "" : i18n.t("trajectory.turn", { turn: turnIndex }),
          ].filter(Boolean);
        });
        const time = createMemo(() => {
          const trajectoryItem = item().item;
          return finiteNumber(trajectoryItem.timestamp) === undefined
            ? ""
            : formatClockTime(trajectoryItem.timestamp, i18n.locale);
        });
        const duration = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "tool"
            ? formatTrajectoryDuration(trajectoryItem.durationMs, i18n.locale)
            : "";
        });
        const startedAt = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "tool" &&
            finiteNumber(trajectoryItem.startedAt) !== undefined
            ? formatClockTime(trajectoryItem.startedAt, i18n.locale)
            : "";
        });
        const endedAt = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "tool" &&
            finiteNumber(trajectoryItem.endedAt) !== undefined
            ? formatClockTime(trajectoryItem.endedAt, i18n.locale)
            : "";
        });
        const derivedStep = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "assistant" || trajectoryItem.kind === "reasoning"
            ? trajectoryItem.step
            : undefined;
        });
        const retry = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "api-error"
            ? trajectoryRetryValue(trajectoryItem, i18n.t)
            : "";
        });
        const retryDelay = createMemo(() => {
          const trajectoryItem = item().item;
          return trajectoryItem.kind === "api-error"
            ? formatTrajectoryDuration(trajectoryItem.retryInMs, i18n.locale)
            : "";
        });
        const tokenUsageFacts = createMemo(() => tokenUsageFactsFor(item().item));
        const rawRecords = createMemo(() => trajectoryRawRecordsFor(item().item));
        const kind = createMemo(() => i18n.t(trajectoryKindMessageKey[item().item.kind]));
        const summary = createMemo(() => truncateTrajectoryDisplayText(item().summary) || kind());
        const status = createMemo(() => i18n.t(trajectoryStatusMessageKey[item().item.status]));
        const hasDetailFacts = createMemo(() =>
          Boolean(
            time() ||
            duration() ||
            startedAt() ||
            endedAt() ||
            toolName() ||
            callId() ||
            derivedStep() ||
            retry() ||
            retryDelay(),
          ),
        );

        return (
          <div
            data-trajectory-detail-item-token={item().ordinal}
            class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
          >
            <h2 class="uq-label m-0">{i18n.t("trajectory.detail")}</h2>

            <div class="flex min-w-0 flex-col gap-2">
              <p class="m-0 break-words text-[14px] leading-5 text-text-primary">{summary()}</p>
              <Show when={canonicalLabel()}>
                {(label) => (
                  <p class="m-0 break-words font-mono text-[11px] text-text-secondary">{label()}</p>
                )}
              </Show>
              <div class="flex flex-wrap items-center gap-2">
                <span class="rounded-xs border border-border-medium px-1.5 py-0.5 font-mono text-[10.5px] text-text-secondary">
                  {kind()}
                </span>
                <span
                  class={[
                    "rounded-xs border px-1.5 py-0.5 font-mono text-[10.5px]",
                    statusTone[item().item.status],
                  ]}
                >
                  {status()}
                </span>
              </div>
            </div>

            <div class="flex flex-wrap gap-x-2 gap-y-1 font-mono text-[11px] text-text-secondary">
              <For each={metadata()} keyed={false}>
                {(entry) => <span>{entry()}</span>}
              </For>
            </div>

            <Show when={hasDetailFacts()}>
              <dl class="grid grid-cols-2 gap-x-3 gap-y-3">
                <Show when={time()}>
                  {(value) => <DetailFact label={i18n.t("trajectory.time")} value={value()} />}
                </Show>
                <Show when={duration()}>
                  {(value) => <DetailFact label={i18n.t("trajectory.duration")} value={value()} />}
                </Show>
                <Show when={startedAt()}>
                  {(value) => <DetailFact label={i18n.t("trajectory.startedAt")} value={value()} />}
                </Show>
                <Show when={endedAt()}>
                  {(value) => <DetailFact label={i18n.t("trajectory.endedAt")} value={value()} />}
                </Show>
                <Show when={toolName()}>
                  {(value) => <DetailFact label={i18n.t("trajectory.kind.tool")} value={value()} />}
                </Show>
                <Show when={callId()}>
                  {(value) => (
                    <DetailFact
                      label={i18n.t("trajectory.callId")}
                      value={value()}
                      preserveWhitespace
                    />
                  )}
                </Show>
                <Show when={retry()}>
                  {(value) => <DetailFact label={i18n.t("trajectory.retry")} value={value()} />}
                </Show>
                <Show when={retryDelay()}>
                  {(value) => (
                    <DetailFact label={i18n.t("trajectory.retryDelay")} value={value()} />
                  )}
                </Show>
                <Show when={derivedStep()}>
                  {(step) => (
                    <DetailFact
                      label={i18n.t("trajectory.derivedStep", { step: step().index })}
                      value={i18n.t("trajectory.derivedStepHint")}
                    />
                  )}
                </Show>
              </dl>
            </Show>

            <Show when={tokenUsageFacts().length > 0}>
              <dl class="grid grid-cols-2 gap-x-3 gap-y-3 border-t border-border pt-3">
                <For each={tokenUsageFacts()} keyed={(fact) => fact.labelKey}>
                  {(fact) => <DetailFact label={i18n.t(fact().labelKey)} value={fact().value} />}
                </For>
              </dl>
            </Show>

            <For each={rawRecords()} keyed={(record) => `${record.role}:${record.recordId}`}>
              {(record) => (
                <RawJsonBlock
                  title={i18n.t(rawRecordMessageKey[record().role])}
                  raw={props.resolveRawJson(record().recordId)}
                />
              )}
            </For>

            <div class="flex flex-wrap gap-2">
              <For each={actions()} keyed={(action) => action.id}>
                {(action) => (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => props.onOpenSelection(action().selection)}
                  >
                    {i18n.t(action().labelKey)}
                  </Button>
                )}
              </For>
            </div>

            <Show when={item().warningGroups.length > 0}>
              <section class="flex flex-col gap-2" aria-labelledby="trajectory-detail-warnings">
                <h3 id="trajectory-detail-warnings" class="uq-label m-0">
                  {i18n.t("trajectory.warnings")}
                </h3>
                <ul class="m-0 flex list-none flex-col gap-2 p-0">
                  <For each={item().warningGroups} keyed={(group) => group.warning.kind}>
                    {(group, index) => (
                      <li class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning px-2 py-1.5 text-[11px] text-warning">
                        <span>
                          {i18n.t(trajectoryWarningMessageKey(group().warning))} · {group().count} ·{" "}
                          {i18n.t("trajectory.line", { line: group().warning.lineNumber })}
                        </span>
                        <Show when={warningActions()[index()]}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            aria-label={`${i18n.t("trajectory.openRecord")}: ${i18n.t(
                              "trajectory.line",
                              {
                                line: group().warning.lineNumber,
                              },
                            )}`}
                            onClick={() => props.onOpenSelection(group().warning.selection)}
                          >
                            {i18n.t("trajectory.openRecord")}
                          </Button>
                        </Show>
                      </li>
                    )}
                  </For>
                </ul>
              </section>
            </Show>
            <UnattachedWarningGroups
              groups={props.unattachedWarningGroups}
              onOpenUnattachedWarning={props.onOpenUnattachedWarning}
            />
          </div>
        );
      }}
    </Show>
  );
};
