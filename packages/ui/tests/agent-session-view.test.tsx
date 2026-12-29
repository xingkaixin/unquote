import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { type ComponentProps, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentSessionView } from "../src/components/agent-session-view";
import { I18nProvider } from "../src/i18n/context";
import { createAgentSessionModel, type AgentSession } from "../src/lib/agent-session";

const trajectoryMeasureName = "unquote:agentTrajectory:build";

const userConversationItem = {
  id: "conversation-1",
  role: "user",
  block: { type: "text", text: "hello" },
} as const;

const session: AgentSession = {
  fileType: "Codex",
  fileName: "rollout.jsonl",
  meta: {
    sessionId: "session-1",
    model: "gpt-5",
    cwd: "/repo",
    version: "1.0.0",
  },
  events: [
    {
      id: "event-1",
      recordId: "record-1",
      lineNumber: 1,
      category: "meta",
      kind: "session_meta",
      label: "Session metadata",
      preview: "session-1",
      conversationItems: [],
      timestampLabel: "2026-07-16T10:00:00.000Z",
    },
    {
      id: "event-2",
      recordId: "record-2",
      lineNumber: 2,
      category: "user",
      kind: "message",
      label: "User message",
      preview: "hello",
      conversationItems: [userConversationItem],
      turnIndex: 1,
      sessionEvidence: [
        {
          kind: "model-output",
          role: "user",
          conversationItemId: userConversationItem.id,
        },
      ],
    },
    {
      id: "event-3",
      recordId: "record-3",
      lineNumber: 3,
      category: "unknown",
      kind: "invalid",
      label: "Invalid line",
      preview: "",
      conversationItems: [],
    },
  ],
  parseWarnings: [{ kind: "invalid-json", recordId: "record-3", lineNumber: 3 }],
  parseWarningCount: 1,
};

const renderView = (overrides: Partial<ComponentProps<typeof AgentSessionView>> = {}) => {
  const callbacks = {
    onDetailSelectionChange: vi.fn(),
    onOpenRecord: vi.fn(),
  };
  const sourceSession = overrides.session ?? session;
  const initialProps: ComponentProps<typeof AgentSessionView> = {
    session: sourceSession,
    model: overrides.model ?? createAgentSessionModel(sourceSession),
    isDesktop: true,
    detailSelection: null,
    reportSource: undefined,
    onDetailSelectionChange: callbacks.onDetailSelectionChange,
    onOpenRecord: callbacks.onOpenRecord,
    ...overrides,
  };
  const [currentProps, setCurrentProps] = createSignal(initialProps);
  const view = render(() => (
    <I18nProvider>
      <AgentSessionView
        session={currentProps().session}
        model={currentProps().model}
        isDesktop={currentProps().isDesktop}
        isCompact={currentProps().isCompact}
        detailSelection={currentProps().detailSelection}
        reportSource={currentProps().reportSource}
        onDetailSelectionChange={currentProps().onDetailSelectionChange}
        onOpenRecord={currentProps().onOpenRecord}
      />
    </I18nProvider>
  ));
  const rerenderWith = (next: Partial<ComponentProps<typeof AgentSessionView>>) => {
    setCurrentProps((current) => ({ ...current, ...next }));
    flush();
  };
  return { callbacks, rerenderWith, ...view };
};

afterEach(() => {
  cleanup();
  performance.clearMeasures(trajectoryMeasureName);
});

describe("AgentSessionView", () => {
  it("does not build the model while rendering or rerendering", () => {
    const model = createAgentSessionModel(session);
    performance.clearMeasures(trajectoryMeasureName);
    const { rerenderWith } = renderView({ model });

    rerenderWith({
      detailSelection: { kind: "event", id: "event-2", recordId: "record-2" },
    });

    expect(performance.getEntriesByName(trajectoryMeasureName, "measure")).toHaveLength(0);
  });

  it("renders the three columns and links every navigation source", () => {
    const { callbacks } = renderView();

    expect(document.querySelector(".uq-agent-shell")).toBeInTheDocument();
    expect(screen.getByText("Timeline")).toBeInTheDocument();
    expect(screen.getByText("Session overview")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Timeline: meta · Session metadata" }));
    expect(callbacks.onDetailSelectionChange).toHaveBeenLastCalledWith({
      kind: "event",
      id: "event-1",
      recordId: "record-1",
    });
    fireEvent.click(screen.getByRole("button", { name: "Timeline: user · User message" }));
    expect(callbacks.onDetailSelectionChange).toHaveBeenLastCalledWith({
      kind: "conversation",
      id: "conversation-1",
      recordId: "record-2",
    });
    fireEvent.click(screen.getByRole("button", { name: "Conversation: User" }));
    expect(callbacks.onDetailSelectionChange).toHaveBeenLastCalledWith({
      kind: "conversation",
      id: "conversation-1",
      recordId: "record-2",
    });
  });

  it("reports the selected detail to the timeline and the conversation together", () => {
    renderView({
      detailSelection: { kind: "conversation", id: "conversation-1", recordId: "record-2" },
    });

    const userTimelineItem = screen
      .getByRole("button", { name: "Timeline: user · User message" })
      .closest("[role='listitem']");
    const metaTimelineItem = screen
      .getByRole("button", { name: "Timeline: meta · Session metadata" })
      .closest("[role='listitem']");
    const conversationItem = screen
      .getByRole("button", { name: "Conversation: User" })
      .closest("[role='listitem']");

    expect(userTimelineItem).toHaveAttribute("aria-current", "true");
    expect(metaTimelineItem).not.toHaveAttribute("aria-current");
    expect(conversationItem).toHaveAttribute("aria-current", "true");
  });

  it("opens the record behind a conversation turn", () => {
    const { callbacks } = renderView();

    fireEvent.click(screen.getByRole("button", { name: "View in JSONL" }));
    expect(callbacks.onOpenRecord).toHaveBeenCalledWith("record-2");
  });

  it("summarizes the session in the facts pane", () => {
    const { callbacks } = renderView();

    expect(screen.getByText("Codex")).toBeInTheDocument();
    expect(screen.getByText("rollout.jsonl")).toBeInTheDocument();
    expect(screen.getByText("1 warnings")).toBeInTheDocument();
    expect(screen.getByText("session-1")).toBeInTheDocument();
    expect(screen.getByText("/repo · v1.0.0")).toBeInTheDocument();
    expect(screen.getByText("gpt-5")).toBeInTheDocument();
    expect(screen.getByText("Invalid JSON")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Open Record: Line 3" }));
    expect(callbacks.onOpenRecord).toHaveBeenCalledWith("record-3");

    const metrics = document.querySelector("[data-agent-metrics]");
    expect(metrics).toHaveAttribute("data-agent-metrics", "4");
    expect(metrics).toHaveTextContent("Events3");
    expect(metrics).toHaveTextContent("Messages1");
  });

  it("stacks the columns behind a disclosure on a narrow viewport", () => {
    renderView({ isDesktop: false });

    const disclosure = document.querySelector("details");
    expect(disclosure).toBeInTheDocument();
    expect(disclosure).toHaveTextContent("Session overview");
  });

  it("renders a minimal empty session", () => {
    const emptySession: AgentSession = {
      fileType: "Claude Code",
      meta: {},
      events: [],
      parseWarnings: [],
      parseWarningCount: 0,
    };
    renderView({ session: emptySession });

    expect(screen.getByText("No conversation items in this session")).toBeInTheDocument();
    expect(screen.queryAllByRole("button", { name: /^Timeline:/ })).toHaveLength(0);
    expect(screen.queryByText("Session")).not.toBeInTheDocument();
  });
});
