import type { ReactNode } from "react";

export interface WorkspaceColumnsProps {
  isDesktop: boolean;
  isCompact?: boolean;
  bottomBarInset?: boolean;
  rightWidth: number;
  rightLabel: string;
  center: ReactNode;
  right: ReactNode;
  // Omit the left pane entirely by leaving these unset.
  left?: ReactNode;
  leftLabel?: string;
  leftWidth?: number;
  leftMobileHeight?: string;
}

// Columns never set `overflow`: each pane owns its own scroller so the
// virtualizer inside it resolves a real getScrollElement() in both branches.
export const WorkspaceColumns = ({
  isDesktop,
  isCompact = false,
  bottomBarInset = false,
  leftWidth,
  leftLabel,
  rightWidth,
  leftMobileHeight,
  rightLabel,
  left,
  center,
  right,
}: WorkspaceColumnsProps) => {
  if (isDesktop) {
    return (
      <div className="flex min-h-0 flex-1">
        {left === undefined ? null : (
          <div
            className="flex min-h-0 shrink-0 flex-col border-r border-border bg-surface-100"
            style={{ width: `${leftWidth ?? 260}px` }}
          >
            {left}
          </div>
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{center}</div>
        <div
          className="flex min-h-0 shrink-0 flex-col border-l border-border bg-surface-100"
          style={{ width: `${rightWidth}px` }}
        >
          {right}
        </div>
      </div>
    );
  }

  const rightDisclosure = (
    <details className="max-h-[40vh] shrink-0 overflow-y-auto border-b border-border bg-surface-100">
      <summary className="uq-label cursor-pointer bg-surface-50 px-3.5 py-2">{rightLabel}</summary>
      {right}
    </details>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {left === undefined ? null : isCompact && leftLabel ? (
        <details className="shrink-0 border-b border-border bg-surface-100">
          <summary className="uq-label cursor-pointer bg-surface-50 px-3.5 py-2">
            {leftLabel}
          </summary>
          <div className="flex min-h-0 flex-col" style={{ height: leftMobileHeight ?? "34dvh" }}>
            {left}
          </div>
        </details>
      ) : (
        <div
          className="flex min-h-0 shrink-0 flex-col border-b border-border bg-surface-100"
          style={{ height: leftMobileHeight ?? "30vh" }}
        >
          {left}
        </div>
      )}
      {isCompact && bottomBarInset ? rightDisclosure : null}
      <div className="flex min-h-0 flex-1 flex-col">{center}</div>
      {isCompact && bottomBarInset ? null : (
        <details className="max-h-[40vh] shrink-0 overflow-y-auto border-t border-border bg-surface-100">
          <summary className="uq-label cursor-pointer px-4 py-2">{rightLabel}</summary>
          {right}
        </details>
      )}
    </div>
  );
};
