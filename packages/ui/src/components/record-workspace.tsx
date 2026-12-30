import { useTranslation } from "../i18n/context";
import type { RecordWorkspaceModel } from "../lib/record-workspace-model";
import { NodeInspector } from "./node-inspector";
import { RecordFilterBar } from "./record-filter-bar";
import { RecordRail } from "./record-rail";
import { RecordTreePane } from "./record-tree-pane";
import { WorkspaceColumns } from "./workspace-columns";

export interface RecordWorkspaceProps {
  isDesktop: boolean;
  isCompact?: boolean | undefined;
  bottomBarInset?: boolean | undefined;
  model: RecordWorkspaceModel;
}

export const RecordWorkspace = (props: RecordWorkspaceProps) => {
  const { t } = useTranslation();

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <WorkspaceColumns
        isDesktop={props.isDesktop}
        isCompact={props.isCompact}
        bottomBarInset={props.bottomBarInset}
        leftWidth={288}
        leftLabel={t("rail.records")}
        rightWidth={304}
        leftMobileHeight="34vh"
        rightLabel={t("inspector.title")}
        left={
          <div class="flex min-h-0 flex-1 flex-col">
            <RecordFilterBar
              mode={props.model.filter.mode}
              onChange={(mode) => props.model.intent.setFilter(mode)}
              shown={props.model.filter.shown}
              total={props.model.filter.total}
              nestedScope={props.model.filter.nestedScope}
            />
            <RecordRail
              records={props.model.records.visible}
              recordInsights={props.model.records.insights}
              turnIndexByRecordId={props.model.records.turnIndexByRecordId}
              activeRecordId={props.model.active.id}
              scrollIntent={props.model.scrollIntent}
              onSelect={(record) => props.model.intent.selectRecord(record)}
            />
          </div>
        }
        center={
          <RecordTreePane
            record={props.model.active.record}
            expandedStringifiedPaths={props.model.active.expandedStringifiedPaths}
            searchMatches={props.model.active.searchMatches}
            activeMatchPath={props.model.active.activeMatchPath}
            scrollIntent={props.model.scrollIntent}
            selectedPath={props.model.active.selectedPath}
            expandedNestedCount={props.model.active.expandedNestedCount}
            bottomBarInset={props.bottomBarInset}
            actions={props.model.intent.recordView}
            onExpandAll={() => props.model.intent.expandAll()}
            onCollapseAll={() => props.model.intent.collapseAll()}
          />
        }
        right={
          <NodeInspector
            projection={props.model.active.selectedNode}
            hasNestedJson={props.model.active.hasNestedJson}
            onCopyValue={() => props.model.intent.copySelectedValue()}
            onCopyPath={() => props.model.intent.copySelectedPath()}
            onExpandNested={() => props.model.intent.expandAll()}
          />
        }
      />
    </div>
  );
};
