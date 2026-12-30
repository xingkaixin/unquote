import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { createSignal, flush, type ComponentProps } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { JsonlRecord } from "@unquote/core";
import { AgentTrajectoryView } from "../src/components/agent-trajectory-view";
import { trajectoryLedgerVirtualizationThreshold } from "../src/components/agent-trajectory-ledger";
import { useTrajectoryFilters } from "../src/hooks/use-trajectory-filters";
import { I18nProvider } from "../src/i18n/context";
import type { AgentCanonicalSelection } from "../src/lib/agent-session/session-types";
import type {
  AgentSessionDetail,
  AgentSessionModel,
  AgentTimelineEvent,
  AgentTrajectoryItem,
  AgentTrajectoryModel,
  AgentTrajectoryTurn,
  AgentTrajectoryWarning,
} from "../src/lib/agent-session";

interface ItemOptions {
  readonly kind?: AgentTrajectoryItem["kind"];
  readonly status?: AgentTrajectoryItem["status"];
  readonly recordId?: string;
  readonly eventId?: string;
  readonly lineNumber?: number;
  readonly timestamp?: number;
  readonly startedAt?: number;
  readonly endedAt?: number;
  readonly toolName?: string;
  readonly callId?: string;
  readonly callSelection?: AgentCanonicalSelection;
  readonly resultSelection?: AgentCanonicalSelection;
  readonly completionSelection?: AgentCanonicalSelection;
  readonly retryAttempt?: number;
  readonly maxRetries?: number;
  readonly retryInMs?: number;
}

const eventSelection = (id: string, recordId = `record-${id}`): AgentCanonicalSelection => ({
  kind: "event",
  id,
  recordId,
});

const itemFor = (id: string, options: ItemOptions = {}): AgentTrajectoryItem => {
  const recordId = options.recordId ?? `record-${id}`;
  const eventId = options.eventId ?? `event-${id}`;
  const kind = options.kind ?? "assistant";
  const status = options.status ?? "completed";

  // SAFETY: Each test chooses the item kind and status; this fixture supplies their shared presentation fields.
  return {
    id,
    kind,
    status,
    recordId,
    lineNumber: options.lineNumber ?? 1,
    selection: eventSelection(eventId, recordId),
    ...(options.timestamp === undefined ? {} : { timestamp: options.timestamp }),
    ...(options.startedAt === undefined ? {} : { startedAt: options.startedAt }),
    ...(options.endedAt === undefined ? {} : { endedAt: options.endedAt }),
    ...(options.toolName === undefined ? {} : { toolName: options.toolName }),
    ...(options.callId === undefined ? {} : { callId: options.callId }),
    ...(options.callSelection === undefined ? {} : { callSelection: options.callSelection }),
    ...(options.resultSelection === undefined ? {} : { resultSelection: options.resultSelection }),
    ...(options.completionSelection === undefined
      ? {}
      : { completionSelection: options.completionSelection }),
    ...(options.retryAttempt === undefined ? {} : { retryAttempt: options.retryAttempt }),
    ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
    ...(options.retryInMs === undefined ? {} : { retryInMs: options.retryInMs }),
  } as AgentTrajectoryItem;
};

const eventFor = (item: AgentTrajectoryItem, preview = item.id): AgentTimelineEvent => ({
  id: item.selection.kind === "record" ? `event-${item.id}` : item.selection.id,
  recordId: item.recordId,
  lineNumber: item.lineNumber,
  category: item.kind === "tool" ? "tool" : "assistant",
  kind: "event",
  label: `${item.id} label`,
  preview,
  conversationItems: [],
  ...(item.timestamp === undefined ? {} : { timestamp: item.timestamp }),
});

type TrajectoryTurnInput = AgentTrajectoryTurn & {
  readonly sourceItems?: readonly AgentTrajectoryItem[];
};

const turnFor = (
  id: string,
  items: readonly AgentTrajectoryItem[],
  options: {
    readonly durationMs?: number;
    readonly startedAt?: number;
    readonly endedAt?: number;
    readonly turnIndex?: number;
  } = {},
): TrajectoryTurnInput => ({
  id,
  status: "completed",
  sourceItems: items,
  ...(options.durationMs === undefined ? {} : { durationMs: options.durationMs }),
  ...(options.startedAt === undefined ? {} : { startedAt: options.startedAt }),
  ...(options.endedAt === undefined ? {} : { endedAt: options.endedAt }),
  ...(options.turnIndex === undefined ? {} : { turnIndex: options.turnIndex }),
});

