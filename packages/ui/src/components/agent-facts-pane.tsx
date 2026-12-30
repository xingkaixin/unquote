import type { JSX } from "@solidjs/web";
import { For, Show, createMemo, omit } from "solid-js";
import { useTranslation } from "../i18n/context";
import type { Locale } from "../i18n/i18n";
import type {
  AgentSession,
  AgentSessionModel,
  AgentSessionReportedTotals,
} from "../lib/agent-session";
import { agentParseWarningMessageKey } from "./agent-session-format";
import {
  formatLocaleCurrencyUSD,
  formatLocaleNumber,
  formatTrajectoryDuration,
} from "./agent-trajectory-format";
import { Button } from "./button";

export interface AgentFactsPaneProps {
  session: AgentSession;
  model: AgentSessionModel;
  onOpenRecord: (recordId: string) => void;
}

const reportedItems = (
  totals: AgentSessionReportedTotals,
  locale: Locale,
  t: ReturnType<typeof useTranslation>["t"],
) => {
  const items: { label: string; value: string }[] = [];
  if (totals.costUSD !== undefined) {
    items.push({
      label: t("agent.reported.cost"),
      value: formatLocaleCurrencyUSD(totals.costUSD, locale),
    });
  }
  if (totals.linesAdded !== undefined && totals.linesRemoved !== undefined) {
    items.push({
      label: t("agent.reported.lines"),
      value: `+${formatLocaleNumber(totals.linesAdded, locale)} −${formatLocaleNumber(totals.linesRemoved, locale)}`,
    });
  }
  if (totals.apiDurationMs !== undefined) {
    items.push({
      label: t("agent.reported.apiTime"),
      value: formatTrajectoryDuration(totals.apiDurationMs, locale),
    });
  }
  if (totals.toolDurationMs !== undefined) {
    items.push({
      label: t("agent.reported.toolTime"),
      value: formatTrajectoryDuration(totals.toolDurationMs, locale),
    });
  }
  return items;
};

const MetricGrid = (
  props: JSX.HTMLAttributes<HTMLDivElement> & {
    items: { label: string; value: string | number }[];
  },
) => {
  const rest = omit(props, "items");
  return (
    <div
      class="grid grid-cols-2 gap-px overflow-hidden rounded-md border border-border bg-border"
      {...rest}
    >
      <For each={props.items} keyed={(item) => item.label}>
        {(item) => (
          <div class="flex flex-col gap-1 bg-surface-100 px-3 py-2.5">
            <span class="text-[11px] text-text-tertiary">{item().label}</span>
            <span class="font-mono text-[15px] font-semibold tabular-nums text-text-primary">
              {item().value}
            </span>
          </div>
        )}
      </For>
    </div>
  );
};

const Chip = (props: { children: JSX.Element; tone: string }) => (
  <span class={["rounded-xs px-1.5 py-0.5 font-mono text-[10.5px] font-medium", props.tone]}>
    {props.children}
  </span>
);

