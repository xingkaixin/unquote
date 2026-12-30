import type { JSX } from "@solidjs/web";
import type { ParseResult } from "@unquote/core";
import { Show, createEffect, createMemo } from "solid-js";
import { useDesktopWorkspace } from "../hooks/use-desktop-workspace";
import { useGlobalShortcuts } from "../hooks/use-global-shortcuts";
import { useOutputView } from "../hooks/use-output-view";
import { useParser } from "../hooks/use-parser";
import { useQueryInteraction } from "../hooks/use-query-interaction";
import { useRecordWorkspace } from "../hooks/use-record-workspace";
import { useTrajectoryFilters } from "../hooks/use-trajectory-filters";
import { useTranslation } from "../i18n/context";
import type { Locale } from "../i18n/i18n";
import type { AgentDetailSelection } from "../lib/agent-session/session-types";
import { formatFileSize } from "../lib/format";
import type { PublishedSourceRevision, SourceViewProjection } from "../lib/published-source";
import type { SourceMode } from "../lib/source-candidate";
import type { SourceRevision } from "../lib/source-revision";
import type { Theme } from "../lib/theme-preference";
import { toolbarSummary as buildToolbarSummary } from "../lib/toolbar-summary";
import { ActivityRail } from "./activity-rail";
import { AppHeader } from "./app-header";
import { deferredComponent } from "./deferred-component";
import { DeferredLoadBoundary } from "./deferred-load-boundary";
import { MobileBottomTabs } from "./mobile-bottom-tabs";
import { RecordWorkspace } from "./record-workspace";
import { Toaster } from "./sonner";
import { getTransferFile, isPotentialFileDrag } from "./source-import-panel";
import { StatusBar } from "./status-bar";

const AgentOutput = deferredComponent(() =>
  import("./agent-output").then(({ AgentOutput }) => AgentOutput),
);

const CommandPalette = deferredComponent(() =>
  import("./command-palette").then(({ CommandPalette }) => CommandPalette),
);

const ImportDialog = deferredComponent(() =>
  import("./import-dialog").then(({ ImportDialog }) => ImportDialog),
);

const RecordReportDialog = deferredComponent(() =>
  import("./record-report-dialog").then(({ RecordReportDialog }) => RecordReportDialog),
);

const RecordTableDialog = deferredComponent(() =>
  import("./record-table-dialog").then(({ RecordTableDialog }) => RecordTableDialog),
);

const JsonDiffDialog = deferredComponent(() =>
  import("./json-diff-dialog").then(({ JsonDiffDialog }) => JsonDiffDialog),
);

const formatParseMode = (format: ParseResult["format"]) => format.toUpperCase();

export type ActiveOverlay = "import" | "command" | "diff" | "table" | "report" | null;

export interface PendingSampleExpansion {
  revision: SourceRevision;
  expandedPathsByRecord: readonly { recordId: string; paths: readonly string[] }[];
}

export interface PendingToolbarSearch {
  revision: SourceRevision;
  query: string;
  submitted: boolean;
}

export interface PendingSearchFocus {
  selectionStart: number | null;
  selectionEnd: number | null;
  selectionDirection: "forward" | "backward" | "none" | null;
}

export interface PendingSearchFocusBox {
  current: PendingSearchFocus | null;
}

export interface WorkspaceShellDataset {
  parseState: "complete" | "pending";
  agentSession: "true" | "false";
  outputView: string;
  searchQuery: string;
  searchState: string;
  expandedNested: number;
}

export interface LoadedWorkspaceShellProps {
  onShellDatasetChange: (dataset: WorkspaceShellDataset) => void;
  source: PublishedSourceRevision;
  sourceView: SourceViewProjection;
  isCompact: boolean;
  readingFile: File | null;
  readingProgress: number | null;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  activeOverlay: ActiveOverlay;
  onActiveOverlayChange: (overlay: ActiveOverlay) => void;
  onParseComplete?:
    | ((format: ParseResult["format"], mode: SourceMode, agent: boolean) => void)
    | undefined;
  onSwitchView?: ((view: "agent" | "trajectory" | "json") => void) | undefined;
  pendingSampleExpansion: PendingSampleExpansion | null;
  onConsumeSampleExpansion: (revision: SourceRevision) => void;
  pendingToolbarSearch: PendingToolbarSearch | null;
  onConsumeToolbarSearch: () => void;
  handoffSearchFocusRef: PendingSearchFocusBox;
  onSourceChange: (value: string, sourceMode?: SourceMode) => SourceRevision;
  onFileDrop: (file: File, sourceMode?: SourceMode) => Promise<void>;
  renderEmptyState: () => JSX.Element;
  importPanel: (textareaClassName: string) => JSX.Element;
  changelogUrls?: Readonly<Record<Locale, string>> | undefined;
  chromeWebStoreUrl?: string | undefined;
  edgeAddonsUrl?: string | undefined;
}

