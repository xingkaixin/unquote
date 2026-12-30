import type { JSX } from "@solidjs/web";
import {
  For,
  Show,
  createDeferred,
  createEffect,
  createMemo,
  createSignal,
  untrack,
} from "solid-js";
import { isFullRecord, isParsed, stringifyJsonNodeBounded } from "@unquote/core";
import type { FullJsonNode, JsonlRecord } from "@unquote/core";
import type { MessageKey } from "../i18n/i18n";
import { useTranslation } from "../i18n/context";
import type {
  AgentCanonicalSelection,
  AgentDetailSelection,
} from "../lib/agent-session/session-types";
import type { AgentSessionModel } from "../lib/agent-session/model-types";
import { trajectoryRawRecordsFor } from "../lib/agent-session/trajectory-raw-records";
import {
  agentTrajectoryFilterKinds,
  agentTrajectoryFilterStatuses,
  createAgentTrajectoryPresentation,
  filterAgentTrajectoryPresentation,
  truncateTrajectoryDisplayText,
  type AgentTrajectoryFilterKind,
  type AgentTrajectoryFilterStatus,
  type AgentTrajectoryPresentation,
  type AgentTrajectoryPresentationItem,
  type AgentTrajectoryPresentationSummary,
  type AgentTrajectoryTimeRange,
  type FilteredAgentTrajectoryPresentation,
} from "../lib/agent-session/trajectory-presentation";
import type { TrajectoryFilters } from "../lib/trajectory-filters";
import { AgentTrajectoryDetail, type TrajectoryRawJson } from "./agent-trajectory-detail";
import {
  formatLocaleNumber,
  formatTrajectoryDuration,
  trajectoryKindMessageKey,
  trajectoryStatusMessageKey,
} from "./agent-trajectory-format";
import {
  AgentTrajectoryLedger,
  trajectoryLedgerVirtualizationThreshold,
} from "./agent-trajectory-ledger";
import { AgentTrajectoryOverview } from "./agent-trajectory-overview";
import { AgentTrajectoryToolSummaryTable } from "./agent-trajectory-tool-summary";
import { Button } from "./button";
import { WorkspaceColumns } from "./workspace-columns";

const MISSING_METRIC_VALUE = "—";

const filterKindMessageKey = {
  all: "trajectory.kind.all",
  ...trajectoryKindMessageKey,
} satisfies Record<AgentTrajectoryFilterKind, MessageKey>;

const filterStatusMessageKey = {
  all: "trajectory.kind.all",
  ...trajectoryStatusMessageKey,
} satisfies Record<AgentTrajectoryFilterStatus, MessageKey>;

const isAgentTrajectoryFilterKind = (value: string): value is AgentTrajectoryFilterKind =>
  agentTrajectoryFilterKinds.some((kind) => kind === value);

const isAgentTrajectoryFilterStatus = (value: string): value is AgentTrajectoryFilterStatus =>
  agentTrajectoryFilterStatuses.some((status) => status === value);

const formatMetricNumber = (value: number | undefined, locale: string) => {
  if (value === undefined || !Number.isFinite(value)) {
    return MISSING_METRIC_VALUE;
  }
  return formatLocaleNumber(value, locale);
};

const MetricChip = (props: {
  id: string;
  label: string;
  actionLabel?: string | undefined;
  onAction?: (() => void) | undefined;
  children: JSX.Element;
}) => (
  <Show
    when={props.onAction}
    fallback={
      <span data-trajectory-metric={props.id} class="inline-flex items-baseline gap-1.5">
        <span class="text-[11.5px] text-text-tertiary">{props.label}</span>
        <span class="font-mono text-[12.5px] font-semibold tabular-nums text-text-primary">
          {props.children}
        </span>
      </span>
    }
  >
    <button
      type="button"
      data-trajectory-metric={props.id}
      aria-label={props.actionLabel}
      title={props.actionLabel}
      onClick={() => props.onAction?.()}
      class="inline-flex items-baseline gap-1.5 rounded-xs border border-error bg-error-soft px-1.5 py-0.5 text-left text-error focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
    >
      <span class="text-[11px] font-medium">{props.label}</span>
      <span class="font-mono text-[12px] font-semibold tabular-nums">{props.children}</span>
    </button>
  </Show>
);

