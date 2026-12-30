import { isFullRecord, parseJsonlRecordLine } from "@unquote/core";
import FileCodeIcon from "@phosphor-icons/core/regular/file-code.svg?solid";
import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  dynamicComponent,
  onSettled,
  untrack,
} from "solid-js";
import { useTranslation } from "../i18n/context";
import { preferredScrollBehavior } from "../lib/motion-preference";
import { createVirtualizer } from "../lib/solid-virtualizer";
import type { MessageKey } from "../i18n/i18n";
import type {
  AgentContentBlock,
  AgentConversationEntry,
  AgentDetailSelection,
  AgentSessionModel,
  AgentToolStatus,
} from "../lib/agent-session";
import { formatAgentFieldValue } from "../lib/agent-session/agent-value-format";
import { formatEventMeta, formatTimestamp, roleConfig } from "./agent-session-format";
import { Button } from "./button";

export const conversationVirtualizationThreshold = 160;

const conversationItemEstimateSize = 96;

const conversationItemGap = 24;

const emptyEntries: readonly AgentConversationEntry[] = [];

interface CachedConversationIndexes {
  indexById: ReadonlyMap<string, number>;
  turnStartById: ReadonlyMap<string, number>;
}

const conversationIndexesCache = new WeakMap<
  readonly AgentConversationEntry[],
  CachedConversationIndexes
>();

const getConversationIndexes = (entries: readonly AgentConversationEntry[]) => {
  let cached = conversationIndexesCache.get(entries);
  if (!cached) {
    const indexById = new Map<string, number>();
    const turnStartById = new Map<string, number>();
    let previousTurn: number | undefined;
    for (let index = 0; index < entries.length; index += 1) {
      const { item, event } = entries[index]!;
      indexById.set(item.id, index);
      if (event.turnIndex !== undefined && event.turnIndex !== previousTurn) {
        turnStartById.set(item.id, event.turnIndex);
        previousTurn = event.turnIndex;
      }
    }
    cached = { indexById, turnStartById };
    conversationIndexesCache.set(entries, cached);
  }
  return cached;
};

const statusLabel: Record<AgentToolStatus, MessageKey> = {
  pending: "agent.status.pending",
  completed: "agent.status.completed",
  failed: "agent.status.failed",
};

const statusTone: Record<AgentToolStatus, string> = {
  pending: "border-transparent bg-surface-200 text-text-tertiary",
  completed: "border-transparent bg-success-soft text-success",
  failed: "border-transparent bg-error-soft text-error",
};

interface ToolField {
  key: string;
  value: string;
}

// Tool arguments arrive as text that is truncated at the adapter boundary, so a
// parse failure is expected and falls back to the raw block text.
const parseToolFields = (text: string): ToolField[] | null => {
  // Only build field nodes; nested containers retain their original string values.
  const record = parseJsonlRecordLine(text, 1, { maxDepth: 1 });
  if (!isFullRecord(record)) {
    return null;
  }
  const node = record.node;
  if (node.kind !== "object" || node.rawString !== undefined || !node.children) {
    return null;
  }

  return Object.entries(node.children).map(([key, value]) => ({
    key,
    value: formatAgentFieldValue(value),
  }));
};

