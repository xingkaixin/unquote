import { useCallback, useDeferredValue, useEffect, useMemo } from "react";
import type { ReactNode } from "react";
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
  type AgentTrajectoryPresentationSummary,
} from "../lib/agent-session/trajectory-presentation";
import type { TrajectoryFilters } from "../lib/trajectory-filters";
import { AgentTrajectoryDetail, type TrajectoryRawJson } from "./agent-trajectory-detail";
import {
  formatLocaleNumber,
  formatTrajectoryDuration,
  trajectoryKindMessageKey,
  trajectoryStatusMessageKey,
} from "./agent-trajectory-format";
import { AgentTrajectoryLedger } from "./agent-trajectory-ledger";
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

const MetricChip = ({
  id,
  label,
  actionLabel,
  onAction,
  children,
}: {
  id: string;
  label: string;
  actionLabel?: string;
  onAction?: () => void;
  children: ReactNode;
}) => {
  const content = (
    <>
      <span className="uq-label">{label}</span>
      <span className="font-mono text-[12px] text-text-primary">{children}</span>
    </>
  );

  if (onAction) {
    return (
      <button
        type="button"
        data-trajectory-metric={id}
        aria-label={actionLabel}
        title={actionLabel}
        onClick={onAction}
        className="inline-flex items-baseline gap-1.5 rounded-sm px-1 -mx-1 text-left hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
      >
        {content}
      </button>
    );
  }

  return (
    <span data-trajectory-metric={id} className="inline-flex items-baseline gap-1.5">
      {content}
    </span>
  );
};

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