interface TrajectoryHeaderBarProps {
  summary: AgentTrajectoryPresentationSummary;
  query: string;
  kind: AgentTrajectoryFilterKind;
  status: AgentTrajectoryFilterStatus;
  toolName: string | null;
  hasTimeRange: boolean;
  visibleCount: number;
  totalCount: number;
  onQueryChange: (query: string) => void;
  onKindChange: (kind: AgentTrajectoryFilterKind) => void;
  onStatusChange: (status: AgentTrajectoryFilterStatus) => void;
  onToolNameChange: (toolName: string | null) => void;
  onFilterFailures: () => void;
  onClear: () => void;
}

const TrajectoryHeaderBar = (props: TrajectoryHeaderBarProps) => {
  const i18n = useTranslation();
  const duration = () =>
    formatTrajectoryDuration(props.summary.durationMs, i18n.locale) || MISSING_METRIC_VALUE;
  const hasFilters = () =>
    props.query.length > 0 ||
    props.kind !== "all" ||
    props.status !== "all" ||
    props.toolName !== null ||
    props.hasTimeRange;
  const toolNames = createMemo(() => {
    const names = props.summary.toolSummaries.map((tool) => tool.toolName);
    // A tool filter survives a model refresh within the Source Revision even
    // when the refreshed session no longer reports that tool.
    if (props.toolName !== null && !names.includes(props.toolName)) {
      names.unshift(props.toolName);
    }
    return names;
  });
  const selectClass =
    "h-7 rounded-md border border-border bg-surface-50 px-2 text-[12px] text-text-primary outline-none focus:border-accent focus:ring-1 focus:ring-accent";

  return (
    <section
      aria-label={i18n.t("trajectory.summary")}
      data-trajectory-summary
      class="flex min-w-0 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-100"
    >
      <div class="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2">
        <MetricChip id="turns" label={i18n.t("trajectory.metric.turns")}>
          {formatMetricNumber(props.summary.turns, i18n.locale)}
        </MetricChip>
        <MetricChip id="events" label={i18n.t("trajectory.metric.events")}>
          {formatMetricNumber(props.summary.events, i18n.locale)}
        </MetricChip>
        <MetricChip id="tools" label={i18n.t("trajectory.metric.tools")}>
          {formatMetricNumber(props.summary.tools, i18n.locale)}
        </MetricChip>
        <MetricChip
          id="failures"
          label={i18n.t("trajectory.metric.failures")}
          actionLabel={props.summary.failures > 0 ? i18n.t("trajectory.filterFailures") : undefined}
          onAction={props.summary.failures > 0 ? () => props.onFilterFailures() : undefined}
        >
          {formatMetricNumber(props.summary.failures, i18n.locale)}
        </MetricChip>
        <MetricChip id="duration" label={i18n.t("trajectory.metric.duration")}>
          {duration()}
        </MetricChip>
        <MetricChip id="tokens" label={i18n.t("trajectory.metric.tokens")}>
          <span class="inline-flex flex-wrap gap-x-2">
            <span>
              {i18n.t("trajectory.token.input")}{" "}
              {formatMetricNumber(props.summary.tokens.inputTokens, i18n.locale)}
            </span>
            <span>
              {i18n.t("trajectory.token.output")}{" "}
              {formatMetricNumber(props.summary.tokens.outputTokens, i18n.locale)}
            </span>
            <Show when={props.summary.tokens.cacheReadInputTokens !== undefined}>
              <span class="text-text-secondary">
                {i18n.t("trajectory.token.cacheRead")}{" "}
                {formatMetricNumber(props.summary.tokens.cacheReadInputTokens, i18n.locale)}
              </span>
            </Show>
            <Show when={props.summary.tokens.cacheCreationInputTokens !== undefined}>
              <span class="text-text-secondary">
                {i18n.t("trajectory.token.cacheWrite")}{" "}
                {formatMetricNumber(props.summary.tokens.cacheCreationInputTokens, i18n.locale)}
              </span>
            </Show>
            <Show when={props.summary.tokens.reasoningOutputTokens !== undefined}>
              <span class="text-text-secondary">
                {i18n.t("trajectory.token.reasoning")}{" "}
                {formatMetricNumber(props.summary.tokens.reasoningOutputTokens, i18n.locale)}
              </span>
            </Show>
          </span>
        </MetricChip>
        <span
          data-trajectory-warning-count
          class="inline-flex items-baseline gap-1.5 font-mono text-[10.5px] text-text-secondary"
        >
          {i18n.t("trajectory.warnings")}{" "}
          {formatMetricNumber(props.summary.warningCount, i18n.locale)}
        </span>
      </div>
      <Show when={props.summary.toolSummaries.length > 0}>
        <AgentTrajectoryToolSummaryTable
          summaries={props.summary.toolSummaries}
          selectedToolName={props.toolName}
          onToolNameChange={(nextToolName) => props.onToolNameChange(nextToolName)}
        />
      </Show>
      <div class="flex min-w-0 flex-wrap items-center gap-2 border-t border-border bg-surface-50 px-3 py-2">
        <input
          type="search"
          value={props.query}
          aria-label={i18n.t("trajectory.search")}
          placeholder={i18n.t("trajectory.searchPlaceholder")}
          onInput={(event) => props.onQueryChange(event.currentTarget.value)}
          onChange={(event) => props.onQueryChange(event.currentTarget.value)}
          class="h-7 min-w-[160px] flex-1 rounded-md border border-border bg-surface-50 px-2 text-[12px] text-text-primary outline-none placeholder:text-text-tertiary focus:border-accent focus:ring-1 focus:ring-accent"
        />
        <select
          value={props.kind}
          aria-label={i18n.t("trajectory.kind")}
          onChange={(event) => {
            const nextKind = event.currentTarget.value;
            if (isAgentTrajectoryFilterKind(nextKind)) {
              props.onKindChange(nextKind);
            } else {
              event.currentTarget.value = props.kind;
            }
          }}
          class={selectClass}
        >
          <For each={agentTrajectoryFilterKinds}>
            {(candidate) => (
              <option value={candidate} selected={props.kind === candidate}>
                {i18n.t(filterKindMessageKey[candidate])}
              </option>
            )}
          </For>
        </select>
        <select
          value={props.status}
          aria-label={i18n.t("trajectory.statusFilter")}
          onChange={(event) => {
            const nextStatus = event.currentTarget.value;
            if (isAgentTrajectoryFilterStatus(nextStatus)) {
              props.onStatusChange(nextStatus);
            } else {
              event.currentTarget.value = props.status;
            }
          }}
          class={selectClass}
        >
          <For each={agentTrajectoryFilterStatuses}>
            {(candidate) => (
              <option value={candidate} selected={props.status === candidate}>
                {i18n.t(filterStatusMessageKey[candidate])}
              </option>
            )}
          </For>
        </select>
        <Show when={toolNames().length > 0}>
          <select
            value={props.toolName ?? ""}
            aria-label={i18n.t("trajectory.toolFilter")}
            onChange={(event) => props.onToolNameChange(event.currentTarget.value || null)}
            class={`${selectClass} max-w-40`}
          >
            <option value="" selected={props.toolName === null}>
              {i18n.t("trajectory.kind.all")}
            </option>
            <For each={toolNames()}>
              {(candidate) => (
                <option value={candidate} selected={props.toolName === candidate}>
                  {truncateTrajectoryDisplayText(candidate)}
                </option>
              )}
            </For>
          </select>
        </Show>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!hasFilters()}
          onClick={() => props.onClear()}
        >
          {i18n.t("trajectory.clearFilters")}
        </Button>
        <p aria-live="polite" class="m-0 font-mono text-[10.5px] text-text-tertiary">
          {i18n.t("trajectory.visibleCount", {
            visible: props.visibleCount,
            total: props.totalCount,
          })}
        </p>
      </div>
    </section>
  );
};

