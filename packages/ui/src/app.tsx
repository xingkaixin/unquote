import { Portal, type JSX } from "@solidjs/web";
import { Show, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import { AppHeader } from "./components/app-header";
import { DeferredComponentLoadError, deferredComponent } from "./components/deferred-component";
import { DeferredLoadBoundary } from "./components/deferred-load-boundary";
import type {
  ActiveOverlay,
  LoadedWorkspaceShellProps,
  PendingSampleExpansion,
  PendingSearchFocusBox,
  PendingToolbarSearch,
  WorkspaceShellDataset,
} from "./components/loaded-workspace-shell";
import { SourceImportPanel } from "./components/source-import-panel";
import type { SourceSampleOption } from "./components/source-import-panel";
import { StatusBar } from "./components/status-bar";
import { TooltipProvider } from "./components/tooltip";
import { useCompactViewport } from "./hooks/use-compact-viewport";
import { useDeferredComponent, type DeferredRenderComponent } from "./hooks/use-deferred-component";
import { useSourceLoader } from "./hooks/use-source-loader";
import { useThemePreference } from "./hooks/use-theme-preference";
import { useTranslation } from "./i18n/context";
import type { Locale } from "./i18n/i18n";
import { formatFileSize } from "./lib/format";
import { projectSourceImport, projectSourceView } from "./lib/published-source";
import type { SourceCandidate, SourceMode } from "./lib/source-candidate";
import type { SourceRevision } from "./lib/source-revision";
import { sourceSamples } from "./lib/source-samples";

export type { SourceMode };

export type UnquoteAnalyticsEvent =
  | {
      name: "parse-source";
      data: {
        input: "text" | "file";
        mode: SourceMode;
        format: "json" | "jsonl" | "sse";
        agent: "true" | "false";
      };
    }
  | { name: "sample-select"; data: { sample: string } }
  | { name: "switch-view"; data: { view: "agent" | "trajectory" | "json" } }
  | { name: "open-tool"; data: { tool: "diff" | "table" | "report" } };

const ImportDialog = deferredComponent(() =>
  import("./components/import-dialog").then(({ ImportDialog }) => ImportDialog),
);

const JsonDiffDialog = deferredComponent(() =>
  import("./components/json-diff-dialog").then(({ JsonDiffDialog }) => JsonDiffDialog),
);

const DeferredToaster = deferredComponent(() =>
  import("./components/sonner").then(({ Toaster }) => Toaster),
);

let loadedWorkspaceShell: DeferredRenderComponent<LoadedWorkspaceShellProps> | null = null;

let pendingWorkspaceShell: Promise<DeferredRenderComponent<LoadedWorkspaceShellProps>> | null =
  null;

const preloadWorkspaceShell = () => {
  pendingWorkspaceShell ??= import("./components/loaded-workspace-shell").then(
    ({ LoadedWorkspaceShell }) => {
      loadedWorkspaceShell = LoadedWorkspaceShell;
      return LoadedWorkspaceShell;
    },
    // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Loader rejections are not restricted to Error instances.
    (error: unknown) => {
      pendingWorkspaceShell = null;
      throw error;
    },
  );
  return pendingWorkspaceShell;
};

interface WorkspaceShellSlotProps {
  workspaceProps: Omit<LoadedWorkspaceShellProps, "handoffSearchFocusRef">;
  renderFallback: () => JSX.Element;
}

const WorkspaceShellSlot = (props: WorkspaceShellSlotProps) => {
  const deferred = useDeferredComponent(preloadWorkspaceShell, () => loadedWorkspaceShell === null);
  const handoffSearchFocusRef: PendingSearchFocusBox = { current: null };
  let mountedWorkspace = false;

  const resolvedComponent = createMemo(() => {
    if (deferred.failed()) {
      throw new DeferredComponentLoadError();
    }
    const Component = loadedWorkspaceShell ?? deferred.component();
    if (Component && !mountedWorkspace && typeof document !== "undefined") {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && active.dataset.benchmarkAction === "search-input") {
        handoffSearchFocusRef.current = {
          selectionStart: active.selectionStart,
          selectionEnd: active.selectionEnd,
          selectionDirection: active.selectionDirection,
        };
      }
      mountedWorkspace = true;
    }
    return Component;
  });

  return (
    <Show when={resolvedComponent()} keyed fallback={props.renderFallback()}>
      {(Component) => (
        <Component {...props.workspaceProps} handoffSearchFocusRef={handoffSearchFocusRef} />
      )}
    </Show>
  );
};

