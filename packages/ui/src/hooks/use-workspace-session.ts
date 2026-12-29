import type { JsonlRecord } from "@unquote/core";
import { createMemo, untrack, type Accessor } from "solid-js";
import type { AgentDetailSelection } from "../lib/agent-session";
import { markPerf, measurePerfFn } from "../lib/perf";
import type { QueryNavigationTarget } from "../lib/query-navigation";
import {
  addExpandedStringifiedPaths,
  collapseExpandedStringifiedPaths,
  getExpandedStringifiedPaths,
  projectExpandedStringifiedPaths,
  replaceExpandedStringifiedPathsBatch,
  type ExpandedStringifiedPathsByRecord,
  type StringifiedExpansionState,
} from "../lib/record-expansion";
import { belongsToSourceRevision } from "../lib/source-revision";
import type { SourceRevision, SourceRevisionUpdater } from "../lib/source-revision";
import { collectStringifiedPaths } from "../lib/tree";
import type { TreeRow } from "../lib/tree";
import {
  createInitialWorkspaceSelectionState,
  reduceWorkspaceSelection,
} from "../lib/workspace-selection";
import type { SelectedPath, WorkspaceSelectionAction } from "../lib/workspace-selection";
import { useSourceRevisionState } from "./use-source-revision-state";

export type { SelectedPath } from "../lib/workspace-selection";

const createExpandedPaths = (): ExpandedStringifiedPathsByRecord => new Map();

const noSearchExpandedPaths: ExpandedStringifiedPathsByRecord = new Map();

const defaultSearchExpandedPaths: Accessor<ExpandedStringifiedPathsByRecord> = () =>
  noSearchExpandedPaths;

const defaultSearchExpansionRevision: Accessor<number> = () => 0;

interface WorkspaceSessionValue extends StringifiedExpansionState {
  selection: ReturnType<typeof createInitialWorkspaceSelectionState>;
}

const createWorkspaceSessionValue = (): WorkspaceSessionValue => ({
  selection: createInitialWorkspaceSelectionState(),
  expandedPaths: createExpandedPaths(),
  searchExpansionSuppressions: new Map(),
});

const createSelectionFromRow = (record: JsonlRecord, row: TreeRow): SelectedPath => ({
  recordId: record.id,
  pathText: row.pathText,
  rawKey: row.keyLabel,
});

// collectStringifiedPaths only reaches the outermost stringified nodes of the
// currently expanded frontier — descending further needs those paths to already
// be expanded. Expand All means all, so drive it to a fixpoint. The set only
// grows and is bounded by the record's stringified node count, so this
// terminates; in practice it runs once per level of nesting.
const collectAllStringifiedPaths = (record: JsonlRecord, seed: ReadonlySet<string>) => {
  // `frontier` drives how deep the walk may descend; `collected` is the result.
  // Keeping them separate preserves the previous behaviour of dropping seed
  // paths that are no longer reachable in the record.
  const frontier = new Set(seed);
  const collected = new Set<string>();

  for (;;) {
    const sizeBefore = collected.size;
    for (const path of collectStringifiedPaths(record, frontier)) {
      collected.add(path);
      frontier.add(path);
    }
    if (collected.size === sizeBefore) {
      return collected;
    }
  }
};