// Raw JSON shown inline in the detail pane stays bounded; the full Record is
// one click away.
const RAW_JSON_CHARACTER_LIMIT = 20_000;

const rawJsonPreviewCache = new WeakMap<FullJsonNode, TrajectoryRawJson>();

interface CachedTrajectoryModelData {
  presentation: AgentTrajectoryPresentation;
  itemsById: ReadonlyMap<string, AgentTrajectoryPresentationItem>;
  defaultFiltered: FilteredAgentTrajectoryPresentation | null;
}

const trajectoryDataByModel = new WeakMap<AgentSessionModel, CachedTrajectoryModelData>();

const getCachedTrajectoryData = (model: AgentSessionModel): CachedTrajectoryModelData => {
  let cached = trajectoryDataByModel.get(model);
  if (!cached) {
    const presentation = createAgentTrajectoryPresentation(model);
    const itemsById = new Map<string, AgentTrajectoryPresentationItem>();
    for (const item of presentation.items) {
      itemsById.set(item.item.id, item);
    }
    cached = { presentation, itemsById, defaultFiltered: null };
    trajectoryDataByModel.set(model, cached);
  }
  return cached;
};

const getCachedRawJson = (node: FullJsonNode): TrajectoryRawJson => {
  let cached = rawJsonPreviewCache.get(node);
  if (!cached) {
    cached = {
      kind: "full",
      ...stringifyJsonNodeBounded(node, RAW_JSON_CHARACTER_LIMIT, { indent: 2 }),
    };
    rawJsonPreviewCache.set(node, cached);
  }
  return cached;
};