const noop = () => undefined;

export interface PreRenderedShell {
  shell: HTMLElement;
  headerSlot: HTMLElement;
  footerSlot: HTMLElement;
}

export interface UnquoteAppProps {
  initialInput?: string | undefined;
  initialMode?: SourceMode | undefined;
  toastHostActive?: boolean | undefined;
  preRenderedShell?: PreRenderedShell | null | undefined;
  renderWelcome?:
    | ((
        controls: JSX.Element,
        onSelectSample: (sample: SourceSampleOption) => void,
        samples: readonly SourceSampleOption[],
      ) => JSX.Element)
    | undefined;
  changelogUrls?: Readonly<Record<Locale, string>> | undefined;
  chromeWebStoreUrl?: string | undefined;
  edgeAddonsUrl?: string | undefined;
  onAnalyticsEvent?: ((event: UnquoteAnalyticsEvent) => void) | undefined;
}

export const UnquoteApp = (props: UnquoteAppProps) => {
  const i18n = useTranslation();
  const isCompact = useCompactViewport();
  const [hasActivatedToast, setHasActivatedToast] = createSignal(
    untrack(() => props.toastHostActive ?? false),
  );
  const ensureToasterMounted = async () => {
    setHasActivatedToast(true);
    await DeferredToaster.preload();
    const { waitForToasterMount } = await import("./components/sonner");
    await waitForToasterMount();
  };

  const sourceLoader = useSourceLoader({
    get initialInput() {
      return props.initialInput ?? "";
    },
    get initialMode() {
      return props.initialMode ?? "auto";
    },
    onToastRequired: ensureToasterMounted,
  });

  const sourceImport = createMemo(() => projectSourceImport(sourceLoader.source));
  const sourceView = createMemo(() => projectSourceView(sourceLoader.source));
  const { theme, setTheme } = useThemePreference();
  const [activeOverlay, setActiveOverlay] = createSignal<ActiveOverlay>(null);
  let lastInputKind: "text" | "file" | null = null;

  const handleActiveOverlayChange = (next: ActiveOverlay) => {
    setActiveOverlay(next);
    if (next === "diff" || next === "table" || next === "report") {
      props.onAnalyticsEvent?.({ name: "open-tool", data: { tool: next } });
    }
  };

  const [pendingSampleExpansion, setPendingSampleExpansion] =
    createSignal<PendingSampleExpansion | null>(null);
  const [pendingToolbarSearch, setPendingToolbarSearch] = createSignal<PendingToolbarSearch | null>(
    null,
  );
  const hasData = () => sourceView().hasData;
  const [hasActivatedWorkspace, setHasActivatedWorkspace] = createSignal(untrack(hasData));
  const workspaceActive = () => hasActivatedWorkspace() || hasData();
  const toastActivated = () =>
    hasActivatedToast() ||
    Boolean(props.toastHostActive) ||
    sourceLoader.operation.kind === "reading";

  createEffect(hasData, (active) => {
    if (active) {
      setHasActivatedWorkspace(true);
    }
  });

  createEffect(
    () => Boolean(props.toastHostActive) || sourceLoader.operation.kind === "reading",
    (active) => {
      if (active) {
        setHasActivatedToast(true);
      }
    },
  );

  const [shellDataset, setShellDataset] = createSignal<WorkspaceShellDataset>({
    parseState: untrack(hasData) ? "pending" : "complete",
    agentSession: "false",
    outputView: "json",
    searchQuery: "",
    searchState: "idle",
    expandedNested: 0,
  });

  const handleShellDatasetChange = (next: WorkspaceShellDataset) => {
    setShellDataset((current) =>
      current.parseState === next.parseState &&
      current.agentSession === next.agentSession &&
      current.outputView === next.outputView &&
      current.searchQuery === next.searchQuery &&
      current.searchState === next.searchState &&
      current.expandedNested === next.expandedNested
        ? current
        : next,
    );
  };

  // Warm the workspace chunk after first paint so file drop and sample
  // activation skip module loading without bloating initial JS.
  createEffect(workspaceActive, (active) => {
    if (active || loadedWorkspaceShell) {
      return;
    }

    const warm = () => {
      void preloadWorkspaceShell().catch(() => undefined);
    };

    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(warm, { timeout: 1000 });
      return () => window.cancelIdleCallback(idleId);
    }

    const timer = window.setTimeout(warm, 200);
    return () => window.clearTimeout(timer);
  });

  const sampleOptions = createMemo<SourceSampleOption[]>(() => [
    {
      id: "escaped-api-response",
      label: i18n.t("samples.escapedApiResponse"),
      value: sourceSamples.escapedApiResponse.source,
      expandedPathsByRecord: sourceSamples.escapedApiResponse.expandedPathsByRecord,
    },
    {
      id: "sse-stream",
      label: i18n.t("samples.sseStream"),
      value: sourceSamples.sseStream.source,
      expandedPathsByRecord: sourceSamples.sseStream.expandedPathsByRecord,
    },
    {
      id: "agent-tool-call-jsonl",
      label: i18n.t("samples.agentToolCallJsonl"),
      value: sourceSamples.agentToolCallJsonl.source,
      expandedPathsByRecord: sourceSamples.agentToolCallJsonl.expandedPathsByRecord,
    },
    {
      id: "codex-rollout-jsonl",
      label: i18n.t("samples.codexRolloutJsonl"),
      value: sourceSamples.codexRolloutJsonl.source,
      expandedPathsByRecord: sourceSamples.codexRolloutJsonl.expandedPathsByRecord,
    },
    {
      id: "mixed-valid-invalid-jsonl",
      label: i18n.t("samples.mixedValidInvalidJsonl"),
      value: sourceSamples.mixedValidInvalidJsonl.source,
      expandedPathsByRecord: sourceSamples.mixedValidInvalidJsonl.expandedPathsByRecord,
    },
  ]);

  const commitSourceCandidate = (candidate: SourceCandidate) => {
    void preloadWorkspaceShell().catch(() => undefined);
    setPendingSampleExpansion(null);
    setPendingToolbarSearch(null);
    lastInputKind = candidate.kind;
    if (candidate.kind === "text") {
      sourceLoader.onSourceChange(candidate.text, candidate.mode);
    } else {
      void sourceLoader.onFileDrop(candidate.file, candidate.mode);
    }
    setActiveOverlay(null);
  };

  const handleSampleSelect = (sample: SourceSampleOption) => {
    void preloadWorkspaceShell().catch(() => undefined);
    setPendingToolbarSearch(null);
    lastInputKind = null;
    props.onAnalyticsEvent?.({ name: "sample-select", data: { sample: sample.id } });
    const nextRevision = sourceLoader.onSourceChange(sample.value, "auto");
    setPendingSampleExpansion({
      revision: nextRevision,
      expandedPathsByRecord: sample.expandedPathsByRecord,
    });
    setActiveOverlay(null);
  };

  const handleParseComplete = (
    format: "json" | "jsonl" | "sse",
    mode: SourceMode,
    agent: boolean,
  ) => {
    const input = lastInputKind;
    if (!input) {
      return;
    }
    lastInputKind = null;
    props.onAnalyticsEvent?.({
      name: "parse-source",
      data: {
        input,
        mode,
        format,
        agent: agent ? "true" : "false",
      },
    });
  };

  const handleSwitchView = (view: "agent" | "trajectory" | "json") => {
    props.onAnalyticsEvent?.({ name: "switch-view", data: { view } });
  };

  const handleConsumeSampleExpansion = (revision: SourceRevision) => {
    setPendingSampleExpansion((current) => (current?.revision === revision ? null : current));
  };

  const handleConsumeToolbarSearch = () => {
    setPendingToolbarSearch(null);
  };

  const importPanel = (textareaClassName: string) => (
    <SourceImportPanel
      initialDraft={sourceImport().draft}
      initialFile={sourceImport().file}
      initialMode={sourceImport().mode}
      onCommit={commitSourceCandidate}
      samples={sampleOptions()}
      onSampleSelect={handleSampleSelect}
      textareaClassName={textareaClassName}
    />
  );

  const renderEmptyState = () =>
    props.renderWelcome ? (
      props.renderWelcome(importPanel("h-[180px]"), handleSampleSelect, sampleOptions())
    ) : (
      <div class="uq-import-empty flex min-h-0 flex-1 justify-center overflow-y-auto px-6 py-10">
        <div class="my-auto flex w-full max-w-[720px] flex-col gap-5">
          <div class="flex flex-col gap-1.5">
            <h1 class="m-0 text-[22px] font-semibold tracking-[-0.02em] text-text-primary">
              {i18n.t("empty.headline")}
            </h1>
            <p class="m-0 text-[13.5px] leading-[22px] text-text-secondary">
              {i18n.t("empty.subtitle")}
            </p>
          </div>
          {importPanel("h-[180px]")}
        </div>
      </div>
    );

  const readingFile = () =>
    sourceLoader.operation.kind === "reading" ? sourceLoader.operation.file : null;
  const readingProgress = () =>
    sourceLoader.operation.kind === "reading" ? sourceLoader.operation.progress : null;
  const sourceFileStatus = () => {
    const file = readingFile();
    return file
      ? i18n.t("input.readingFile", {
          name: file.name,
          size: formatFileSize(file.size),
        })
      : undefined;
  };

  const fallbackSearchProps = {
    get query() {
      const pending = pendingToolbarSearch();
      return pending?.revision === sourceLoader.source.sourceRevision ? pending.query : "";
    },
    matchCount: 0,
    currentMatchIndex: 0,
    get disabled() {
      return !hasData();
    },
    searchStatus: "idle" as const,
    errorLabel: null,
    regex: false,
    jq: false,
    caseSensitive: false,
    onQueryChange: (query: string) =>
      setPendingToolbarSearch({
        revision: sourceLoader.source.sourceRevision,
        query,
        submitted: false,
      }),
    onSubmitQuery: (query: string) =>
      setPendingToolbarSearch({
        revision: sourceLoader.source.sourceRevision,
        query,
        submitted: true,
      }),
    onClearQuery: () => setPendingToolbarSearch(null),
    onPrevMatch: noop,
    onNextMatch: noop,
  };

  const renderShellTop = () => (
    <>
      <a
        href="#main-content"
        class="sr-only fixed left-4 top-2 z-50 bg-surface-100 px-3 py-2 text-[12px] text-text-primary focus:not-sr-only focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {i18n.t("app.skipToContent")}
      </a>
      <AppHeader
        enabled={hasData()}
        actionsDisabled={hasData()}
        isCompact={isCompact()}
        sourceName={sourceView().file?.name ?? null}
        sourceStatus={sourceFileStatus()}
        sourceBusy={Boolean(readingFile())}
        sourceProgress={readingProgress()}
        changelogUrl={props.changelogUrls?.[i18n.locale]}
        onOpenImport={() => handleActiveOverlayChange("import")}
        onOpenDiff={() => handleActiveOverlayChange("diff")}
        outputView={null}
        jsonTabLabel="JSON"
        onOutputViewChange={noop}
        search={fallbackSearchProps}
        onOpenCommandPalette={noop}
        theme={theme()}
        onThemeChange={setTheme}
        copyBlocked={false}
        onCopyJsonl={noop}
        onCopyFormattedJson={noop}
        onExportJsonl={noop}
        onExportFormattedJson={noop}
      />
    </>
  );

  const renderShellBottom = () => (
    <>
      <StatusBar
        summary={hasData() ? "" : i18n.t("status.empty")}
        failedCount={0}
        onSelectFailed={noop}
        maxDepth={null}
        expandedNestedCount={0}
        sourceStatus={isCompact() ? undefined : sourceFileStatus()}
        sourceBusy={isCompact() ? false : Boolean(readingFile())}
        sourceProgress={isCompact() ? null : readingProgress()}
        hasData={hasData()}
        hideOnCompact={!hasData()}
        onClear={() => {
          setPendingToolbarSearch(null);
          sourceLoader.onSourceChange("");
        }}
        changelogUrls={props.changelogUrls}
        chromeWebStoreUrl={props.chromeWebStoreUrl}
        edgeAddonsUrl={props.edgeAddonsUrl}
      />
      <Show when={!workspaceActive() && activeOverlay() ? activeOverlay() : null}>
        {(overlay) => (
          <DeferredLoadBoundary resetKey={overlay()}>
            <Show when={overlay() === "import"}>
              <ImportDialog
                open
                dismissible={false}
                onClose={() => {
                  if (hasData()) {
                    setActiveOverlay(null);
                  }
                }}
              >
                {importPanel("h-[220px]")}
              </ImportDialog>
            </Show>
            <Show when={overlay() === "diff"}>
              <Show when={`${sourceLoader.source.sourceRevision}`} keyed>
                {(_revisionKey) => (
                  <JsonDiffDialog
                    source={sourceLoader.source}
                    records={[]}
                    activeRecord={null}
                    onClose={() => setActiveOverlay(null)}
                  />
                )}
              </Show>
            </Show>
          </DeferredLoadBoundary>
        )}
      </Show>
      <Show when={!workspaceActive() && toastActivated()}>
        <DeferredLoadBoundary resetKey="toaster">
          <DeferredToaster theme={theme()} />
        </DeferredLoadBoundary>
      </Show>
    </>
  );

  const renderShellChrome = () => (
    <>
      {renderShellTop()}
      <main
        id="main-content"
        tabindex={-1}
        class="flex min-h-0 flex-1 flex-col focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      >
        <Show when={hasData()} fallback={renderEmptyState()}>
          <h1 class="sr-only">Unquote — {i18n.t("empty.headline")}</h1>
        </Show>
      </main>
      {renderShellBottom()}
    </>
  );

  const workspaceProps: Omit<LoadedWorkspaceShellProps, "handoffSearchFocusRef"> = {
    onShellDatasetChange: handleShellDatasetChange,
    get source() {
      return sourceLoader.source;
    },
    get sourceView() {
      return sourceView();
    },
    get isCompact() {
      return isCompact();
    },
    get readingFile() {
      return readingFile();
    },
    get readingProgress() {
      return readingProgress();
    },
    get theme() {
      return theme();
    },
    onThemeChange: setTheme,
    get activeOverlay() {
      return activeOverlay();
    },
    onActiveOverlayChange: handleActiveOverlayChange,
    onParseComplete: handleParseComplete,
    onSwitchView: handleSwitchView,
    get pendingSampleExpansion() {
      return pendingSampleExpansion();
    },
    onConsumeSampleExpansion: handleConsumeSampleExpansion,
    get pendingToolbarSearch() {
      return pendingToolbarSearch();
    },
    onConsumeToolbarSearch: handleConsumeToolbarSearch,
    onSourceChange: sourceLoader.onSourceChange,
    onFileDrop: sourceLoader.onFileDrop,
    renderEmptyState,
    importPanel,
    get changelogUrls() {
      return props.changelogUrls;
    },
    get chromeWebStoreUrl() {
      return props.chromeWebStoreUrl;
    },
    get edgeAddonsUrl() {
      return props.edgeAddonsUrl;
    },
  };

  const activePreRenderedShell = createMemo(() =>
    !workspaceActive() && !hasData() ? (props.preRenderedShell ?? null) : null,
  );

  // Keep pre-rendered shell dataset attributes synchronized while hydrated in place.
  createEffect(
    () => ({
      shell: activePreRenderedShell()?.shell ?? null,
      fileName: sourceView().streamedFileName ?? "",
      dataset: shellDataset(),
    }),
    ({ shell, fileName, dataset }) => {
      if (!shell) {
        return;
      }
      shell.dataset.sourceFile = fileName;
      shell.dataset.parseState = dataset.parseState;
      shell.dataset.agentSession = dataset.agentSession;
      shell.dataset.outputView = dataset.outputView;
      shell.dataset.searchQuery = dataset.searchQuery;
      shell.dataset.searchState = dataset.searchState;
      shell.dataset.expandedNested = String(dataset.expandedNested);
    },
  );

  const renderManagedShell = () => (
    <div
      class="uq-shell"
      data-flow-scroll={!hasData() ? "" : undefined}
      data-source-file={sourceView().streamedFileName ?? ""}
      data-parse-state={shellDataset().parseState}
      data-agent-session={shellDataset().agentSession}
      data-output-view={shellDataset().outputView}
      data-search-query={shellDataset().searchQuery}
      data-search-state={shellDataset().searchState}
      data-expanded-nested={shellDataset().expandedNested}
    >
      <Show when={workspaceActive()} fallback={renderShellChrome()}>
        <DeferredLoadBoundary resetKey="workspace">
          <WorkspaceShellSlot renderFallback={renderShellChrome} workspaceProps={workspaceProps} />
        </DeferredLoadBoundary>
      </Show>
    </div>
  );

  return (
    <TooltipProvider delay={600} closeDelay={0}>
      <Show when={activePreRenderedShell()} keyed fallback={renderManagedShell()}>
        {(preRendered) => {
          onCleanup(() => {
            preRendered.shell.remove();
          });
          return (
            <>
              <Portal mount={preRendered.headerSlot}>{renderShellTop()}</Portal>
              {renderEmptyState()}
              <Portal mount={preRendered.footerSlot}>{renderShellBottom()}</Portal>
            </>
          );
        }}
      </Show>
    </TooltipProvider>
  );
};