export const useWorkspaceSession = (
  sourceRevision: Accessor<SourceRevision>,
  searchExpandedPaths: Accessor<ExpandedStringifiedPathsByRecord> = defaultSearchExpandedPaths,
  searchExpansionRevision: Accessor<number> = defaultSearchExpansionRevision,
) => {
  const [workspaceState, , replaceWorkspaceForRevision, updateWorkspaceForRevision] =
    useSourceRevisionState(sourceRevision, createWorkspaceSessionValue);
  const displayedExpandedPaths = createMemo(() => {
    const current = workspaceState();
    return projectExpandedStringifiedPaths(
      {
        expandedPaths: current.expandedPaths,
        searchExpansionSuppressions: current.searchExpansionSuppressions,
      },
      searchExpandedPaths(),
      searchExpansionRevision(),
    );
  });

  const setSampleExpansions = (
    revision: SourceRevision,
    entries: readonly { recordId: string; paths: readonly string[] }[],
  ) => {
    replaceWorkspaceForRevision(revision, {
      ...createWorkspaceSessionValue(),
      expandedPaths: new Map(entries.map(({ recordId, paths }) => [recordId, new Set(paths)])),
    });
  };

  const revisionActions = createMemo(() => {
    const revision = sourceRevision();
    const initial = createWorkspaceSessionValue();
    const updateWorkspace = (updater: SourceRevisionUpdater<WorkspaceSessionValue>) => {
      if (untrack(sourceRevision) !== revision) {
        return;
      }
      updateWorkspaceForRevision(revision, initial, updater);
    };

    const dispatchSelection = (action: WorkspaceSelectionAction) => {
      updateWorkspace((current) => {
        const selection = reduceWorkspaceSelection(current.selection, action);
        return selection === current.selection ? current : { ...current, selection };
      });
    };

    const setExpandedPaths = (updater: SourceRevisionUpdater<ExpandedStringifiedPathsByRecord>) => {
      updateWorkspace((current) => {
        const expandedPaths = updater(current.expandedPaths);
        return expandedPaths === current.expandedPaths ? current : { ...current, expandedPaths };
      });
    };

    const scrollToPath = (recordId: string, pathText: string) => {
      dispatchSelection({ type: "scrollToPath", recordId, pathText });
    };

    const selectPath = (
      selection: SelectedPath,
      stringifiedPathChain: readonly string[] = [],
      options?: { scroll?: boolean },
    ) => {
      dispatchSelection({
        type: "selectPath",
        selection,
        ...(options?.scroll === false ? { scroll: false } : {}),
      });
      if (stringifiedPathChain.length > 0) {
        setExpandedPaths((current) =>
          addExpandedStringifiedPaths(current, selection.recordId, stringifiedPathChain),
        );
      }
    };

    const selectNode = (record: JsonlRecord, row: TreeRow) =>
      selectPath(createSelectionFromRow(record, row), [], { scroll: false });

    const selectRecord = (record: JsonlRecord, options?: { scroll?: boolean }) => {
      dispatchSelection({
        type: "selectRecord",
        recordId: record.id,
        ...(options?.scroll === false ? { scroll: false } : {}),
      });
    };

    const selectAgentDetail = (selection: AgentDetailSelection) => {
      dispatchSelection({ type: "selectAgentDetail", selection });
    };

    const openAgentRecord = (selection: AgentDetailSelection, recordId: string) => {
      dispatchSelection({ type: "openAgentRecord", selection, recordId });
    };

    const expandAll = (records: readonly JsonlRecord[]) => {
      const searchPaths = searchExpandedPaths();
      const searchRev = searchExpansionRevision();
      updateWorkspace((current) => {
        const displayedPaths = projectExpandedStringifiedPaths(current, searchPaths, searchRev);
        const expandedPaths = measurePerfFn("expand:all:collect", () =>
          replaceExpandedStringifiedPathsBatch(
            current.expandedPaths,
            records.map(
              (record) =>
                [
                  record.id,
                  collectAllStringifiedPaths(
                    record,
                    getExpandedStringifiedPaths(displayedPaths, record.id),
                  ),
                ] as const,
            ),
          ),
        );
        return expandedPaths === current.expandedPaths ? current : { ...current, expandedPaths };
      });
      markPerf("expand:all:set-state");
    };

    const collapseAll = (recordIds: readonly string[]) => {
      const searchPaths = searchExpandedPaths();
      const searchRev = searchExpansionRevision();
      updateWorkspace((current) =>
        collapseExpandedStringifiedPaths(current, recordIds, "all", searchPaths, searchRev),
      );
    };

    const togglePath = (recordId: string, path: string) => {
      markPerf("expand:path");
      const searchPaths = searchExpandedPaths();
      const searchRev = searchExpansionRevision();
      updateWorkspace((current) => {
        const displayedPaths = projectExpandedStringifiedPaths(current, searchPaths, searchRev);
        if (getExpandedStringifiedPaths(displayedPaths, recordId).has(path)) {
          return collapseExpandedStringifiedPaths(
            current,
            [recordId],
            new Set([path]),
            searchPaths,
            searchRev,
          );
        }

        return {
          ...current,
          expandedPaths: addExpandedStringifiedPaths(current.expandedPaths, recordId, [path]),
        };
      });
    };

    const clearScrollIntent = () => dispatchSelection({ type: "clearScrollIntent" });

    const navigate = (navigation: QueryNavigationTarget) => {
      if (!belongsToSourceRevision(revision, navigation)) {
        return;
      }

      if (navigation.kind === "clear") {
        clearScrollIntent();
        return;
      }

      if (navigation.kind === "search") {
        scrollToPath(navigation.recordId, navigation.pathText);
        return;
      }

      selectPath(
        {
          recordId: navigation.target.recordId,
          pathText: navigation.target.pathText,
          rawKey: navigation.target.rawKey,
        },
        navigation.target.stringifiedPathChain,
      );
    };

    return {
      navigate,
      selectPath,
      selectNode,
      selectRecord,
      selectAgentDetail,
      openAgentRecord,
      scrollToPath,
      expandAll,
      collapseAll,
      togglePath,
      clearScrollIntent,
    };
  });

  return {
    get displayedExpandedPaths() {
      return displayedExpandedPaths();
    },
    state: {
      get sourceRevision() {
        return sourceRevision();
      },
      get selection() {
        return workspaceState().selection;
      },
      get expandedPaths() {
        return workspaceState().expandedPaths;
      },
    },
    get navigate() {
      return revisionActions().navigate;
    },
    get selectPath() {
      return revisionActions().selectPath;
    },
    get selectNode() {
      return revisionActions().selectNode;
    },
    get selectRecord() {
      return revisionActions().selectRecord;
    },
    get selectAgentDetail() {
      return revisionActions().selectAgentDetail;
    },
    get openAgentRecord() {
      return revisionActions().openAgentRecord;
    },
    get scrollToPath() {
      return revisionActions().scrollToPath;
    },
    setSampleExpansions,
    get expandAll() {
      return revisionActions().expandAll;
    },
    get collapseAll() {
      return revisionActions().collapseAll;
    },
    get togglePath() {
      return revisionActions().togglePath;
    },
    get clearScrollIntent() {
      return revisionActions().clearScrollIntent;
    },
  };
};
