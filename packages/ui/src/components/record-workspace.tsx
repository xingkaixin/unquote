import { useTranslation } from "../i18n/context";
import type { RecordWorkspaceModel } from "../lib/record-workspace-model";
import { NodeInspector } from "./node-inspector";
import { RecordFilterBar } from "./record-filter-bar";
import { RecordRail } from "./record-rail";
import { RecordTreePane } from "./record-tree-pane";
import { WorkspaceColumns } from "./workspace-columns";

interface RecordWorkspaceProps {
  isDesktop: boolean;
  isCompact?: boolean;
  bottomBarInset?: boolean;
  model: RecordWorkspaceModel;
}

export const RecordWorkspace = ({
  isDesktop,
  isCompact = false,
  bottomBarInset = false,
  model,
}: RecordWorkspaceProps) => {
  const { t } = useTranslation();
  const { active, filter, intent, records, scrollIntent } = model;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RecordFilterBar
        mode={filter.mode}
        onChange={intent.setFilter}
        shown={filter.shown}
        total={filter.total}
        nestedScope={filter.nestedScope}
      />
      <WorkspaceColumns
        isDesktop={isDesktop}
        isCompact={isCompact}
        bottomBarInset={bottomBarInset}
        leftWidth={340}
        leftLabel={t("rail.records")}
        rightWidth={310}
        leftMobileHeight="30vh"
        rightLabel={t("inspector.title")}
        left={
          <RecordRail
            records={records.visible}
            recordInsights={records.insights}
            turnIndexByRecordId={records.turnIndexByRecordId}
            activeRecordId={active.id}
            scrollIntent={scrollIntent}
            onSelect={intent.selectRecord}
          />
        }
        center={
          <RecordTreePane
            record={active.record}
            expandedStringifiedPaths={active.expandedStringifiedPaths}
            searchMatches={active.searchMatches}
            activeMatchPath={active.activeMatchPath}
            scrollIntent={scrollIntent}
            selectedPath={active.selectedPath}
            expandedNestedCount={active.expandedNestedCount}
            bottomBarInset={bottomBarInset}
            actions={intent.recordView}
            onExpandAll={intent.expandAll}
            onCollapseAll={intent.collapseAll}
          />
        }
        right={
          <NodeInspector
            projection={active.selectedNode}
            hasNestedJson={active.hasNestedJson}
            onCopyValue={intent.copySelectedValue}
            onCopyPath={intent.copySelectedPath}
            onExpandNested={intent.expandAll}
          />
        }
      />
    </div>
  );
};