const modelFor = (
  items: readonly AgentTrajectoryItem[],
  options: {
    readonly events?: readonly AgentTimelineEvent[];
    readonly turns?: readonly TrajectoryTurnInput[];
    readonly warnings?: readonly AgentTrajectoryWarning[];
    readonly tokenUsage?: AgentTrajectoryModel["stats"]["tokenUsage"];
  } = {},
): AgentSessionModel => {
  const events = options.events ?? items.map((item) => eventFor(item));
  const eventsById = new Map(events.map((event) => [event.id, event]));
  const eventsByRecordId = new Map(events.map((event) => [event.recordId, event]));
  const turnInputs = options.turns ?? [turnFor("turn-1", items, { turnIndex: 1 })];
  const turnIdByItem = new Map<AgentTrajectoryItem, string>();
  const turns = turnInputs.map(({ sourceItems, ...turn }) => {
    for (const item of sourceItems ?? []) {
      turnIdByItem.set(item, turn.id);
    }
    return turn;
  });
  const canonicalItems = items.map((item) => {
    const turnId = turnIdByItem.get(item);
    return turnId === undefined ? item : { ...item, turnId };
  });
  const itemsById = new Map(canonicalItems.map((item) => [item.id, item]));
  const trajectory: AgentTrajectoryModel = {
    items: canonicalItems,
    turns,
    warnings: options.warnings ?? [],
    stats: {
      tokenUsage: options.tokenUsage ?? {},
    },
  };
  const detailFor = (selection: AgentCanonicalSelection): AgentSessionDetail | null => {
    const event =
      selection.kind === "record"
        ? eventsByRecordId.get(selection.recordId)
        : eventsById.get(selection.id);
    return event ? { event, recordId: event.recordId } : null;
  };

  return {
    events,
    conversation: [],
    integrityIssues: [],
    turnCount: turns.length,
    trajectory,
    resolveDetail: (selection) => {
      if (!selection) {
        const event = events[0];
        return event ? { event, recordId: event.recordId } : null;
      }
      if (selection.kind === "trajectory") {
        const item = itemsById.get(selection.id);
        return item ? detailFor(item.selection) : null;
      }
      return detailFor(selection);
    },
    selectEvent: (id) => {
      const event = eventsById.get(id);
      return event ? eventSelection(event.id, event.recordId) : null;
    },
    selectConversation: () => null,
    selectTrajectory: (id) => {
      const item = itemsById.get(id);
      return item ? { kind: "trajectory", id: item.id, recordId: item.recordId } : null;
    },
    resolveToolStatus: () => "pending",
    resolveToolName: () => undefined,
    resolveToolLines: () => ({}),
  };
};

const deepFreeze = <T,>(value: T): T => {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  Object.freeze(value);
  for (const child of Object.values(value)) {
    deepFreeze(child);
  }
  return value;
};

const itemButton = (token: number) => {
  const item = document.querySelector(`[data-trajectory-item-token="${token}"]`);
  if (!item) {
    throw new Error(`Missing trajectory item token ${token}`);
  }
  const button = item instanceof HTMLButtonElement ? item : item.querySelector("button");
  if (!button) {
    throw new Error(`Missing trajectory button token ${token}`);
  }
  return button;
};

type HarnessProps = Omit<ComponentProps<typeof AgentTrajectoryView>, "filters">;

const TrajectoryViewHarness = (props: HarnessProps) => {
  const filters = useTrajectoryFilters(() => 1);
  return <AgentTrajectoryView {...props} filters={filters} />;
};

const renderView = (overrides: Partial<HarnessProps> = {}) => {
  const callbacks = {
    onDetailSelectionChange: vi.fn(),
    onOpenRecord: vi.fn(),
  };
  const props: HarnessProps = {
    model: modelFor([itemFor("default", { timestamp: 10 })]),
    resolveRecordById: () => null,
    requestFullRecordById: vi.fn(),
    isDesktop: true,
    detailSelection: null,
    onDetailSelectionChange: callbacks.onDetailSelectionChange,
    onOpenRecord: callbacks.onOpenRecord,
    ...overrides,
  };
  const [model, setModel] = createSignal(props.model);
  const [resolveRecordById, setResolveRecordById] = createSignal(() => props.resolveRecordById);
  const [requestFullRecordById, setRequestFullRecordById] = createSignal(
    () => props.requestFullRecordById,
  );
  const [isDesktop, setIsDesktop] = createSignal(props.isDesktop);
  const [isCompact, setIsCompact] = createSignal(props.isCompact);
  const [detailSelection, setDetailSelection] = createSignal(props.detailSelection);
  const [onDetailSelectionChange, setOnDetailSelectionChange] = createSignal(
    () => props.onDetailSelectionChange,
  );
  const [onOpenRecord, setOnOpenRecord] = createSignal(() => props.onOpenRecord);
  const view = render(() => (
    <I18nProvider>
      <TrajectoryViewHarness
        model={model()}
        resolveRecordById={resolveRecordById()}
        requestFullRecordById={requestFullRecordById()}
        isDesktop={isDesktop()}
        isCompact={isCompact()}
        detailSelection={detailSelection()}
        onDetailSelectionChange={onDetailSelectionChange()}
        onOpenRecord={onOpenRecord()}
      />
    </I18nProvider>
  ));
  flush();

  return {
    ...view,
    callbacks,
    props,
    rerenderView: (nextProps: Partial<HarnessProps>) => {
      const mergedProps = { ...props, ...nextProps };
      setModel(mergedProps.model);
      setResolveRecordById(() => mergedProps.resolveRecordById);
      setRequestFullRecordById(() => mergedProps.requestFullRecordById);
      setIsDesktop(mergedProps.isDesktop);
      setIsCompact(mergedProps.isCompact);
      setDetailSelection(mergedProps.detailSelection);
      setOnDetailSelectionChange(() => mergedProps.onDetailSelectionChange);
      setOnOpenRecord(() => mergedProps.onOpenRecord);
      flush();
      return mergedProps;
    },
  };
};