// Coalesce range-slider pointer drags for virtualized ledgers so the Overview
// stays responsive while the ledger settles once the thumb pauses.
const LEDGER_TIME_RANGE_DEFER_MS = 80;

export interface AgentTrajectoryViewProps {
  model: AgentSessionModel;
  // Streamed sources hold Preview Records; these swap in and request the
  // cached Full Record so the detail pane can show real JSON.
  resolveRecordById: (recordId: string) => JsonlRecord | null;
  requestFullRecordById: (recordId: string) => void;
  isDesktop: boolean;
  isCompact?: boolean | undefined;
  filters: TrajectoryFilters;
  detailSelection: AgentDetailSelection | null;
  onDetailSelectionChange: (selection: AgentDetailSelection) => void;
  onOpenRecord: (selection: AgentDetailSelection, endpointRecordId: string) => void;
}

export const AgentTrajectoryView = (props: AgentTrajectoryViewProps) => {
  const i18n = useTranslation();
  const isCompact = () => props.isCompact ?? false;
  const deferredQuery = createDeferred(() => props.filters.query);
  const trajectoryData = createMemo(() => getCachedTrajectoryData(props.model));
  const presentation = () => trajectoryData().presentation;
  const itemsById = () => trajectoryData().itemsById;
  const shouldDeferTimeRange = createMemo(
    () => presentation().items.length > trajectoryLedgerVirtualizationThreshold,
  );
  const [deferredTimeRange, setDeferredTimeRange] = createSignal<AgentTrajectoryTimeRange | null>(
    untrack(() => props.filters.timeRange),
  );
  createEffect(
    () => ({
      range: props.filters.timeRange,
      defer: shouldDeferTimeRange(),
    }),
    ({ range, defer }) => {
      if (!defer || range === null) {
        setDeferredTimeRange(range);
        return;
      }
      const timer = globalThis.setTimeout(() => {
        setDeferredTimeRange(range);
      }, LEDGER_TIME_RANGE_DEFER_MS);
      return () => globalThis.clearTimeout(timer);
    },
  );
  const ledgerTimeRange = createMemo(() =>
    !shouldDeferTimeRange() || props.filters.timeRange === null
      ? props.filters.timeRange
      : deferredTimeRange(),
  );
  const filteredPresentation = createMemo(() => {
    const data = trajectoryData();
    const query = deferredQuery();
    const kind = props.filters.kind;
    const status = props.filters.status;
    const toolName = props.filters.toolName;
    const timeRange = ledgerTimeRange();
    if (
      query === "" &&
      kind === "all" &&
      status === "all" &&
      toolName === null &&
      timeRange === null
    ) {
      data.defaultFiltered ??= filterAgentTrajectoryPresentation(data.presentation, {
        query,
        kind,
        status,
        toolName,
        timeRange,
      });
      return data.defaultFiltered;
    }
    return filterAgentTrajectoryPresentation(data.presentation, {
      query,
      kind,
      status,
      toolName,
      timeRange,
    });
  });
  const selectedItemId = createMemo(() =>
    props.detailSelection?.kind === "trajectory" ? props.detailSelection.id : undefined,
  );
  const selectedItem = createMemo(() => {
    const id = selectedItemId();
    return id ? (itemsById().get(id) ?? null) : null;
  });

  const selectedRawJson = createMemo(() => {
    const rawById = new Map<string, TrajectoryRawJson>();
    const currentItem = selectedItem();
    if (!currentItem) {
      return rawById;
    }
    for (const { recordId } of trajectoryRawRecordsFor(currentItem.item)) {
      if (rawById.has(recordId)) {
        continue;
      }
      const resolved = props.resolveRecordById(recordId);
      if (!resolved || !isParsed(resolved)) {
        continue;
      }
      rawById.set(
        recordId,
        isFullRecord(resolved) ? getCachedRawJson(resolved.node) : { kind: "preview" },
      );
    }
    return rawById;
  });

  const resolveRawJson = (recordId: string): TrajectoryRawJson | null =>
    selectedRawJson().get(recordId) ?? null;

  // Ask a streamed source for the Full Records of the selected item's raw
  // blocks; the cache update re-renders the detail pane with the JSON.
  createEffect(
    () => {
      const currentItem = selectedItem();
      const resolveRecord = props.resolveRecordById;
      const requestFull = props.requestFullRecordById;
      if (!currentItem) {
        return null;
      }
      const recordIds: string[] = [];
      for (const { recordId } of trajectoryRawRecordsFor(currentItem.item)) {
        const record = resolveRecord(recordId);
        if (record && isParsed(record) && !isFullRecord(record)) {
          recordIds.push(recordId);
        }
      }
      return { recordIds, requestFull };
    },
    (pending) => {
      if (!pending) {
        return;
      }
      for (const recordId of pending.recordIds) {
        pending.requestFull(recordId);
      }
    },
  );

  const selectItem = (itemId: string) => {
    const selection = props.model.selectTrajectory(itemId);
    if (!selection || selection.kind !== "trajectory") {
      return;
    }
    props.onDetailSelectionChange(selection);
  };

  const selectedTrajectorySelection = () => {
    const currentItem = selectedItem();
    if (!currentItem) {
      return null;
    }

    const selection = props.model.selectTrajectory(currentItem.item.id);
    return selection?.kind === "trajectory" ? selection : null;
  };

  const openSelectedItemSelection = (endpoint: AgentCanonicalSelection) => {
    const selection = selectedTrajectorySelection();
    if (!selection) {
      return;
    }

    props.onOpenRecord(selection, endpoint.recordId);
  };

  const openUnattachedWarning = (warning: AgentCanonicalSelection) => {
    props.onOpenRecord(selectedTrajectorySelection() ?? warning, warning.recordId);
  };

  return (
    <div data-trajectory-ready class="uq-agent-shell flex min-h-0 flex-1 flex-col">
      <WorkspaceColumns
        isDesktop={props.isDesktop}
        isCompact={isCompact()}
        bottomBarInset={isCompact()}
        rightWidth={380}
        rightLabel={i18n.t("trajectory.detail")}
        center={
          <div
            data-bottom-inset={isCompact() ? "" : undefined}
            class={[
              "flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-3 py-3",
              props.isDesktop ? "overflow-hidden" : "overflow-x-hidden overflow-y-auto",
            ]}
          >
            <TrajectoryHeaderBar
              summary={presentation().summary}
              query={props.filters.query}
              kind={props.filters.kind}
              status={props.filters.status}
              toolName={props.filters.toolName}
              hasTimeRange={props.filters.timeRange !== null}
              visibleCount={filteredPresentation().visibleItems.length}
              totalCount={presentation().items.length}
              onQueryChange={(nextQuery) => props.filters.setQuery(nextQuery)}
              onKindChange={(nextKind) => props.filters.setKind(nextKind)}
              onStatusChange={(nextStatus) => props.filters.setStatus(nextStatus)}
              onToolNameChange={(nextToolName) => props.filters.setToolName(nextToolName)}
              onFilterFailures={() => props.filters.setStatus("failed")}
              onClear={() => props.filters.clear()}
            />
            <AgentTrajectoryOverview
              presentation={presentation()}
              timeRange={props.filters.timeRange}
              onTimeRangeChange={(range) => props.filters.setTimeRange(range)}
              selectedItemId={selectedItemId()}
              onSelectItem={selectItem}
              class={props.isDesktop ? "" : "shrink-0"}
            />
            <section
              class={[
                "flex flex-col overflow-hidden rounded-lg border border-border bg-surface-100",
                props.isDesktop ? "min-h-0 flex-1" : "h-72 shrink-0",
              ]}
            >
              <h2 class="uq-label m-0 shrink-0 border-b border-border px-3 py-2">
                {i18n.t("trajectory.ledger")}
              </h2>
              <AgentTrajectoryLedger
                rows={filteredPresentation().ledgerRows}
                selectedItemId={selectedItemId()}
                onSelectItem={selectItem}
              />
            </section>
          </div>
        }
        right={
          <AgentTrajectoryDetail
            item={selectedItem()}
            unattachedWarningGroups={presentation().unattachedWarningGroups}
            resolveRawJson={resolveRawJson}
            onOpenSelection={openSelectedItemSelection}
            onOpenUnattachedWarning={openUnattachedWarning}
          />
        }
      />
    </div>
  );
};
