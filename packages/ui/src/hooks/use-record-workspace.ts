import type { JsonlRecord, ParseResult } from "@unquote/core";
import { createEffect, createMemo, untrack } from "solid-js";
import { toast } from "solid-sonner";
import { useTranslation } from "../i18n/context";
import type { AgentDetailSelection, AgentSession } from "../lib/agent-session";
import { isCopyRecordCountAboveThreshold } from "../lib/copy-limits";
import { resolveSourceWork } from "../lib/published-source";
import type { PublishedSourceRevision } from "../lib/published-source";
import type { RecordLookup } from "../lib/record-derivation";
import {
  getExpandedStringifiedPaths,
  groupExpandedStringifiedPaths,
} from "../lib/record-expansion";
import { recordContainsStringifiedJson } from "../lib/record-filter";
import type { NestedFilterScope } from "../lib/record-filter";
import type { SearchMatch } from "../lib/record-search";
import type { RecordViewActions } from "../lib/record-view";
import { narrowPathToRecord } from "../lib/record-view";
import type { RecordWorkspaceModel } from "../lib/record-workspace-model";
import { projectSelectedNode } from "../lib/selected-node";
import { projectWorkspaceSelection } from "../lib/workspace-selection";
import type { WorkspaceSelectionVisibility } from "../lib/workspace-selection";
import { useExportActions } from "./use-export-actions";
import { useLocalFileSource } from "./use-local-file-source";
import type { useQueryInteraction } from "./use-query-interaction";
import { useWorkspaceSession } from "./use-workspace-session";

const emptySearchMatches: SearchMatch[] = [];