afterEach(cleanup);

describe("AgentTrajectoryView", () => {
  it("bounds the inline raw JSON display for a large Record", () => {
    const item = itemFor("large-raw", { recordId: "record-large" });
    const model = modelFor([item]);
    const selected = model.selectTrajectory(item.id);
    const record: JsonlRecord = {
      id: item.recordId,
      lineNumber: 1,
      summary: "large",
      status: "full",
      node: {
        kind: "object",
        children: { payload: { kind: "string", value: "x".repeat(50_000) } },
      },
    };

    renderView({ model, resolveRecordById: () => record, detailSelection: selected });

    const raw = document.querySelector("[data-trajectory-raw] pre");
    expect(raw?.textContent).toHaveLength(20_000);
    expect(
      screen.getByText("Truncated preview; open the Record for the full content."),
    ).toBeInTheDocument();
  });

  it("requests the selected Preview Record by id", () => {
    const item = itemFor("preview", { recordId: "record-preview" });
    const model = modelFor([item]);
    const selected = model.selectTrajectory(item.id);
    const requestFullRecordById = vi.fn();
    const record: JsonlRecord = {
      id: item.recordId,
      lineNumber: 1,
      summary: "preview",
      status: "preview",
      node: { kind: "object", childCount: 1, preview: true },
    };

    renderView({
      model,
      resolveRecordById: () => record,
      requestFullRecordById,
      detailSelection: selected,
    });

    expect(requestFullRecordById).toHaveBeenCalledWith(record.id);
  });

  it("requests both Preview Records for a selected tool item", () => {
    const callSelection = eventSelection("call", "record-call");
    const resultSelection = eventSelection("result", "record-result");
    const item = itemFor("tool-preview", {
      kind: "tool",
      recordId: callSelection.recordId,
      callSelection,
      resultSelection,
    });
    const model = modelFor([item]);
    const selected = model.selectTrajectory(item.id);
    const requestFullRecordById = vi.fn();
    const records: Record<string, JsonlRecord> = Object.fromEntries(
      [callSelection.recordId, resultSelection.recordId].map((recordId, index) => [
        recordId,
        {
          id: recordId,
          lineNumber: index + 1,
          summary: "preview",
          status: "preview",
          node: { kind: "object", childCount: 1, preview: true },
        },
      ]),
    );

    renderView({
      model,
      resolveRecordById: (recordId) => records[recordId] ?? null,
      requestFullRecordById,
      detailSelection: selected,
    });

    expect(requestFullRecordById).toHaveBeenCalledTimes(2);
    expect(requestFullRecordById).toHaveBeenNthCalledWith(1, callSelection.recordId);
    expect(requestFullRecordById).toHaveBeenNthCalledWith(2, resultSelection.recordId);
    expect(screen.getByRole("heading", { name: "Call input" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Result output" })).toBeInTheDocument();
  });

  it("builds its presentation once for a stable model", () => {
    const sourceModel = modelFor([
      itemFor("first", { timestamp: 10 }),
      itemFor("second", { timestamp: 20 }),
    ]);
    const resolveDetail = vi.fn(sourceModel.resolveDetail);
    const model = { ...sourceModel, resolveDetail };
    const { callbacks, rerenderView } = renderView({ model });

    expect(resolveDetail).toHaveBeenCalledTimes(2);

    rerenderView({
      detailSelection: { kind: "trajectory", id: "first", recordId: "record-first" },
      onDetailSelectionChange: callbacks.onDetailSelectionChange,
    });

    expect(resolveDetail).toHaveBeenCalledTimes(2);
  });

  it("shows all six summary facts and marks an unknown duration as missing", () => {
    const items = [
      itemFor("assistant", { timestamp: 10 }),
      itemFor("failed-tool", { kind: "tool", status: "failed", timestamp: 20 }),
    ];
    const model = modelFor(items, {
      turns: [turnFor("turn-1", items, { turnIndex: 1 })],
      tokenUsage: { inputTokens: 13, outputTokens: 8 },
    });

    renderView({ model });

    const summary = document.querySelector("[data-trajectory-summary]");
    expect(summary).toHaveTextContent("Turns");
    expect(summary).toHaveTextContent("Events");
    expect(summary).toHaveTextContent("Tools");
    expect(summary).toHaveTextContent("Failures");
    expect(summary).toHaveTextContent("Duration");
    expect(summary).toHaveTextContent("Tokens");
    expect(summary).toHaveTextContent("Input");
    expect(summary).toHaveTextContent("Output");
    expect(summary).toHaveTextContent("—");
    expect(summary).not.toHaveTextContent("Cache read");
    expect(summary).not.toHaveTextContent("Cache write");
  });

  it("shows cache and reasoning token components when the session reports them", () => {
    const items = [itemFor("assistant", { timestamp: 10 })];
    const model = modelFor(items, {
      turns: [turnFor("turn-1", items, { turnIndex: 1 })],
      tokenUsage: {
        inputTokens: 13,
        outputTokens: 8,
        cacheReadInputTokens: 400,
        cacheCreationInputTokens: 50,
        reasoningOutputTokens: 6,
      },
    });

    renderView({ model });

    const summary = document.querySelector("[data-trajectory-summary]");
    expect(summary).toHaveTextContent("Cache read 400");
    expect(summary).toHaveTextContent("Cache write 50");
    expect(summary).toHaveTextContent("Reasoning 6");
  });

  it("shows the total warning count and opens an unattached warning Record without an item", async () => {
    const user = userEvent.setup();
    const selection: AgentCanonicalSelection = {
      kind: "event",
      id: "warning-terminal",
      recordId: "record-warning-terminal",
    };
    const warning: AgentTrajectoryWarning = {
      kind: "unattached-token-usage",
      recordId: selection.recordId,
      lineNumber: 77,
      selection,
    };
    const { callbacks } = renderView({ model: modelFor([], { turns: [], warnings: [warning] }) });

    const summary = document.querySelector("[data-trajectory-summary]");
    expect(summary).toHaveTextContent("Warnings");
    expect(summary).toHaveTextContent("1");
    expect(screen.getByText("Unattached token usage · 1 · Line 77")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open Record: Line 77" }));

    expect(callbacks.onOpenRecord).toHaveBeenCalledWith(selection, selection.recordId);
  });

  it("keeps the selected trajectory token when opening an unattached warning Record", async () => {
    const user = userEvent.setup();
    const selectedItem = itemFor("item-7", { timestamp: 10 });
    const warningSelection: AgentCanonicalSelection = {
      kind: "event",
      id: "warning-terminal",
      recordId: "record-warning-terminal",
    };
    const warning: AgentTrajectoryWarning = {
      kind: "unattached-token-usage",
      recordId: warningSelection.recordId,
      lineNumber: 77,
      selection: warningSelection,
    };
    const model = modelFor([selectedItem], { warnings: [warning] });
    const selected = model.selectTrajectory(selectedItem.id);
    if (!selected || selected.kind !== "trajectory") {
      throw new Error("Expected trajectory selection");
    }
    const { callbacks } = renderView({ model, detailSelection: selected });

    await user.click(screen.getByRole("button", { name: "Open Record: Line 77" }));

    expect(callbacks.onOpenRecord).toHaveBeenCalledWith(selected, warningSelection.recordId);
  });

  it("falls back to the warning selection when the selected trajectory token is stale", async () => {
    const user = userEvent.setup();
    const warningSelection: AgentCanonicalSelection = {
      kind: "event",
      id: "warning-terminal",
      recordId: "record-warning-terminal",
    };
    const warning: AgentTrajectoryWarning = {
      kind: "unattached-token-usage",
      recordId: warningSelection.recordId,
      lineNumber: 77,
      selection: warningSelection,
    };
    const { callbacks } = renderView({
      model: modelFor([itemFor("item-7", { timestamp: 10 })], { warnings: [warning] }),
      detailSelection: {
        kind: "trajectory",
        id: "missing-item",
        recordId: "record-missing-item",
      },
    });

    await user.click(screen.getByRole("button", { name: "Open Record: Line 77" }));

    expect(callbacks.onOpenRecord).toHaveBeenCalledWith(
      warningSelection,
      warningSelection.recordId,
    );
  });

  it("falls back to the warning selection when the selected item no longer resolves", async () => {
    const user = userEvent.setup();
    const selectedItem = itemFor("item-7", { timestamp: 10 });
    const warningSelection: AgentCanonicalSelection = {
      kind: "event",
      id: "warning-terminal",
      recordId: "record-warning-terminal",
    };
    const warning: AgentTrajectoryWarning = {
      kind: "unattached-token-usage",
      recordId: warningSelection.recordId,
      lineNumber: 77,
      selection: warningSelection,
    };
    const sourceModel = modelFor([selectedItem], { warnings: [warning] });
    const model: AgentSessionModel = {
      ...sourceModel,
      selectTrajectory: () => null,
    };
    const { callbacks } = renderView({
      model,
      detailSelection: {
        kind: "trajectory",
        id: selectedItem.id,
        recordId: selectedItem.recordId,
      },
    });

    await user.click(screen.getByRole("button", { name: "Open Record: Line 77" }));

    expect(callbacks.onOpenRecord).toHaveBeenCalledWith(
      warningSelection,
      warningSelection.recordId,
    );
  });

  it("intersects query, kind, and time filters while retaining untimed items, then clears them", async () => {
    const user = userEvent.setup();
    const items = [
      itemFor("tool-hit", {
        kind: "tool",
        timestamp: 20,
        toolName: "needle-hit",
      }),
      itemFor("tool-outside", {
        kind: "tool",
        timestamp: 40,
        toolName: "needle-outside",
      }),
      itemFor("tool-untimed", { kind: "tool", toolName: "needle-untimed" }),
      itemFor("assistant-hit", { timestamp: 20 }),
    ];
    renderView({ model: modelFor(items) });

    await user.type(screen.getByLabelText("Search trajectory"), "needle");
    await user.selectOptions(screen.getByLabelText("Kind"), "tool");
    fireEvent.change(screen.getByLabelText("Range start"), { target: { value: "0" } });
    flush();
    fireEvent.change(screen.getByLabelText("Range end"), { target: { value: "5" } });
    flush();

    await waitFor(() => {
      expect(screen.getByText("2 of 4 visible")).toBeInTheDocument();
    });
    expect(itemButton(0)).toBeInTheDocument();
    expect(itemButton(2)).toBeInTheDocument();
    expect(document.querySelector('[data-trajectory-item-token="1"]')).toBeNull();
    expect(document.querySelector('[data-trajectory-item-token="3"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(screen.getByText("4 of 4 visible")).toBeInTheDocument();
    });
    expect(itemButton(1)).toBeInTheDocument();
    expect(itemButton(3)).toBeInTheDocument();
  });

  it("filters by status and clears it with the other filters", async () => {
    const user = userEvent.setup();
    const items = [
      itemFor("tool-ok", { kind: "tool", status: "completed", timestamp: 10 }),
      itemFor("tool-broken", { kind: "tool", status: "failed", timestamp: 20 }),
      itemFor("assistant-note", { timestamp: 30 }),
    ];
    renderView({ model: modelFor(items) });

    await user.selectOptions(screen.getByLabelText("Status"), "failed");

    await waitFor(() => {
      expect(screen.getByText("1 of 3 visible")).toBeInTheDocument();
    });
    expect(itemButton(1)).toBeInTheDocument();
    expect(document.querySelector('[data-trajectory-item-token="0"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(screen.getByText("3 of 3 visible")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Status")).toHaveValue("all");
  });

  it("drills into failed items from the failures metric card", async () => {
    const user = userEvent.setup();
    const items = [
      itemFor("tool-ok", { kind: "tool", status: "completed", timestamp: 10 }),
      itemFor("tool-broken", { kind: "tool", status: "failed", timestamp: 20 }),
    ];
    renderView({ model: modelFor(items) });

    await user.click(screen.getByRole("button", { name: "Show only failed items" }));

    await waitFor(() => {
      expect(screen.getByText("1 of 2 visible")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Status")).toHaveValue("failed");
  });

  it("summarizes tools by name and filters the ledger to a clicked tool", async () => {
    const user = userEvent.setup();
    const items = [
      itemFor("bash-ok", { kind: "tool", status: "completed", timestamp: 10, toolName: "Bash" }),
      itemFor("bash-broken", { kind: "tool", status: "failed", timestamp: 20, toolName: "Bash" }),
      itemFor("read", { kind: "tool", status: "completed", timestamp: 30, toolName: "Read" }),
      itemFor("assistant-note", { timestamp: 40 }),
    ];
    renderView({ model: modelFor(items) });

    const table = screen.getByRole("table", { name: "Per-tool breakdown" });
    const bashRow = screen.getByRole("row", { name: /^Bash/ });
    expect(table).toContainElement(bashRow);
    expect(bashRow).toHaveTextContent("Bash21");

    await user.click(screen.getByRole("button", { name: "Bash" }));

    await waitFor(() => {
      expect(screen.getByText("2 of 4 visible")).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Bash" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Tool")).toHaveValue("Bash");
    expect(document.querySelector('[data-trajectory-item-token="2"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(screen.getByText("4 of 4 visible")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Tool")).toHaveValue("");
  });

  it("shows API errors as retry warnings on their turn and opens their Record", async () => {
    const user = userEvent.setup();
    const apiError = itemFor("api-error", {
      kind: "api-error",
      status: "failed",
      recordId: "record-api",
      timestamp: 10,
      retryAttempt: 2,
      maxRetries: 10,
      retryInMs: 1_500,
    });
    const assistant = itemFor("assistant", { timestamp: 20 });
    const model = modelFor([apiError, assistant], {
      events: [eventFor(apiError, "Socket closed"), eventFor(assistant)],
    });
    const selected = model.selectTrajectory(apiError.id);
    const { callbacks } = renderView({ model, detailSelection: selected });

    expect(document.querySelector("[data-trajectory-turn-api-errors]")).toHaveTextContent(
      "API errors: 1",
    );
    expect(itemButton(0)).toHaveTextContent("API error");
    expect(itemButton(0)).toHaveTextContent("Retry 2 of 10");
    expect(itemButton(0)).toHaveTextContent("Socket closed");
    const detail = document.querySelector('[data-trajectory-detail-item-token="0"]');
    expect(detail).toHaveTextContent("Retry2 of 10");
    expect(detail).toHaveTextContent("Retry delay1.5s");
    expect(
      screen.queryByRole("button", { name: "Show only failed items" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Open Record" }));

    expect(callbacks.onOpenRecord).toHaveBeenCalledWith(selected, "record-api");
  });

  it("keeps the failures card inert when nothing failed", () => {
    renderView({
      model: modelFor([itemFor("tool-ok", { kind: "tool", status: "completed", timestamp: 10 })]),
    });

    expect(
      screen.queryByRole("button", { name: "Show only failed items" }),
    ).not.toBeInTheDocument();
  });

  it("lists, filters, and selects system activity", async () => {
    const user = userEvent.setup();
    const system = itemFor("system-activity", { kind: "system", timestamp: 10 });
    const assistant = itemFor("assistant-activity", { kind: "assistant", timestamp: 20 });
    const { callbacks } = renderView({ model: modelFor([system, assistant]) });

    expect(screen.getByRole("option", { name: "System" })).toHaveValue("system");

    await user.selectOptions(screen.getByLabelText("Kind"), "system");

    expect(screen.getByText("1 of 2 visible")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "System: system-activity" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Assistant: assistant-activity" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "System: system-activity" }));

    expect(callbacks.onDetailSelectionChange).toHaveBeenCalledWith({
      kind: "trajectory",
      id: system.id,
      recordId: system.recordId,
    });
  });

  it("enables clear when only a time range is active", async () => {
    const user = userEvent.setup();
    renderView({
      model: modelFor([itemFor("early", { timestamp: 10 }), itemFor("late", { timestamp: 20 })]),
    });

    fireEvent.change(screen.getByLabelText("Range start"), { target: { value: "10" } });
    flush();

    const clearButton = screen.getByRole("button", { name: "Clear filters" });
    expect(clearButton).toBeEnabled();

    await user.click(clearButton);

    expect(screen.getByLabelText("Range start")).toHaveValue("0");
  });

  it("ignores a kind value outside the closed filter set", async () => {
    const user = userEvent.setup();
    renderView({
      model: modelFor([
        itemFor("tool", { kind: "tool", timestamp: 10 }),
        itemFor("assistant", { timestamp: 20 }),
      ]),
    });

    const kindSelect = screen.getByLabelText("Kind");
    await user.selectOptions(kindSelect, "tool");
    const invalidOption = document.createElement("option");
    invalidOption.value = "unexpected";
    kindSelect.append(invalidOption);
    fireEvent.change(kindSelect, { target: { value: "unexpected" } });
    flush();

    await waitFor(() => {
      expect(kindSelect).toHaveValue("tool");
    });
    expect(itemButton(0)).toBeInTheDocument();
    expect(document.querySelector('[data-trajectory-item-token="1"]')).toBeNull();
  });

  it("retains a hidden trajectory token and restores the selected row after clearing filters", async () => {
    const user = userEvent.setup();
    const selectedItem = itemFor("selected", { timestamp: 10 });
    const otherItem = itemFor("other", { timestamp: 20 });
    const model = modelFor([selectedItem, otherItem]);
    const selected = model.selectTrajectory(selectedItem.id);
    if (!selected || selected.kind !== "trajectory") {
      throw new Error("Expected trajectory selection");
    }
    const { callbacks } = renderView({ model, detailSelection: selected });

    await user.type(screen.getByLabelText("Search trajectory"), "other");

    await waitFor(() => {
      expect(document.querySelector('[data-trajectory-item-token="0"]')).toBeNull();
    });
    expect(callbacks.onDetailSelectionChange).not.toHaveBeenCalled();
    expect(screen.getByText("selected")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));

    await waitFor(() => {
      expect(itemButton(0)).toHaveAttribute("aria-current", "true");
    });
  });

  it("uses each exact trajectory token when one event produces multiple evidence items", () => {
    const first = itemFor("evidence-1", {
      eventId: "event-shared",
      recordId: "record-shared",
      timestamp: 10,
    });
    const second = itemFor("evidence-2", {
      eventId: "event-shared",
      recordId: "record-shared",
      timestamp: 20,
    });
    const { callbacks } = renderView({ model: modelFor([first, second]) });

    const firstButton = itemButton(0);
    const secondButton = itemButton(1);
    expect(firstButton).toHaveAttribute("data-trajectory-item-token", "0");
    expect(secondButton).toHaveAttribute("data-trajectory-item-token", "1");

    fireEvent.click(firstButton);
    fireEvent.click(secondButton);

    expect(callbacks.onDetailSelectionChange).toHaveBeenNthCalledWith(1, {
      kind: "trajectory",
      id: first.id,
      recordId: "record-shared",
    });
    expect(callbacks.onDetailSelectionChange).toHaveBeenNthCalledWith(2, {
      kind: "trajectory",
      id: second.id,
      recordId: "record-shared",
    });
  });

  it("keeps ordinal tokens stable across filters when source item identities repeat", async () => {
    const user = userEvent.setup();
    const opaqueId = `opaque-${"x".repeat(64 * 1024)}`;
    const first = itemFor(opaqueId, {
      kind: "tool",
      recordId: "record-opaque",
      timestamp: 10,
    });
    const second = itemFor(opaqueId, {
      kind: "assistant",
      recordId: "record-opaque",
      timestamp: 20,
    });
    const { callbacks } = renderView({ model: modelFor([first, second]) });

    expect(itemButton(0)).toHaveAttribute("data-trajectory-item-token", "0");
    expect(itemButton(1)).toHaveAttribute("data-trajectory-item-token", "1");

    fireEvent.click(itemButton(0));
    fireEvent.click(itemButton(1));
    expect(callbacks.onDetailSelectionChange).toHaveBeenNthCalledWith(1, {
      kind: "trajectory",
      id: opaqueId,
      recordId: "record-opaque",
    });
    expect(callbacks.onDetailSelectionChange).toHaveBeenNthCalledWith(2, {
      kind: "trajectory",
      id: opaqueId,
      recordId: "record-opaque",
    });

    await user.selectOptions(screen.getByLabelText("Kind"), "tool");
    expect(itemButton(0)).toBeInTheDocument();
    expect(document.querySelector('[data-trajectory-item-token="1"]')).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(itemButton(0)).toHaveAttribute("data-trajectory-item-token", "0");
    expect(itemButton(1)).toHaveAttribute("data-trajectory-item-token", "1");
    expect(document.querySelector("[data-trajectory-ready]")?.innerHTML).not.toContain(opaqueId);
  });

  it("opens each tool endpoint with the selected trajectory token and endpoint record", async () => {
    const user = userEvent.setup();
    const tool = itemFor("tool-triple", {
      kind: "tool",
      recordId: "record-primary",
      eventId: "event-primary",
      toolName: "shell",
      callSelection: { kind: "conversation", id: "call", recordId: "record-call" },
      resultSelection: { kind: "conversation", id: "result", recordId: "record-result" },
      completionSelection: { kind: "event", id: "completion", recordId: "record-completion" },
    });
    const model = modelFor([tool]);
    const selected = model.selectTrajectory(tool.id);
    if (!selected || selected.kind !== "trajectory") {
      throw new Error("Expected trajectory selection");
    }
    const staleSelection = { ...selected, recordId: "record-stale" };
    const { callbacks } = renderView({ model, detailSelection: staleSelection });

    await user.click(screen.getByRole("button", { name: "Open call Record" }));
    await user.click(screen.getByRole("button", { name: "Open result Record" }));
    await user.click(screen.getByRole("button", { name: "Open completion Record" }));

    expect(callbacks.onOpenRecord).toHaveBeenNthCalledWith(1, selected, "record-call");
    expect(callbacks.onOpenRecord).toHaveBeenNthCalledWith(2, selected, "record-result");
    expect(callbacks.onOpenRecord).toHaveBeenNthCalledWith(3, selected, "record-completion");
    expect(callbacks.onDetailSelectionChange).not.toHaveBeenCalled();
  });

  it("keeps filters when the model refreshes within one Source Revision", async () => {
    const user = userEvent.setup();
    const firstModel = modelFor([
      itemFor("first-tool", { kind: "tool", timestamp: 20, toolName: "needle" }),
    ]);
    const secondModel = modelFor([itemFor("second-assistant", { timestamp: 1 })]);
    const { rerenderView } = renderView({ model: firstModel });

    await user.type(screen.getByLabelText("Search trajectory"), "needle");
    await user.selectOptions(screen.getByLabelText("Kind"), "tool");
    fireEvent.change(screen.getByLabelText("Range start"), { target: { value: "20" } });
    flush();

    rerenderView({ model: secondModel });

    expect(screen.getByLabelText("Search trajectory")).toHaveValue("needle");
    expect(screen.getByLabelText("Kind")).toHaveValue("tool");
    await waitFor(() => {
      expect(document.querySelector('[data-trajectory-item-token="0"]')).toBeNull();
    });
  });

  it("keeps the detail pane behind the shared mobile disclosure", () => {
    renderView({ isDesktop: false });

    expect(document.querySelector("details")).toHaveTextContent("Detail");
    expect(screen.getByLabelText("Search trajectory")).toBeInTheDocument();
  });

  it("keeps mobile summary, overview, and ledger independently reachable", () => {
    renderView({ isDesktop: false });

    const summary = document.querySelector("[data-trajectory-summary]");
    const overview = document.querySelector("[data-trajectory-overview]");
    const center = summary?.parentElement;
    const ledger = screen.getByRole("list", { name: "Event ledger" }).parentElement;

    expect(center).toHaveClass("overflow-y-auto");
    expect(summary).toHaveClass("shrink-0");
    expect(overview).toHaveClass("shrink-0");
    expect(ledger).toHaveClass("h-72", "shrink-0");
  });

  it("keeps the desktop ledger as the flexible center pane", () => {
    renderView({ isDesktop: true });

    const summary = document.querySelector("[data-trajectory-summary]");
    const overview = document.querySelector("[data-trajectory-overview]");
    const center = summary?.parentElement;
    const ledger = screen.getByRole("list", { name: "Event ledger" }).parentElement;

    expect(center).toHaveClass("overflow-hidden");
    // The compact header bar never flexes; only the ledger takes spare height.
    expect(summary).toHaveClass("shrink-0");
    expect(overview).not.toHaveClass("shrink-0");
    expect(ledger).toHaveClass("min-h-0", "flex-1");
  });

  it("keeps the ledger DOM bounded for 5,005 items across 556 turns", () => {
    const itemCount = 5_005;
    const turnCount = 556;
    const items = Array.from({ length: itemCount }, (_, index) =>
      itemFor(`large-${index}`, { timestamp: index }),
    );
    const turnItems = Array.from({ length: turnCount }, (): AgentTrajectoryItem[] => []);
    for (const [index, item] of items.entries()) {
      turnItems[index % turnCount]!.push(item);
    }
    const turns = turnItems.map((itemsForTurn, index) =>
      turnFor(`turn-${index}`, itemsForTurn, {
        startedAt: index * 10,
        endedAt: index * 10 + 1,
        turnIndex: index + 1,
      }),
    );

    renderView({ model: modelFor(items, { turns }), isDesktop: false });

    expect(document.querySelector("[data-trajectory-ledger-virtual]")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-trajectory-item-token]").length).toBeLessThan(
      trajectoryLedgerVirtualizationThreshold,
    );
  });

  it("reads only the immutable model projection and never a raw source payload", () => {
    const model = modelFor([itemFor("immutable", { timestamp: 10 })]);
    Object.defineProperty(model, "rawJsonl", {
      get() {
        throw new Error("The view must not read raw JSONL");
      },
    });

    expect(() => renderView({ model: deepFreeze(model) })).not.toThrow();
    expect(document.querySelector("[data-trajectory-ready]")).toBeInTheDocument();
  });

  it("defers ledger time-range filtering on large virtualized sessions while updating overview immediately", async () => {
    const itemCount = trajectoryLedgerVirtualizationThreshold + 40;
    const items = Array.from({ length: itemCount }, (_, index) =>
      itemFor(`defer-${index}`, { timestamp: index * 10 }),
    );
    renderView({ model: modelFor(items) });

    expect(screen.getByText(`${itemCount} of ${itemCount} visible`)).toBeInTheDocument();

    const overview = document.querySelector("[data-trajectory-overview]");
    fireEvent.change(screen.getByLabelText("Range start"), { target: { value: "1000" } });
    flush();

    expect(overview?.getAttribute("data-viewport-start")).toBe("995");
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeEnabled();
    expect(screen.getByText(`${itemCount} of ${itemCount} visible`)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("100 of 200 visible")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    flush();
    expect(screen.getByText(`${itemCount} of ${itemCount} visible`)).toBeInTheDocument();
  });
});
