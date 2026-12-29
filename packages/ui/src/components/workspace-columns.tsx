import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

export interface WorkspaceColumnsProps {
  isDesktop: boolean;
  isCompact?: boolean | undefined;
  bottomBarInset?: boolean | undefined;
  rightWidth: number;
  rightLabel: string;
  center: JSX.Element;
  right: JSX.Element;
  // Omit the left pane entirely by leaving these unset.
  left?: JSX.Element | undefined;
  leftLabel?: string | undefined;
  leftWidth?: number | undefined;
  leftMobileHeight?: string | undefined;
}

// Columns never set `overflow`: each pane owns its own scroller so the
// virtualizer inside it resolves a real getScrollElement() in both branches.
export const WorkspaceColumns = (props: WorkspaceColumnsProps) => {
  return (
    <Show
      when={props.isDesktop}
      fallback={
        <div class="flex min-h-0 flex-1 flex-col">
          <Show when={props.left}>
            {(left) => (
              <Show
                when={props.isCompact && props.leftLabel}
                fallback={
                  <div
                    class="flex min-h-0 shrink-0 flex-col border-b border-border bg-surface-100"
                    style={{ height: props.leftMobileHeight ?? "30vh" }}
                  >
                    {left()}
                  </div>
                }
              >
                <details class="shrink-0 border-b border-border bg-surface-100">
                  <summary class="uq-label cursor-pointer bg-surface-50 px-3.5 py-2">
                    {props.leftLabel}
                  </summary>
                  <div
                    class="flex min-h-0 flex-col"
                    style={{ height: props.leftMobileHeight ?? "34dvh" }}
                  >
                    {left()}
                  </div>
                </details>
              </Show>
            )}
          </Show>
          <Show when={props.isCompact && props.bottomBarInset}>
            <details class="max-h-[40vh] shrink-0 overflow-y-auto border-b border-border bg-surface-100">
              <summary class="uq-label cursor-pointer bg-surface-50 px-3.5 py-2">
                {props.rightLabel}
              </summary>
              {props.right}
            </details>
          </Show>
          <div class="flex min-h-0 flex-1 flex-col">{props.center}</div>
          <Show when={!(props.isCompact && props.bottomBarInset)}>
            <details class="max-h-[40vh] shrink-0 overflow-y-auto border-t border-border bg-surface-100">
              <summary class="uq-label cursor-pointer px-4 py-2">{props.rightLabel}</summary>
              {props.right}
            </details>
          </Show>
        </div>
      }
    >
      <div class="flex min-h-0 flex-1">
        <Show when={props.left}>
          {(left) => (
            <div
              class="flex min-h-0 shrink-0 flex-col border-r border-border bg-surface-100"
              style={{ width: `${props.leftWidth ?? 260}px` }}
            >
              {left()}
            </div>
          )}
        </Show>
        <div class="flex min-h-0 min-w-0 flex-1 flex-col">{props.center}</div>
        <div
          class="flex min-h-0 shrink-0 flex-col border-l border-border bg-surface-100"
          style={{ width: `${props.rightWidth}px` }}
        >
          {props.right}
        </div>
      </div>
    </Show>
  );
};