// Filtered visibleRecords remain ordered by lineNumber, so checking the 1-4
// selection IDs via binary search avoids allocating an O(N) Set on 100K lists.
const hasVisibleRecordId = (
  visibleRecords: readonly JsonlRecord[],
  recordsById: RecordLookup,
  recordId: string,
): boolean => {
  const target = recordsById.get(recordId);
  if (!target || visibleRecords.length === 0) {
    return false;
  }

  const targetLine = target.lineNumber;
  let low = 0;
  let high = visibleRecords.length - 1;
  while (low <= high) {
    const middle = (low + high) >>> 1;
    const candidate = visibleRecords[middle]!;
    if (candidate.lineNumber === targetLine) {
      return candidate === target || candidate.id === recordId;
    }
    if (candidate.lineNumber < targetLine) {
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return false;
};

type QueryInteraction = ReturnType<typeof useQueryInteraction>;

interface RecordWorkspaceQuery {
  readonly navigation: QueryInteraction["navigation"];
  readonly searchExpansionRevision: QueryInteraction["searchExpansionRevision"];
  readonly snapshot: Pick<
    QueryInteraction["snapshot"],
    | "activeSearchMatch"
    | "fileOverview"
    | "recordFilter"
    | "recordInsights"
    | "recordsById"
    | "visibleMatches"
    | "visibleRecordAppend"
    | "visibleRecords"
    | "visibleStats"
  >;
  readonly intent: Pick<QueryInteraction["intent"], "revealAllRecords" | "setFilter">;
}

interface UseRecordWorkspaceParams {
  readonly source: PublishedSourceRevision;
  readonly result: ParseResult;
  readonly agentSession: AgentSession | null;
  readonly query: RecordWorkspaceQuery;
}

export const useRecordWorkspace = (params: UseRecordWorkspaceParams) => {
  const { t } = useTranslation();
  const work = createMemo(() => resolveSourceWork(params.source));
  const localFileSource = useLocalFileSource(
    () => work().sourceAccess,
    () => work().sourceRevision,
  );
  const queryMatches = () => params.query.snapshot.visibleMatches ?? emptySearchMatches;
  const groupedSearchExpandedPaths = createMemo(() =>
    groupExpandedStringifiedPaths(queryMatches()),
  );
  const workspace = useWorkspaceSession(
    () => work().sourceRevision,
    groupedSearchExpandedPaths,
    () => params.query.searchExpansionRevision,
  );
  const selectionVisibility = createMemo<WorkspaceSelectionVisibility>(() => {
    const visibleRecords = params.query.snapshot.visibleRecords;
    const recordsById = params.query.snapshot.recordsById;
    return {
      firstRecordId: visibleRecords[0]?.id ?? null,
      recordIds:
        params.query.snapshot.recordFilter === "all"
          ? recordsById
          : { has: (recordId) => hasVisibleRecordId(visibleRecords, recordsById, recordId) },
    };
  });
  const projectedSelection = createMemo(() =>
    projectWorkspaceSelection(
      workspace.state.selection,
      selectionVisibility(),
      params.query.snapshot.visibleRecordAppend,
    ),
  );

  createEffect(
    () => ({ navigation: params.query.navigation, navigate: workspace.navigate }),
    ({ navigation, navigate }) => {
      if (navigation) {
        navigate(navigation.target);
      }
    },
  );

  const activeRecord = createMemo(() => {
    const activeRecordId = projectedSelection().activeRecordId;
    return activeRecordId ? (params.query.snapshot.recordsById.get(activeRecordId) ?? null) : null;
  });
  const displayedRecordId = () => activeRecord()?.id ?? "";

  const resolveRecordById = (recordId: string) => {
    const record = params.query.snapshot.recordsById.get(recordId);
    return record ? localFileSource.resolveRecord(record) : null;
  };
  const requestFullRecordById = (recordId: string) => {
    const record = untrack(() => params.query.snapshot.recordsById.get(recordId));
    if (record) {
      localFileSource.requestFullRecord(record);
    }
  };

  const renderedActiveRecord = createMemo(() => {
    const record = activeRecord();
    return record ? resolveRecordById(record.id) : null;
  });
  const activeRecordHasNestedJson = createMemo(() => {
    const record = renderedActiveRecord();
    return Boolean(record && recordContainsStringifiedJson(record));
  });
  const selectedNode = createMemo(() =>
    projectSelectedNode(renderedActiveRecord(), projectedSelection().selectedPath),
  );
  const activeExpandedStringifiedPaths = createMemo(() =>
    getExpandedStringifiedPaths(workspace.displayedExpandedPaths, displayedRecordId()),
  );
  const expandedNestedCount = () => activeExpandedStringifiedPaths().size;

  const turnIndexByRecordId = createMemo(() => {
    const session = params.agentSession;
    if (!session) {
      return null;
    }

    const turnIndexes = new Map<string, number>();
    for (const event of session.events) {
      if (event.turnIndex !== undefined && !turnIndexes.has(event.recordId)) {
        turnIndexes.set(event.recordId, event.turnIndex);
      }
    }
    return turnIndexes;
  });

  const visibleMatchesByRecord = createMemo(() => {
    const matchesByRecord = new Map<string, SearchMatch[]>();
    for (const match of queryMatches()) {
      const matches = matchesByRecord.get(match.recordId);
      if (matches) {
        matches.push(match);
      } else {
        matchesByRecord.set(match.recordId, [match]);
      }
    }
    return matchesByRecord;
  });

  const isCopyBlocked = () =>
    isCopyRecordCountAboveThreshold(params.query.snapshot.visibleRecords.length);
  const nestedFilterScope = (): NestedFilterScope =>
    params.query.snapshot.fileOverview.structurePrecision === "exact" ? "all-levels" : "top-level";

  const exportActions = useExportActions({
    get visibleRecords() {
      return params.query.snapshot.visibleRecords;
    },
    resolveRecords: localFileSource.resolveRecords,
    get sourceAccess() {
      return work().sourceAccess;
    },
    get format() {
      return params.result.format;
    },
    get isCopyBlocked() {
      return isCopyBlocked();
    },
    get sourceRevision() {
      return work().sourceRevision;
    },
  });

  const recordView: RecordViewActions = {
    togglePath: (recordId, path) => workspace.togglePath(recordId, path),
    copyRecord: exportActions.onCopyRecord,
    copyRawLine: exportActions.onCopyRawLine,
    copyError: exportActions.onCopyRecordError,
    selectNode: (record, row) => workspace.selectNode(record, row),
    requestFullRecord: localFileSource.requestFullRecord,
  };

  const expandAll = () => {
    const record = renderedActiveRecord();
    workspace.expandAll(record ? [record] : []);
  };
  const collapseAll = () => {
    const record = activeRecord();
    workspace.collapseAll(record ? [record.id] : []);
  };
  const copySelectedValue = () => {
    const currentSelected = selectedNode();
    const selectedNodeCopy = currentSelected.copy;
    if (selectedNodeCopy.kind === "blocked") {
      if (currentSelected.kind === "too-large" || currentSelected.kind === "value") {
        toast.warning(t("inspector.copyBlocked"));
      }
      return;
    }

    return exportActions.copyText(() => selectedNodeCopy.format());
  };
  const copySelectedPath = () =>
    exportActions.copyText(async () => projectedSelection().selectedPath?.pathText ?? null);

  const openRecord = (recordId: string) => {
    const record = params.query.snapshot.recordsById.get(recordId);
    if (!record) {
      return false;
    }
    params.query.intent.revealAllRecords();
    workspace.selectRecord(record);
    return true;
  };
  const openAgentEndpoint = (
    selection: AgentDetailSelection,
    recordId: string,
    options?: { reveal: boolean },
  ) => {
    if (!params.query.snapshot.recordsById.has(recordId)) {
      return false;
    }
    if (options?.reveal) {
      params.query.intent.revealAllRecords();
    }
    workspace.openAgentRecord(selection, recordId);
    return true;
  };
  const selectRailRecord = (record: ParseResult["records"][number]) =>
    workspace.selectRecord(record, { scroll: false });

  const model: RecordWorkspaceModel = {
    filter: {
      get mode() {
        return params.query.snapshot.recordFilter;
      },
      get shown() {
        return params.query.snapshot.visibleStats.total;
      },
      get total() {
        return params.result.stats.total;
      },
      get nestedScope() {
        return nestedFilterScope();
      },
    },
    records: {
      get visible() {
        return params.query.snapshot.visibleRecords;
      },
      get insights() {
        return params.query.snapshot.recordInsights;
      },
      get turnIndexByRecordId() {
        return turnIndexByRecordId();
      },
    },
    active: {
      get id() {
        return displayedRecordId();
      },
      get record() {
        return renderedActiveRecord();
      },
      get expandedStringifiedPaths() {
        return activeExpandedStringifiedPaths();
      },
      get searchMatches() {
        return visibleMatchesByRecord().get(displayedRecordId()) ?? emptySearchMatches;
      },
      get activeMatchPath() {
        return narrowPathToRecord(params.query.snapshot.activeSearchMatch, displayedRecordId());
      },
      get selectedPath() {
        return narrowPathToRecord(projectedSelection().selectedPath, displayedRecordId());
      },
      get selectedNode() {
        return selectedNode();
      },
      get expandedNestedCount() {
        return expandedNestedCount();
      },
      get hasNestedJson() {
        return activeRecordHasNestedJson();
      },
    },
    get scrollIntent() {
      return projectedSelection().scrollIntent;
    },
    intent: {
      setFilter: (filter) => params.query.intent.setFilter(filter),
      selectRecord: selectRailRecord,
      recordView,
      expandAll,
      collapseAll,
      copySelectedValue,
      copySelectedPath,
    },
  };

  const toolbar = {
    get copyBlocked() {
      return isCopyBlocked();
    },
    copyJsonl: exportActions.onCopyJsonl,
    copyFormattedJson: exportActions.onCopyFormattedJson,
    exportJsonl: exportActions.onExportJsonl,
    exportFormattedJson: exportActions.onExportFormattedJson,
  };

  const agent = {
    get detailSelection() {
      return projectedSelection().detailSelection;
    },
    selectDetail: (selection: AgentDetailSelection) => workspace.selectAgentDetail(selection),
    openRecord,
    openEndpoint: openAgentEndpoint,
    resolveRecordById,
    requestFullRecordById,
  };

  return {
    model,
    toolbar,
    agent,
    setSampleExpansions: workspace.setSampleExpansions,
  };
};