export const LoadedWorkspaceShell = (props: LoadedWorkspaceShellProps) => {
  const i18n = useTranslation();
  const isDesktop = useDesktopWorkspace();
  const parser = useParser({
    get source() {
      return props.source;
    },
    onAgentSessionDetected: AgentOutput.preload,
  });
  const hasData = () => props.sourceView.hasData;

  const translateError = (reason: "invalid" | "not-found") =>
    i18n.t(reason === "invalid" ? "path.invalid" : "path.notFound");

  const query = useQueryInteraction({
    get source() {
      return props.source;
    },
    get resultRevision() {
      return parser.sourceRevision;
    },
    get result() {
      return parser.result;
    },
    get recordAppend() {
      return parser.recordAppend;
    },
    translateError,
  });

  const recordWorkspace = useRecordWorkspace({
    get source() {
      return props.source;
    },
    get result() {
      return parser.result;
    },
    get agentSession() {
      return parser.agentSession;
    },
    query,
  });

  const outputViewState = useOutputView(
    () => parser.sourceRevision,
    () => parser.agentSession,
  );
  const trajectoryFilters = useTrajectoryFilters(() => parser.sourceRevision);

  createEffect(
    () => ({
      pending: props.pendingSampleExpansion,
      onConsume: props.onConsumeSampleExpansion,
    }),
    ({ pending, onConsume }) => {
      if (!pending) {
        return;
      }

      recordWorkspace.setSampleExpansions(pending.revision, pending.expandedPathsByRecord);
      onConsume(pending.revision);
    },
  );

  createEffect(
    () => ({
      pending: props.pendingToolbarSearch,
      sourceRevision: props.source.sourceRevision,
      intent: query.intent,
      setOutputView: outputViewState.setOutputView,
      onConsume: props.onConsumeToolbarSearch,
    }),
    ({ pending, sourceRevision, intent, setOutputView, onConsume }) => {
      if (!pending) {
        return;
      }

      if (pending.revision === sourceRevision) {
        if (pending.submitted) {
          intent.submitToolbarQuery(pending.query);
        } else {
          intent.changeToolbarQuery(pending.query);
        }
        if (pending.query.trim()) {
          setOutputView("json");
        }
      }
      onConsume();
    },
  );

  createEffect(
    () => ({
      pendingToolbarSearch: props.pendingToolbarSearch,
      toolbarQuery: query.snapshot.toolbarQuery,
      handoffSearchFocusRef: props.handoffSearchFocusRef,
    }),
    ({ pendingToolbarSearch, handoffSearchFocusRef }) => {
      const pendingFocus = handoffSearchFocusRef.current;
      if (!pendingFocus) {
        return;
      }

      const input = document.querySelector<HTMLInputElement>(
        '[data-benchmark-action="search-input"]',
      );
      if (!input || input.disabled) {
        handoffSearchFocusRef.current = null;
        return;
      }

      input.focus({ preventScroll: true });
      if (pendingToolbarSearch) {
        return;
      }

      handoffSearchFocusRef.current = null;
      if (pendingFocus.selectionStart !== null && pendingFocus.selectionEnd !== null) {
        const maxOffset = input.value.length;
        input.setSelectionRange(
          Math.min(pendingFocus.selectionStart, maxOffset),
          Math.min(pendingFocus.selectionEnd, maxOffset),
          pendingFocus.selectionDirection ?? undefined,
        );
      }
    },
  );

  const handleOpenCommandPalette = () => {
    query.intent.prepareCommandInput();
    props.onActiveOverlayChange("command");
  };

  const handleToolbarQueryChange = (value: string) => {
    query.intent.changeToolbarQuery(value);
    if (value.trim()) {
      outputViewState.setOutputView("json");
    }
  };
  const handleToolbarQuerySubmit = (value: string) => {
    query.intent.submitToolbarQuery(value);
    if (value.trim()) {
      outputViewState.setOutputView("json");
    }
  };
  const handlePreviousResult = () => {
    query.intent.previousResult();
    outputViewState.setOutputView("json");
  };
  const handleNextResult = () => {
    query.intent.nextResult();
    outputViewState.setOutputView("json");
  };
  const handleCommandSearch = (value: string) => {
    query.intent.searchFromCommand(value);
    if (value.trim()) {
      outputViewState.setOutputView("json");
    }
  };
  const handleCommandFilterChange = (filter: typeof query.snapshot.recordFilter) => {
    query.intent.setFilter(filter);
    outputViewState.setOutputView("json");
  };
  const handleSelectFailed = () => {
    query.intent.setFilter("errors");
    outputViewState.setOutputView("json");
  };

  const handleOpenRecord = (recordId: string) => {
    if (recordWorkspace.agent.openRecord(recordId)) {
      outputViewState.setOutputView("json");
    }
  };
  const handleOpenTrajectoryRecord = (
    selection: AgentDetailSelection,
    endpointRecordId: string,
  ) => {
    if (!recordWorkspace.agent.openEndpoint(selection, endpointRecordId, { reveal: true })) {
      return;
    }

    outputViewState.setOutputView("json");
  };

  createEffect(hasData, (active) => {
    if (!active) {
      return;
    }

    const handleWindowDragOver = (event: DragEvent) => {
      if (
        event.defaultPrevented ||
        !event.dataTransfer ||
        !isPotentialFileDrag(event.dataTransfer)
      ) {
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };

    const handleWindowDrop = (event: DragEvent) => {
      if (
        event.defaultPrevented ||
        !event.dataTransfer ||
        !isPotentialFileDrag(event.dataTransfer)
      ) {
        return;
      }
      event.preventDefault();
      const file = getTransferFile(event.dataTransfer);
      if (file) {
        void props.onFileDrop(file, "auto");
        props.onActiveOverlayChange(null);
      }
    };

    window.addEventListener("dragover", handleWindowDragOver);
    window.addEventListener("drop", handleWindowDrop);
    return () => {
      window.removeEventListener("dragover", handleWindowDragOver);
      window.removeEventListener("drop", handleWindowDrop);
    };
  });

  useGlobalShortcuts(() => [
    {
      matches: (event) => (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k",
      allowInTextEditing: true,
      handler: () => {
        if (!hasData() || props.activeOverlay === "import") {
          return false;
        }

        handleOpenCommandPalette();
      },
    },
    {
      matches: (event) => event.key === "Escape",
      allowInTextEditing: true,
      // Escape never preventDefault()s: it has no browser default to suppress here.
      handler: () => {
        if (props.activeOverlay === "import" && !hasData()) {
          return false;
        }

        props.onActiveOverlayChange(null);
        return false;
      },
    },
    {
      matches: (event) => (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "c",
      handler: () => {
        if (
          outputViewState.outputView !== "json" ||
          !recordWorkspace.model.active.selectedPath ||
          props.activeOverlay !== null
        ) {
          return false;
        }
        // A non-empty window selection means the user is copying selected text,
        // not a subtree — let the browser's default copy proceed.
        const selectedText = window.getSelection?.()?.toString() ?? "";
        if (selectedText) {
          return false;
        }

        void recordWorkspace.model.intent.copySelectedValue();
      },
    },
  ]);

  const sourceFileStatus = () => {
    const readingFile = props.readingFile;
    if (readingFile) {
      return i18n.t("input.readingFile", {
        name: readingFile.name,
        size: formatFileSize(readingFile.size),
      });
    }
    const viewFile = props.sourceView.file;
    if (viewFile) {
      return i18n.t(parser.progress.done ? "input.loadedFile" : "input.parsingFile", {
        name: viewFile.name,
        size: formatFileSize(viewFile.size),
        processed: parser.result.stats.total,
      });
    }
    return undefined;
  };

  const sourceFileBusy = () =>
    Boolean(props.readingFile || (props.sourceView.file && !parser.progress.done));

  const toolbarSummary = createMemo(() =>
    buildToolbarSummary(
      {
        progress: parser.progress,
        stats: parser.result.stats,
        visibleStats: query.snapshot.visibleStats,
        recordFilter: query.snapshot.recordFilter,
        searchQuery: query.snapshot.searchQuery,
        searchStatus: query.snapshot.searchStatus,
        searchErrorKind: query.snapshot.searchErrorKind,
        pathError: query.snapshot.pathError,
        matchCount: query.snapshot.matchCount,
      },
      i18n.t,
    ),
  );

  const toolbarInPathMode = () => query.snapshot.mode === "path";
  const searchFieldError = () =>
    query.snapshot.searchRegexInvalid
      ? i18n.t("search.invalidRegex")
      : toolbarInPathMode() && query.snapshot.pathErrorReason === "invalid"
        ? query.snapshot.pathError
        : query.snapshot.searchStatus === "error"
          ? i18n.t("search.failed")
          : null;

  const recordsReady = () =>
    parser.progress.done && parser.sourceRevision === props.source.sourceRevision;

  const renderOutput = () => (
    <DeferredLoadBoundary resetKey={`${parser.sourceRevision}:${outputViewState.outputView}`}>
      <Show
        when={
          parser.agentSession && outputViewState.outputView !== "json" ? parser.agentSession : null
        }
        fallback={
          <RecordWorkspace
            isDesktop={isDesktop()}
            isCompact={props.isCompact}
            bottomBarInset={props.isCompact && Boolean(parser.agentSession)}
            model={recordWorkspace.model}
          />
        }
      >
        {(session) => (
          // Turn selections belong to one Source Revision.
          <Show when={`${parser.sourceRevision}`} keyed>
            {(_revisionKey) => (
              <AgentOutput
                session={session()}
                outputView={outputViewState.outputView === "trajectory" ? "trajectory" : "agent"}
                isDesktop={isDesktop()}
                isCompact={props.isCompact}
                filters={trajectoryFilters}
                detailSelection={recordWorkspace.agent.detailSelection}
                reportSource={
                  recordsReady()
                    ? { source: props.source, records: parser.result.records }
                    : undefined
                }
                resolveRecordById={recordWorkspace.agent.resolveRecordById}
                requestFullRecordById={recordWorkspace.agent.requestFullRecordById}
                onDetailSelectionChange={recordWorkspace.agent.selectDetail}
                onOpenRecord={handleOpenRecord}
                onOpenTrajectoryRecord={handleOpenTrajectoryRecord}
              />
            )}
          </Show>
        )}
      </Show>
    </DeferredLoadBoundary>
  );

  let reportedParseRevision: SourceRevision | null = null;
  const handleManualOutputViewChange = (next: "agent" | "trajectory" | "json") => {
    if (next !== outputViewState.outputView) {
      props.onSwitchView?.(next);
    }
    outputViewState.setOutputView(next);
  };

  createEffect(
    () => ({
      hasData: hasData(),
      recordsReady: recordsReady(),
      resultRevision: parser.sourceRevision,
      format: parser.result.format,
      mode: props.source.mode,
      hasAgent: Boolean(parser.agentSession),
      onParseComplete: props.onParseComplete,
    }),
    ({
      hasData: active,
      recordsReady: ready,
      resultRevision,
      format,
      mode,
      hasAgent,
      onParseComplete,
    }) => {
      if (!active || !ready || reportedParseRevision === resultRevision) {
        return;
      }
      reportedParseRevision = resultRevision;
      onParseComplete?.(format, mode, hasAgent);
    },
  );

  createEffect(
    () => ({
      dataset: {
        parseState: parser.progress.done ? ("complete" as const) : ("pending" as const),
        agentSession: parser.agentSession ? ("true" as const) : ("false" as const),
        outputView: parser.agentSession ? outputViewState.outputView : "json",
        searchQuery: query.snapshot.searchQuery,
        searchState: query.snapshot.searchStatus,
        expandedNested: recordWorkspace.model.active.expandedNestedCount,
      },
      onShellDatasetChange: props.onShellDatasetChange,
    }),
    ({ dataset, onShellDatasetChange }) => {
      onShellDatasetChange(dataset);
    },
  );

  const searchFieldProps = {
    get query() {
      return query.snapshot.toolbarQuery;
    },
    get matchCount() {
      return toolbarInPathMode() ? query.snapshot.pathMatchCount : query.snapshot.matchCount;
    },
    get currentMatchIndex() {
      return toolbarInPathMode()
        ? query.snapshot.currentPathMatchIndex
        : query.snapshot.currentMatchIndex;
    },
    get disabled() {
      return !hasData();
    },
    get searchStatus() {
      return query.snapshot.searchStatus;
    },
    get errorLabel() {
      return searchFieldError();
    },
    get regex() {
      return query.snapshot.searchRegex;
    },
    get jq() {
      return query.snapshot.searchJq;
    },
    get caseSensitive() {
      return query.snapshot.searchCaseSensitive;
    },
    onQueryChange: handleToolbarQueryChange,
    onSubmitQuery: handleToolbarQuerySubmit,
    onClearQuery: () => query.intent.clearToolbarQuery(),
    onPrevMatch: handlePreviousResult,
    onNextMatch: handleNextResult,
  };

  return (
    <>
      <a
        href="#main-content"
        class="sr-only fixed left-4 top-2 z-50 bg-surface-100 px-3 py-2 text-[12px] text-text-primary focus:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {i18n.t("app.skipToContent")}
      </a>
      <AppHeader
        enabled={hasData()}
        isCompact={props.isCompact}
        sourceName={props.sourceView.file?.name ?? null}
        sourceStatus={sourceFileStatus()}
        sourceBusy={sourceFileBusy()}
        sourceProgress={props.readingProgress}
        changelogUrl={props.changelogUrls?.[i18n.locale]}
        onClear={() => props.onSourceChange("")}
        onOpenImport={() => props.onActiveOverlayChange("import")}
        onOpenTable={recordsReady() ? () => props.onActiveOverlayChange("table") : undefined}
        onOpenDiff={() => props.onActiveOverlayChange("diff")}
        outputView={parser.agentSession ? outputViewState.outputView : null}
        jsonTabLabel={formatParseMode(parser.result.format)}
        onOutputViewChange={handleManualOutputViewChange}
        search={searchFieldProps}
        onOpenCommandPalette={handleOpenCommandPalette}
        theme={props.theme}
        onThemeChange={(next) => props.onThemeChange(next)}
        copyBlocked={recordWorkspace.toolbar.copyBlocked}
        onCopyJsonl={recordWorkspace.toolbar.copyJsonl}
        onCopyFormattedJson={recordWorkspace.toolbar.copyFormattedJson}
        onExportJsonl={recordWorkspace.toolbar.exportJsonl}
        onExportFormattedJson={recordWorkspace.toolbar.exportFormattedJson}
        onOpenReport={recordsReady() ? () => props.onActiveOverlayChange("report") : undefined}
      />

      <Show when={props.isCompact && hasData() && parser.agentSession}>
        <MobileBottomTabs
          value={outputViewState.outputView}
          jsonLabel={formatParseMode(parser.result.format)}
          onChange={handleManualOutputViewChange}
        />
      </Show>
      <div class="flex min-h-0 flex-1 overflow-hidden">
        <Show when={hasData()}>
          <ActivityRail
            enabled={hasData()}
            outputView={parser.agentSession ? outputViewState.outputView : null}
            activeOverlay={props.activeOverlay}
            onOutputViewChange={handleManualOutputViewChange}
            onOpenTable={recordsReady() ? () => props.onActiveOverlayChange("table") : undefined}
            onOpenDiff={() => props.onActiveOverlayChange("diff")}
            onOpenReport={recordsReady() ? () => props.onActiveOverlayChange("report") : undefined}
          />
        </Show>
        <main
          id="main-content"
          tabindex={-1}
          class="flex min-h-0 min-w-0 flex-1 flex-col focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
        >
          <Show when={hasData()}>
            <h1 class="sr-only">Unquote — {i18n.t("empty.headline")}</h1>
          </Show>
          <Show when={hasData()} fallback={props.renderEmptyState()}>
            <Show when={props.isCompact && parser.agentSession} fallback={renderOutput()}>
              <div
                id="uq-mobile-tabpanel"
                role="tabpanel"
                aria-labelledby={`uq-mobile-tab-${outputViewState.outputView}`}
                class="flex min-h-0 flex-1 flex-col"
              >
                {renderOutput()}
              </div>
            </Show>
          </Show>
        </main>
      </div>
      <StatusBar
        summary={hasData() ? toolbarSummary() : i18n.t("status.empty")}
        failedCount={parser.result.stats.failed}
        onSelectFailed={handleSelectFailed}
        maxDepth={
          query.snapshot.fileOverview.structurePrecision === "exact"
            ? query.snapshot.fileOverview.maxDepth
            : null
        }
        expandedNestedCount={recordWorkspace.model.active.expandedNestedCount}
        sourceStatus={props.isCompact ? undefined : sourceFileStatus()}
        sourceBusy={props.isCompact ? false : sourceFileBusy()}
        sourceProgress={props.isCompact ? null : props.readingProgress}
        hasData={hasData()}
        hideOnCompact={!hasData() || Boolean(parser.agentSession)}
        onClear={() => props.onSourceChange("")}
        changelogUrls={props.changelogUrls}
        chromeWebStoreUrl={props.chromeWebStoreUrl}
        edgeAddonsUrl={props.edgeAddonsUrl}
      />
      <Show when={props.activeOverlay}>
        {(overlay) => (
          <DeferredLoadBoundary resetKey={overlay()}>
            <Show when={overlay() === "import"}>
              <ImportDialog
                open
                dismissible={hasData()}
                onClose={() => {
                  if (hasData()) {
                    props.onActiveOverlayChange(null);
                  }
                }}
              >
                {props.importPanel("h-[220px]")}
              </ImportDialog>
            </Show>
            <Show when={overlay() === "report"}>
              <Show when={`${props.source.sourceRevision}`} keyed>
                {(_revisionKey) => (
                  <RecordReportDialog
                    source={props.source}
                    records={
                      parser.sourceRevision === props.source.sourceRevision
                        ? parser.result.records
                        : []
                    }
                    activeLine={recordWorkspace.model.active.record?.lineNumber ?? 1}
                    onClose={() => props.onActiveOverlayChange(null)}
                  />
                )}
              </Show>
            </Show>
            <Show when={overlay() === "table"}>
              <Show when={`${props.source.sourceRevision}`} keyed>
                {(_revisionKey) => (
                  <RecordTableDialog
                    source={props.source}
                    records={
                      parser.sourceRevision === props.source.sourceRevision
                        ? parser.result.records
                        : []
                    }
                    selectedPath={recordWorkspace.model.active.selectedPath ?? undefined}
                    onOpenRecord={handleOpenRecord}
                    onClose={() => props.onActiveOverlayChange(null)}
                  />
                )}
              </Show>
            </Show>
            <Show when={overlay() === "diff"}>
              <Show when={`${props.source.sourceRevision}`} keyed>
                {(_revisionKey) => (
                  <JsonDiffDialog
                    source={props.source}
                    records={
                      parser.sourceRevision === props.source.sourceRevision
                        ? parser.result.records
                        : []
                    }
                    activeRecord={recordWorkspace.model.active.record}
                    onClose={() => props.onActiveOverlayChange(null)}
                  />
                )}
              </Show>
            </Show>
            <Show when={overlay() === "command"}>
              <CommandPalette
                open
                inputValue={query.snapshot.commandInput}
                regex={query.snapshot.searchRegex}
                caseSensitive={query.snapshot.searchCaseSensitive}
                jq={query.snapshot.searchJq}
                matchCount={query.snapshot.matchCount}
                pathMatchCount={query.snapshot.pathMatchCount}
                visibleCount={query.snapshot.visibleStats.total}
                totalCount={parser.result.stats.total}
                filterMode={query.snapshot.recordFilter}
                nestedFilterScope={recordWorkspace.model.filter.nestedScope}
                onClose={() => props.onActiveOverlayChange(null)}
                onInputChange={(value) => query.intent.changeCommandInput(value)}
                onSearch={handleCommandSearch}
                onJumpPath={handleToolbarQuerySubmit}
                onRegexChange={(value) => query.intent.setOption("regex", value)}
                onCaseSensitiveChange={(value) => query.intent.setOption("caseSensitive", value)}
                onJqChange={(value) => query.intent.setOption("jq", value)}
                onFilterChange={handleCommandFilterChange}
              />
            </Show>
          </DeferredLoadBoundary>
        )}
      </Show>
      <Toaster theme={props.theme} />
    </>
  );
};