const ToolCard = (props: {
  block: Extract<AgentContentBlock, { type: "tool_use" | "tool_result" }>;
  title: string;
  status: AgentToolStatus;
  expanded: boolean;
  selectLabel: string;
  onToggle: () => void;
}) => {
  const i18n = useTranslation();
  const fields = createMemo(() => (props.expanded ? parseToolFields(props.block.text) : null));

  return (
    <div class="overflow-hidden rounded-md border border-border-medium bg-surface-100">
      <button
        type="button"
        data-agent-tool-card=""
        aria-label={props.selectLabel}
        aria-pressed={props.expanded ? "true" : "false"}
        class="flex w-full items-center gap-2.5 bg-surface-50 px-3.5 py-2.5 text-left hover:bg-surface-200 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
        onClick={() => props.onToggle()}
      >
        <span class="shrink-0 font-mono text-[12px] text-accent">{props.expanded ? "▾" : "▸"}</span>
        <span class="shrink-0 whitespace-nowrap font-mono text-[12px] font-semibold text-text-primary">
          {props.title}
        </span>
        <span class="min-w-0 flex-1 truncate font-mono text-[11.5px] text-text-secondary">
          {props.block.text}
        </span>
        <span
          class={`shrink-0 whitespace-nowrap rounded-xs border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${statusTone[props.status]}`}
        >
          {i18n.t(statusLabel[props.status])}
        </span>
      </button>
      <Show when={props.expanded}>
        <div class="flex flex-col gap-2.5 border-t border-border bg-surface-100 px-3.5 py-3">
          <Show
            when={fields()}
            fallback={
              <pre class="m-0 max-h-[28rem] overflow-auto whitespace-pre-wrap break-words font-mono text-[11.5px] leading-[19px] text-text-primary">
                {props.block.text}
              </pre>
            }
          >
            {(parsedFields) => (
              <For each={parsedFields()} keyed={(field) => field.key}>
                {(field) => (
                  <div class="flex min-w-0 gap-3 font-mono text-[11.5px] leading-[19px]">
                    <span class="w-[110px] shrink-0 text-code-key">{field().key}</span>
                    <span class="min-w-0 flex-1 whitespace-pre-wrap break-words text-text-primary">
                      {field().value}
                    </span>
                  </div>
                )}
              </For>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
};

const ConversationTurn = (props: {
  entry: AgentConversationEntry;
  model: AgentSessionModel;
  selected: boolean;
  expanded: boolean;
  onSelect: (itemId: string) => void;
  onOpenRecord: (recordId: string) => void;
}) => {
  const i18n = useTranslation();
  const config = createMemo(() => roleConfig(props.entry.item.role, i18n.t));
  const Icon = dynamicComponent(() => config().icon);
  const time = createMemo(() =>
    formatTimestamp(props.entry.event.timestamp, props.entry.event.timestampLabel, i18n.locale),
  );
  const selectLabel = () => `${i18n.t("agent.conversation")}: ${config().label}`;
  const toolName = createMemo(() => props.model.resolveToolName(props.entry.item));
  const toolBlock = createMemo(() => {
    const block = props.entry.item.block;
    return block?.type === "tool_use" || block?.type === "tool_result" ? block : undefined;
  });

  const toolTitle = (block: Extract<AgentContentBlock, { type: "tool_use" | "tool_result" }>) => {
    const name = toolName();
    if (block.type === "tool_use") {
      return name ?? config().label;
    }
    return name ? i18n.t("agent.toolOutput", { tool: name }) : config().label;
  };

  return (
    <article class="flex flex-col gap-2">
      <div class="flex min-w-0 items-center gap-2">
        <Show
          when={toolBlock()}
          fallback={
            <button
              type="button"
              aria-label={selectLabel()}
              aria-pressed={props.selected ? "true" : "false"}
              class="flex min-w-0 items-center gap-2 rounded-xs text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              onClick={() => props.onSelect(props.entry.item.id)}
            >
              <Icon class="size-3.5 shrink-0 text-text-tertiary" />
              <span class="shrink-0 text-[12.5px] font-semibold text-text-primary">
                {config().label}
              </span>
              <span class="min-w-0 truncate font-mono text-[10.5px] text-text-tertiary">
                {formatEventMeta(
                  props.entry.event.lineNumber,
                  time(),
                  props.entry.event.turnIndex,
                  i18n.t,
                )}
              </span>
            </button>
          }
        >
          <Icon class="size-3.5 shrink-0 text-text-tertiary" />
          <span class="shrink-0 text-[12.5px] font-semibold text-text-primary">
            {config().label}
          </span>
          <span class="min-w-0 truncate font-mono text-[10.5px] text-text-tertiary">
            {formatEventMeta(
              props.entry.event.lineNumber,
              time(),
              props.entry.event.turnIndex,
              i18n.t,
            )}
          </span>
        </Show>
        <span class="flex-1" />
        <Button
          variant="ghost"
          size="icon-xs"
          class="uq-icon-button shrink-0"
          aria-label={i18n.t("agent.openInJsonl")}
          onClick={() => props.onOpenRecord(props.entry.event.recordId)}
        >
          <FileCodeIcon class="size-3.5" />
        </Button>
      </div>
      <Show
        when={toolBlock()}
        fallback={
          <div
            class={`w-full select-text whitespace-pre-wrap break-words rounded-md border border-border bg-surface-100 px-3.5 py-2.5 text-left text-sm leading-[23px] ${
              props.selected
                ? "border-l-[3px] border-l-accent text-text-primary"
                : props.entry.item.role === "user"
                  ? "border-l-[3px] border-l-code-boolean text-text-primary"
                  : props.entry.item.role === "assistant"
                    ? "border-l-[3px] border-l-success text-text-primary"
                    : "bg-surface-50 text-text-secondary"
            }`}
            onClick={() => {
              if (!window.getSelection?.()?.toString()) {
                props.onSelect(props.entry.item.id);
              }
            }}
          >
            {props.entry.item.block?.text ?? ""}
          </div>
        }
      >
        {(block) => (
          <ToolCard
            block={block()}
            title={toolTitle(block())}
            status={props.model.resolveToolStatus(props.entry.item)}
            expanded={props.expanded}
            selectLabel={selectLabel()}
            onToggle={() => props.onSelect(props.entry.item.id)}
          />
        )}
      </Show>
    </article>
  );
};

const TurnHeader = (props: {
  turn: number;
  selected: boolean;
  onToggle: (turn: number) => void;
}) => {
  const i18n = useTranslation();
  return (
    <label class="mb-2 inline-flex items-center gap-2 border-b border-border pb-2">
      <input
        type="checkbox"
        class="size-3.5"
        checked={props.selected}
        aria-label={i18n.t("turnReport.selectTurn", { turn: props.turn })}
        onChange={() => props.onToggle(props.turn)}
      />
      <span class="text-[12px] font-semibold text-text-primary">
        {i18n.t("agent.turn", { turn: props.turn })}
      </span>
    </label>
  );
};

const ConversationEntryItem = (props: {
  entry: AgentConversationEntry;
  model: AgentSessionModel;
  turn: number | undefined;
  turnSelected: boolean;
  selected: boolean;
  expanded: boolean;
  onSelect: (entry: AgentConversationEntry) => void;
  onOpenRecord: (recordId: string) => void;
  onToggleTurn: (turn: number) => void;
}) => (
  <>
    <Show when={props.turn !== undefined}>
      <TurnHeader
        turn={props.turn ?? 0}
        selected={props.turnSelected}
        onToggle={(turn) => props.onToggleTurn(turn)}
      />
    </Show>
    <ConversationTurn
      entry={props.entry}
      model={props.model}
      selected={props.selected}
      expanded={props.expanded}
      onSelect={() => props.onSelect(props.entry)}
      onOpenRecord={(recordId) => props.onOpenRecord(recordId)}
    />
  </>
);

interface AgentConversationPaneProps {
  entries: readonly AgentConversationEntry[];
  model: AgentSessionModel;
  selectedConversationId: string | undefined;
  detailSelection: AgentDetailSelection | null;
  selectedTurns: ReadonlySet<number>;
  onSelectItem: (itemId: string) => void;
  onOpenRecord: (recordId: string) => void;
  onToggleTurn: (turn: number) => void;
  onClearTurns: () => void;
  onExportTurns: (() => void) | undefined;
}

export const AgentConversationPane = (props: AgentConversationPaneProps) => {
  const i18n = useTranslation();
  const [collapsed, setCollapsed] = createSignal<boolean>(() => {
    // Re-reading selection inputs resets collapse whenever selection changes.
    void props.selectedConversationId;
    void props.detailSelection;
    return false;
  });
  const turnBarOpen = () => props.selectedTurns.size > 0;
  // The bar stays mounted to fade out, so it keeps the last non-zero count
  // instead of showing "0 turns selected" while it leaves.
  const turnBarCount = createMemo<number>((previous) => {
    const size = props.selectedTurns.size;
    return size > 0 ? size : (previous ?? 0);
  });
  const conversationRefs = new Map<string, HTMLDivElement>();
  let scrollEl: HTMLDivElement | null = null;
  const shouldVirtualize = createMemo(
    () => props.entries.length > conversationVirtualizationThreshold,
  );
  const conversationIndexes = createMemo(() => getConversationIndexes(props.entries));
  const indexById = () => conversationIndexes().indexById;
  const turnStartById = () => conversationIndexes().turnStartById;
  const conversationVirtualizer = createVirtualizer<HTMLDivElement, HTMLDivElement>(() => {
    const entries = props.entries;
    const enabled = shouldVirtualize();
    return {
      count: entries.length,
      getScrollElement: () => scrollEl,
      estimateSize: () => conversationItemEstimateSize,
      overscan: 4,
      gap: conversationItemGap,
      getItemKey: (index) => entries[index]?.item.id ?? index,
      enabled,
    };
  });

  // Scrolling must react to selection changes only; the effect callback reads
  // the latest items/virtualizer state without tracking them, so a rebuilt
  // items array does not re-scroll to an already-selected item.
  createEffect(
    () => ({
      selectedId: props.selectedConversationId,
      selection: props.detailSelection,
    }),
    ({ selectedId }) => {
      if (!selectedId) {
        return;
      }

      if (untrack(() => shouldVirtualize())) {
        const index = untrack(() => indexById()).get(selectedId);
        if (index !== undefined) {
          conversationVirtualizer.scrollToIndex(index, { align: "center" });
        }
        return;
      }

      conversationRefs
        .get(selectedId)
        ?.scrollIntoView({ block: "center", behavior: preferredScrollBehavior() });
    },
  );

  const handleSelectEntry = (entry: AgentConversationEntry) => {
    const isSelected = entry.item.id === props.selectedConversationId;
    const isExpanded = isSelected && !collapsed();
    const block = entry.item.block;
    if (isExpanded && (block?.type === "tool_use" || block?.type === "tool_result")) {
      setCollapsed(true);
    } else {
      setCollapsed(false);
      props.onSelectItem(entry.item.id);
    }
  };

  return (
    <div class="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={(el) => {
          scrollEl = el;
        }}
        data-scroll-inset=""
        class="min-h-0 flex-1 overflow-y-auto"
      >
        <div
          role={props.entries.length === 0 ? undefined : "list"}
          aria-label={props.entries.length === 0 ? undefined : i18n.t("agent.conversation")}
          data-bottom-inset=""
          class="mx-auto flex w-full max-w-[780px] flex-col px-6 pb-16 pt-8"
        >
          <Switch
            fallback={
              <div role="presentation" class="flex flex-col gap-6">
                <For
                  each={shouldVirtualize() ? emptyEntries : props.entries}
                  keyed={(entry) => entry.item.id}
                >
                  {(entry) => {
                    const turn = createMemo(() => turnStartById().get(entry().item.id));
                    let itemEl: HTMLDivElement | undefined;
                    let registeredId: string | undefined;
                    onSettled(() => () => {
                      if (
                        registeredId !== undefined &&
                        itemEl &&
                        conversationRefs.get(registeredId) === itemEl
                      ) {
                        conversationRefs.delete(registeredId);
                      }
                    });
                    return (
                      <div
                        role="listitem"
                        aria-current={
                          props.selectedConversationId === entry().item.id ? "true" : undefined
                        }
                        ref={(node) => {
                          itemEl = node;
                          registeredId = untrack(() => entry().item.id);
                          conversationRefs.set(registeredId, node);
                        }}
                      >
                        <ConversationEntryItem
                          entry={entry()}
                          model={props.model}
                          turn={turn()}
                          turnSelected={
                            turn() !== undefined && props.selectedTurns.has(turn() ?? 0)
                          }
                          selected={entry().item.id === props.selectedConversationId}
                          expanded={
                            entry().item.id === props.selectedConversationId && !collapsed()
                          }
                          onSelect={handleSelectEntry}
                          onOpenRecord={(recordId) => props.onOpenRecord(recordId)}
                          onToggleTurn={(turnIndex) => props.onToggleTurn(turnIndex)}
                        />
                      </div>
                    );
                  }}
                </For>
              </div>
            }
          >
            <Match when={props.entries.length === 0}>
              <p class="m-0 rounded-md border border-dashed border-border px-3 py-6 text-center text-[12px] text-text-tertiary">
                {i18n.t("agent.noConversation")}
              </p>
            </Match>
            <Match when={shouldVirtualize()}>
              <div
                role="presentation"
                class="relative w-full"
                style={{ height: `${conversationVirtualizer.getTotalSize()}px` }}
              >
                <For each={conversationVirtualizer.getVirtualItems()}>
                  {(virtualItem) => {
                    const entry = createMemo(() => props.entries[virtualItem.index]);
                    return (
                      <Show when={entry()}>
                        {(resolvedEntry) => {
                          const turn = createMemo(() =>
                            turnStartById().get(resolvedEntry().item.id),
                          );
                          let rowEl: HTMLDivElement | undefined;
                          createEffect(
                            () => virtualItem.index,
                            () => {
                              if (rowEl) {
                                conversationVirtualizer.measureElement(rowEl);
                              }
                              return () => conversationVirtualizer.measureElement(null);
                            },
                          );
                          return (
                            <div
                              role="listitem"
                              aria-current={
                                props.selectedConversationId === resolvedEntry().item.id
                                  ? "true"
                                  : undefined
                              }
                              aria-setsize={props.entries.length}
                              aria-posinset={virtualItem.index + 1}
                              ref={(el) => {
                                rowEl = el;
                              }}
                              data-index={virtualItem.index}
                              class="absolute left-0 top-0 w-full"
                              style={{ transform: `translateY(${virtualItem.start}px)` }}
                            >
                              <ConversationEntryItem
                                entry={resolvedEntry()}
                                model={props.model}
                                turn={turn()}
                                turnSelected={
                                  turn() !== undefined && props.selectedTurns.has(turn() ?? 0)
                                }
                                selected={resolvedEntry().item.id === props.selectedConversationId}
                                expanded={
                                  resolvedEntry().item.id === props.selectedConversationId &&
                                  !collapsed()
                                }
                                onSelect={handleSelectEntry}
                                onOpenRecord={(recordId) => props.onOpenRecord(recordId)}
                                onToggleTurn={(turnIndex) => props.onToggleTurn(turnIndex)}
                              />
                            </div>
                          );
                        }}
                      </Show>
                    );
                  }}
                </For>
              </div>
            </Match>
          </Switch>
        </div>
      </div>
      <div
        inert={!turnBarOpen()}
        data-open={turnBarOpen() ? "" : undefined}
        class="uq-floating-bar absolute bottom-3 left-1/2 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-xl border border-border-medium bg-surface-100 py-1.5 pl-3 pr-1.5 shadow-[var(--shadow-panel)]"
      >
        <span class="min-w-0 truncate text-[12px] text-text-secondary">
          {i18n.t("turnReport.selected", { count: turnBarCount() })}
        </span>
        <Button variant="ghost" size="sm" class="shrink-0" onClick={() => props.onClearTurns()}>
          {i18n.t("turnReport.clear")}
        </Button>
        <Button
          size="sm"
          class="shrink-0"
          disabled={!props.onExportTurns}
          onClick={() => props.onExportTurns?.()}
        >
          {i18n.t("turnReport.export")}
        </Button>
      </div>
    </div>
  );
};