export const AgentFactsPane = (props: AgentFactsPaneProps) => {
  const i18n = useTranslation();
  const toolCount = createMemo(() => {
    let count = 0;
    for (const { item } of props.model.conversation) {
      if (item.role === "tool_call" || item.role === "tool_result") {
        count += 1;
      }
    }
    return count;
  });
  const metrics = createMemo(() => [
    { label: i18n.t("agent.metric.events"), value: props.model.events.length },
    { label: i18n.t("agent.metric.messages"), value: props.model.conversation.length },
    { label: i18n.t("agent.metric.turns"), value: props.model.turnCount },
    { label: i18n.t("agent.metric.tools"), value: toolCount() },
  ]);
  const totals = () => props.session.meta.reportedTotals;
  const reported = createMemo(() => {
    const currentTotals = totals();
    return currentTotals ? reportedItems(currentTotals, i18n.locale, i18n.t) : [];
  });
  const hiddenWarningCount = () =>
    Math.max(0, props.session.parseWarningCount - props.session.parseWarnings.length);
  const location = createMemo(() =>
    [props.session.meta.cwd, props.session.meta.version ? `v${props.session.meta.version}` : ""]
      .filter(Boolean)
      .join(" · "),
  );

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <div class="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-border px-3.5">
        <h2 class="m-0 text-[12px] font-semibold text-text-primary">{i18n.t("agent.overview")}</h2>
        <Chip tone="bg-success-soft text-success">{props.session.fileType}</Chip>
      </div>
      <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3.5 py-3.5">
        <Show when={props.session.meta.title}>
          {(title) => (
            <p class="m-0 break-words text-[13.5px] font-semibold leading-[20px] text-text-primary">
              {title()}
            </p>
          )}
        </Show>

        <MetricGrid items={metrics()} data-agent-metrics={metrics().length} />

        <Show when={reported().length > 0}>
          <section class="flex flex-col gap-2" aria-labelledby="agent-reported-title">
            <h3 id="agent-reported-title" class="uq-label m-0">
              {i18n.t("agent.reported", { agent: props.session.fileType })}
            </h3>
            <MetricGrid items={reported()} data-agent-reported={reported().length} />
            <Show when={totals()?.hasUnknownModelCost}>
              <p class="m-0 text-[11px] text-text-secondary">
                {i18n.t("agent.reported.unknownModelCost")}
              </p>
            </Show>
          </section>
        </Show>

        <Show when={props.session.fileName || props.session.parseWarningCount > 0}>
          <div class="flex flex-wrap items-center gap-1.5">
            <Show when={props.session.fileName}>
              {(fileName) => <Chip tone="bg-surface-200 text-text-secondary">{fileName()}</Chip>}
            </Show>
            <Show when={props.session.parseWarningCount > 0}>
              <Chip tone="bg-error-soft text-error">
                {i18n.t("agent.warnings", { count: props.session.parseWarningCount })}
              </Chip>
            </Show>
          </div>
        </Show>

        <Show when={props.session.parseWarningCount > 0}>
          <section class="flex flex-col gap-2" aria-labelledby="agent-parse-warning-title">
            <h3 id="agent-parse-warning-title" class="uq-label m-0">
              {i18n.t("agent.warning.title")}
            </h3>
            <Show when={props.session.parseWarnings.length > 0}>
              <ul class="m-0 flex list-none flex-col gap-2 p-0">
                <For
                  each={props.session.parseWarnings}
                  keyed={(warning) => `${warning.kind}:${warning.recordId}:${warning.lineNumber}`}
                >
                  {(warning) => (
                    <li class="flex flex-wrap items-center justify-between gap-2 rounded-md border border-error bg-error-soft px-2.5 py-2">
                      <span class="flex min-w-0 flex-col gap-0.5 text-[11.5px]">
                        <span class="font-medium text-error">
                          {i18n.t(agentParseWarningMessageKey[warning().kind])}
                        </span>
                        <span class="font-mono text-[11px] text-text-secondary">
                          {i18n.t("agent.line", { line: warning().lineNumber })}
                        </span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        aria-label={`${i18n.t("agent.warning.openRecord")}: ${i18n.t("agent.line", {
                          line: warning().lineNumber,
                        })}`}
                        onClick={() => props.onOpenRecord(warning().recordId)}
                      >
                        {i18n.t("agent.warning.openRecord")}
                      </Button>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
            <Show when={hiddenWarningCount() > 0}>
              <p class="m-0 text-[11px] text-text-secondary">
                {i18n.t("agent.warning.more", { count: hiddenWarningCount() })}
              </p>
            </Show>
          </section>
        </Show>

        <Show when={props.session.meta.sessionId || location()}>
          <div class="flex flex-col gap-1 border-t border-border pt-3">
            <span class="text-[11px] text-text-tertiary">{i18n.t("agent.sessionId")}</span>
            <Show when={props.session.meta.sessionId}>
              {(sessionId) => (
                <span class="break-all font-mono text-[11px] text-text-secondary">
                  {sessionId()}
                </span>
              )}
            </Show>
            <Show when={location()}>
              {(loc) => (
                <span class="break-all font-mono text-[11px] text-text-secondary">{loc()}</span>
              )}
            </Show>
          </div>
        </Show>

        <Show when={props.session.meta.model}>
          {(modelName) => (
            <div class="flex flex-col gap-1">
              <span class="text-[11px] text-text-tertiary">{i18n.t("agent.model")}</span>
              <span class="break-all font-mono text-[11px] text-text-secondary">{modelName()}</span>
            </div>
          )}
        </Show>
      </div>
    </div>
  );
};
