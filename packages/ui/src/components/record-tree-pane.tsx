import type { JsonlRecord } from "@unquote/core";
import ArrowsInLineVerticalIcon from "@phosphor-icons/core/regular/arrows-in-line-vertical.svg?solid";
import ArrowsOutLineVerticalIcon from "@phosphor-icons/core/regular/arrows-out-line-vertical.svg?solid";
import CopyIcon from "@phosphor-icons/core/regular/copy.svg?solid";
import { Show, createEffect } from "solid-js";
import { useTranslation } from "../i18n/context";
import { parseTreePath } from "../lib/path-codec";
import type { SearchMatch } from "../lib/record-search";
import type { RecordViewActions } from "../lib/record-view";
import type { ScrollIntent } from "../lib/scroll-intent";
import { Button } from "./button";
import { JsonTree } from "./json-tree";

export interface RecordTreePaneProps {
  record: JsonlRecord | null;
  expandedStringifiedPaths: ReadonlySet<string>;
  searchMatches: SearchMatch[];
  activeMatchPath: string | null;
  scrollIntent: ScrollIntent | null;
  selectedPath: string | null;
  expandedNestedCount: number;
  bottomBarInset?: boolean | undefined;
  actions: RecordViewActions;
  onExpandAll: () => void;
  onCollapseAll: () => void;
}

const formatBreadcrumb = (selectedPath: string | null) => {
  const segments = selectedPath ? parseTreePath(selectedPath) : null;
  return segments?.length ? segments.map((segment) => segment.value).join(" › ") : "$";
};

export const RecordTreePane = (props: RecordTreePaneProps) => {
  const { t } = useTranslation();

  // The lazy-mount frontier that used to request Full Records lives here now:
  // the pane shows exactly one record, so the record it shows is the request.
  createEffect(
    () => ({ record: props.record, actions: props.actions }),
    ({ record, actions }) => {
      if (record?.status === "preview") {
        actions.requestFullRecord(record);
      }
    },
  );

  return (
    <Show
      when={props.record}
      fallback={
        <div class="flex min-h-0 flex-1 items-center justify-center px-6">
          <p class="m-0 text-[12px] text-text-tertiary">{t("tree.empty")}</p>
        </div>
      }
    >
      {(record) => (
        <div id={record().id} class="flex min-h-0 flex-1 flex-col bg-surface-100">
          <div class="flex h-9 shrink-0 items-center gap-2 border-b border-border bg-surface-100 px-3.5">
            <span class="min-w-0 truncate font-mono text-[11.5px] text-text-secondary">
              {formatBreadcrumb(props.selectedPath)}
            </span>
            <span class="flex-1" />
            <Button
              data-benchmark-action="expand-all"
              variant="outline"
              size="xs"
              radius="sm"
              onClick={() => props.onExpandAll()}
            >
              <ArrowsOutLineVerticalIcon class="size-3" />
              {t("toolbar.expandAll")}
            </Button>
            <Button
              data-benchmark-action="collapse-all"
              variant="outline"
              size="xs"
              radius="sm"
              disabled={props.expandedNestedCount === 0}
              onClick={() => props.onCollapseAll()}
            >
              <ArrowsInLineVerticalIcon class="size-3" />
              {t("toolbar.collapseAll")}
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              class="uq-icon-button"
              aria-label={t("tree.copyRecord")}
              onClick={() => props.actions.copyRecord(record())}
            >
              <CopyIcon class="size-3.5" />
            </Button>
          </div>
          <JsonTree
            record={record()}
            expandedStringifiedPaths={props.expandedStringifiedPaths}
            searchMatches={props.searchMatches}
            activeMatchPath={props.activeMatchPath}
            scrollIntent={props.scrollIntent}
            selectedPath={props.selectedPath}
            bottomBarInset={props.bottomBarInset}
            actions={props.actions}
          />
        </div>
      )}
    </Show>
  );
};