const TrajectoryHeaderBar = ({
  summary,
  query,
  kind,
  status,
  toolName,
  hasTimeRange,
  visibleCount,
  totalCount,
  onQueryChange,
  onKindChange,
  onStatusChange,
  onToolNameChange,
  onFilterFailures,
  onClear,
}: TrajectoryHeaderBarProps) => {
  const { locale, t } = useTranslation();
  const duration = formatTrajectoryDuration(summary.durationMs, locale) || MISSING_METRIC_VALUE;
  const hasFilters =
    query.length > 0 || kind !== "all" || status !== "all" || toolName !== null || hasTimeRange;
  const toolNames = summary.toolSummaries.map((tool) => tool.toolName);
  // A tool filter survives a model refresh within the Source Revision even
  // when the refreshed session no longer reports that tool.
  if (toolName !== null && !toolNames.includes(toolName)) {
    toolNames.unshift(toolName);
  }
  const selectClass =
    "h-7 rounded-md border border-border bg-surface-50 px-2 text-[12px] text-text-primary outline-none focus:border-accent focus:ring-1 focus:ring-accent";

  return (
    <section
      aria-label={t("trajectory.summary")}
      data-trajectory-summary
      className="flex min-w-0 shrink-0 flex-col overflow-hidden rounded-lg border border-border bg-surface-100"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 px-3 py-2">
        <MetricChip id="turns" label={t("trajectory.metric.turns")}>
          {formatMetricNumber(summary.turns, locale)}
        </MetricChip>
        <MetricChip id="events" label={t("trajectory.metric.events")}>
          {formatMetricNumber(summary.events, locale)}
        </MetricChip>
        <MetricChip id="tools" label={t("trajectory.metric.tools")}>
          {formatMetricNumber(summary.tools, locale)}
        </MetricChip>
        <MetricChip
          id="failures"
          label={t("trajectory.metric.failures")}
          {...(summary.failures > 0
            ? { onAction: onFilterFailures, actionLabel: t("trajectory.filterFailures") }
            : {})}
        >
          {formatMetricNumber(summary.failures, locale)}
        </MetricChip>
        <MetricChip id="duration" label={t("trajectory.metric.duration")}>
          {duration}
        </MetricChip>
        <MetricChip id="tokens" label={t("trajectory.metric.tokens")}>
          <span className="inline-flex flex-wrap gap-x-2">
            <span>
              {t("trajectory.token.input")} {formatMetricNumber(summary.tokens.inputTokens, locale)}
            </span>
            <span>
              {t("trajectory.token.output")}{" "}
              {formatMetricNumber(summary.tokens.outputTokens, locale)}
            </span>
            {summary.tokens.cacheReadInputTokens === undefined ? null : (
              <span className="text-text-secondary">
                {t("trajectory.token.cacheRead")}{" "}
                {formatMetricNumber(summary.tokens.cacheReadInputTokens, locale)}
              </span>
            )}
            {summary.tokens.cacheCreationInputTokens === undefined ? null : (
              <span className="text-text-secondary">
                {t("trajectory.token.cacheWrite")}{" "}
                {formatMetricNumber(summary.tokens.cacheCreationInputTokens, locale)}
              </span>
            )}
            {summary.tokens.reasoningOutputTokens === undefined ? null : (
              <span className="text-text-secondary">
                {t("trajectory.token.reasoning")}{" "}
                {formatMetricNumber(summary.tokens.reasoningOutputTokens, locale)}
              </span>
            )}
          </span>
        </MetricChip>
        <span
          data-trajectory-warning-count
          className="inline-flex items-baseline gap-1.5 font-mono text-[10.5px] text-text-secondary"
        >
          {t("trajectory.warnings")} {formatMetricNumber(summary.warningCount, locale)}
        </span>
      </div>
      {summary.toolSummaries.length > 0 ? (
        <AgentTrajectoryToolSummaryTable
          summaries={summary.toolSummaries}
          selectedToolName={toolName}
          onToolNameChange={onToolNameChange}
        />
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center gap-2 border-t border-border px-3 py-1.5">
        <input
          type="search"
          value={query}
          aria-label={t("trajectory.search")}
          placeholder={t("trajectory.searchPlaceholder")}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
          className="h-7 min-w-[160px] flex-1 rounded-md border border-border bg-surface-50 px-2 text-[12px] text-text-primary outline-none placeholder:text-text-tertiary focus:border-accent focus:ring-1 focus:ring-accent"
        />
        <select
          value={kind}
          aria-label={t("trajectory.kind")}
          onChange={(event) => {
            const nextKind = event.currentTarget.value;
            if (isAgentTrajectoryFilterKind(nextKind)) {
              onKindChange(nextKind);
            }
          }}
          className={selectClass}
        >
          {agentTrajectoryFilterKinds.map((candidate) => (
            <option key={candidate} value={candidate}>
              {t(filterKindMessageKey[candidate])}
            </option>
          ))}
        </select>
        <select
          value={status}
          aria-label={t("trajectory.statusFilter")}
          onChange={(event) => {
            const nextStatus = event.currentTarget.value;
            if (isAgentTrajectoryFilterStatus(nextStatus)) {
              onStatusChange(nextStatus);
            }
          }}
          className={selectClass}
        >
          {agentTrajectoryFilterStatuses.map((candidate) => (
            <option key={candidate} value={candidate}>
              {t(filterStatusMessageKey[candidate])}
            </option>
          ))}
        </select>
        {toolNames.length > 0 ? (
          <select
            value={toolName ?? ""}
            aria-label={t("trajectory.toolFilter")}
            onChange={(event) => onToolNameChange(event.currentTarget.value || null)}
            className={`${selectClass} max-w-40`}
          >
            <option value="">{t("trajectory.kind.all")}</option>
            {toolNames.map((candidate) => (
              <option key={candidate} value={candidate}>
                {truncateTrajectoryDisplayText(candidate)}
              </option>
            ))}
          </select>
        ) : null}
        <Button type="button" variant="outline" size="sm" disabled={!hasFilters} onClick={onClear}>
          {t("trajectory.clearFilters")}
        </Button>
        <p aria-live="polite" className="m-0 font-mono text-[10.5px] text-text-tertiary">
          {t("trajectory.visibleCount", { visible: visibleCount, total: totalCount })}
        </p>
      </div>
    </section>
  );
};

// Raw JSON shown inline in the detail pane stays bounded; the full Record is
// one click away.
const RAW_JSON_CHARACTER_LIMIT = 20_000;

const rawJsonPreviewCache = new WeakMap<FullJsonNode, TrajectoryRawJson>();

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

export interface AgentTrajectoryViewProps {
  model: AgentSessionModel;
  // Streamed sources hold Preview Records; these swap in and request the
  // cached Full Record so the detail pane can show real JSON.
  resolveRecordById: (recordId: string) => JsonlRecord | null;
  requestFullRecordById: (recordId: string) => void;
  isDesktop: boolean;
  isCompact?: boolean;
  filters: TrajectoryFilters;
  detailSelection: AgentDetailSelection | null;
  onDetailSelectionChange: (selection: AgentDetailSelection) => void;
  onOpenRecord: (selection: AgentDetailSelection, endpointRecordId: string) => void;
}

export const AgentTrajectoryView = ({
  model,
  resolveRecordById,
  requestFullRecordById,
  isDesktop,
  isCompact = false,
  filters,
  detailSelection,
  onDetailSelectionChange,
  onOpenRecord,
}: AgentTrajectoryViewProps) => {
  const { t } = useTranslation();
  const { query, kind, status, toolName, timeRange } = filters;
  const deferredQuery = useDeferredValue(query);
  const presentation = useMemo(() => createAgentTrajectoryPresentation(model), [model]);
  const itemsById = useMemo(
    () => new Map(presentation.items.map((item) => [item.item.id, item])),
    [presentation],
  );
  const filteredPresentation = useMemo(
    () =>
      filterAgentTrajectoryPresentation(presentation, {
        query: deferredQuery,
        kind,
        status,
        toolName,
        timeRange,
      }),
    [deferredQuery, kind, presentation, status, toolName, timeRange],
  );
  const selectedItemId = detailSelection?.kind === "trajectory" ? detailSelection.id : undefined;
  const selectedItem = selectedItemId ? (itemsById.get(selectedItemId) ?? null) : null;

  const selectedRawJson = useMemo(() => {
    const rawById = new Map<string, TrajectoryRawJson>();
    if (!selectedItem) {
      return rawById;
    }
    for (const { recordId } of trajectoryRawRecordsFor(selectedItem.item)) {
      if (rawById.has(recordId)) {
        continue;
      }
      const resolved = resolveRecordById(recordId);
      if (!resolved || !isParsed(resolved)) {
        continue;
      }
      rawById.set(
        recordId,
        isFullRecord(resolved) ? getCachedRawJson(resolved.node) : { kind: "preview" },
      );
    }
    return rawById;
  }, [resolveRecordById, selectedItem]);

  const resolveRawJson = useCallback(
    (recordId: string): TrajectoryRawJson | null => selectedRawJson.get(recordId) ?? null,
    [selectedRawJson],
  );

  // Ask a streamed source for the Full Records of the selected item's raw
  // blocks; the cache update re-renders the detail pane with the JSON.
  useEffect(() => {
    if (!selectedItem) {
      return;
    }
    for (const { recordId } of trajectoryRawRecordsFor(selectedItem.item)) {
      const record = resolveRecordById(recordId);
      if (record && isParsed(record) && !isFullRecord(record)) {
        requestFullRecordById(recordId);
      }
    }
  }, [requestFullRecordById, resolveRecordById, selectedItem]);

  const selectItem = useCallback(
    (itemId: string) => {
      const selection = model.selectTrajectory(itemId);
      if (!selection || selection.kind !== "trajectory") {
        return;
      }
      onDetailSelectionChange(selection);
    },
    [model, onDetailSelectionChange],
  );

  const selectedTrajectorySelection = useCallback(() => {
    if (!selectedItem) {
      return null;
    }

    const selection = model.selectTrajectory(selectedItem.item.id);
    return selection?.kind === "trajectory" ? selection : null;
  }, [model, selectedItem]);

  const openSelectedItemSelection = useCallback(
    (endpoint: AgentCanonicalSelection) => {
      const selection = selectedTrajectorySelection();
      if (!selection) {
        return;
      }

      onOpenRecord(selection, endpoint.recordId);
    },
    [onOpenRecord, selectedTrajectorySelection],
  );

  const openUnattachedWarning = useCallback(
    (warning: AgentCanonicalSelection) => {
      onOpenRecord(selectedTrajectorySelection() ?? warning, warning.recordId);
    },
    [onOpenRecord, selectedTrajectorySelection],
  );

  return (
    <div data-trajectory-ready className="uq-agent-shell flex min-h-0 flex-1 flex-col">
      <WorkspaceColumns
        isDesktop={isDesktop}
        isCompact={isCompact}
        bottomBarInset={isCompact}
        rightWidth={380}
        rightLabel={t("trajectory.detail")}
        center={
          <div
            data-bottom-inset={isCompact ? "" : undefined}
            className={`flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-3 py-3 ${
              isDesktop ? "overflow-hidden" : "overflow-x-hidden overflow-y-auto"
            }`}
          >
            <TrajectoryHeaderBar
              summary={presentation.summary}
              query={query}
              kind={kind}
              status={status}
              toolName={toolName}
              hasTimeRange={timeRange !== null}
              visibleCount={filteredPresentation.visibleItems.length}
              totalCount={presentation.items.length}
              onQueryChange={filters.setQuery}
              onKindChange={filters.setKind}
              onStatusChange={filters.setStatus}
              onToolNameChange={filters.setToolName}
              onFilterFailures={() => filters.setStatus("failed")}
              onClear={filters.clear}
            />
            <AgentTrajectoryOverview
              presentation={presentation}
              timeRange={timeRange}
              onTimeRangeChange={filters.setTimeRange}
              selectedItemId={selectedItemId}
              onSelectItem={selectItem}
              className={isDesktop ? "" : "shrink-0"}
            />
            <section
              className={`flex flex-col overflow-hidden rounded-lg border border-border bg-surface-100 ${
                isDesktop ? "min-h-0 flex-1" : "h-72 shrink-0"
              }`}
            >
              <h2 className="uq-label m-0 shrink-0 border-b border-border px-3 py-2">
                {t("trajectory.ledger")}
              </h2>
              <AgentTrajectoryLedger
                rows={filteredPresentation.ledgerRows}
                selectedItemId={selectedItemId}
                onSelectItem={selectItem}
              />
            </section>
          </div>
        }
        right={
          <AgentTrajectoryDetail
            item={selectedItem}
            unattachedWarningGroups={presentation.unattachedWarningGroups}
            resolveRawJson={resolveRawJson}
            onOpenSelection={openSelectedItemSelection}
            onOpenUnattachedWarning={openUnattachedWarning}
          />
        }
      />
    </div>
  );
};
