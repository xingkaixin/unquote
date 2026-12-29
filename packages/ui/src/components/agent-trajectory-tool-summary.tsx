import { For, Show } from "solid-js";
import { useTranslation } from "../i18n/context";
import {
  truncateTrajectoryDisplayText,
  type AgentTrajectoryToolSummary,
} from "../lib/agent-session/trajectory-presentation";
import { formatLocaleNumber, formatTrajectoryDuration } from "./agent-trajectory-format";

const MISSING_VALUE = "—";

export interface AgentTrajectoryToolSummaryTableProps {
  summaries: readonly AgentTrajectoryToolSummary[];
  selectedToolName: string | null;
  onToolNameChange: (toolName: string | null) => void;
}

export const AgentTrajectoryToolSummaryTable = (props: AgentTrajectoryToolSummaryTableProps) => {
  const i18n = useTranslation();
  const formatCount = (value: number) => formatLocaleNumber(value, i18n.locale);
  const headerClass = "px-2 py-1 font-normal uq-label";

  return (
    <details data-trajectory-tool-summary class="border-t border-border">
      <summary class="uq-label cursor-pointer px-3 py-1.5">
        {i18n.t("trajectory.toolBreakdown")} · {formatCount(props.summaries.length)}
      </summary>
      <div class="max-h-36 overflow-auto px-1 pb-2">
        <table class="border-collapse text-left text-[11px]">
          <caption class="sr-only">{i18n.t("trajectory.toolBreakdown")}</caption>
          <thead>
            <tr>
              <th scope="col" class={headerClass}>
                {i18n.t("trajectory.toolFilter")}
              </th>
              <th scope="col" class={`${headerClass} text-right`}>
                {i18n.t("trajectory.toolColumn.calls")}
              </th>
              <th scope="col" class={`${headerClass} text-right`}>
                {i18n.t("trajectory.toolColumn.failed")}
              </th>
              <th scope="col" class={`${headerClass} text-right`}>
                {i18n.t("trajectory.toolColumn.total")}
              </th>
              <th scope="col" class={`${headerClass} text-right`}>
                {i18n.t("trajectory.toolColumn.max")}
              </th>
            </tr>
          </thead>
          <tbody class="font-mono">
            <For each={props.summaries} keyed={(summary) => summary.toolName}>
              {(summary) => {
                const selected = () => summary().toolName === props.selectedToolName;
                const total = () =>
                  formatTrajectoryDuration(summary().totalDurationMs, i18n.locale);
                const max = () => formatTrajectoryDuration(summary().maxDurationMs, i18n.locale);
                const partiallyTimed = () => {
                  const current = summary();
                  return current.timedCalls > 0 && current.timedCalls < current.calls;
                };
                return (
                  <tr class={selected() ? "bg-accent-soft" : "hover:bg-surface-200"}>
                    <th scope="row" class="px-1 py-0.5 font-normal">
                      <button
                        type="button"
                        aria-pressed={selected() ? "true" : "false"}
                        title={i18n.t("trajectory.filterTool", { tool: summary().toolName })}
                        onClick={() =>
                          props.onToolNameChange(selected() ? null : summary().toolName)
                        }
                        class="block max-w-80 truncate rounded-sm px-1 py-0.5 text-left text-text-primary focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                      >
                        {truncateTrajectoryDisplayText(summary().toolName)}
                      </button>
                    </th>
                    <td class="px-2 py-0.5 text-right text-text-secondary">
                      {formatCount(summary().calls)}
                    </td>
                    <td
                      class={[
                        "px-2 py-0.5 text-right",
                        summary().failures > 0 ? "text-error" : "text-text-secondary",
                      ]}
                    >
                      {formatCount(summary().failures)}
                    </td>
                    <td class="whitespace-nowrap px-2 py-0.5 text-right text-text-secondary">
                      {total() || MISSING_VALUE}
                      <Show when={partiallyTimed()}>
                        {" "}
                        <span class="text-text-tertiary">
                          {i18n.t("trajectory.toolTimedCount", {
                            timed: summary().timedCalls,
                            calls: summary().calls,
                          })}
                        </span>
                      </Show>
                    </td>
                    <td class="whitespace-nowrap px-2 py-0.5 text-right text-text-secondary">
                      {max() || MISSING_VALUE}
                    </td>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
    </details>
  );
};
