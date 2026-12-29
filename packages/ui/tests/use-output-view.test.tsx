import { cleanup, renderHook } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { useOutputView } from "../src/hooks/use-output-view";
import { isOutputView } from "../src/lib/output-view";
import type { AgentSession } from "../src/lib/agent-session";
import type { SourceRevision } from "../src/lib/source-revision";

interface OutputViewProps {
  sourceRevision: SourceRevision;
  agentSession: AgentSession | null;
}

const createSession = (eventCount: number): AgentSession => ({
  fileType: "Codex",
  meta: {
    sessionId: "session-1",
  },
  events: Array.from({ length: eventCount }, (_, index) => ({
    id: `event-${index}`,
    recordId: `record-${index}`,
    lineNumber: index + 1,
    category: "assistant",
    kind: "message",
    label: "Assistant",
    preview: "",
    conversationItems: [],
  })),
  parseWarnings: [],
  parseWarningCount: 0,
});

const renderOutputView = (initialProps: OutputViewProps) => {
  const [sourceRevision, setSourceRevision] = createSignal(initialProps.sourceRevision);
  const [agentSession, setAgentSession] = createSignal(initialProps.agentSession);
  const hook = renderHook(() => useOutputView(sourceRevision, agentSession));
  return {
    ...hook,
    rerender: (next: OutputViewProps) => {
      setSourceRevision(next.sourceRevision);
      setAgentSession(next.agentSession);
      flush();
    },
  };
};

afterEach(() => {
  cleanup();
});

describe("useOutputView", () => {
  it("defaults Agent once and preserves manual output choices through updates to one revision", () => {
    const firstRevision = 1;
    const { result, rerender } = renderOutputView({
      sourceRevision: firstRevision,
      agentSession: null,
    });

    expect(result.outputView).toBe("json");

    rerender({ sourceRevision: firstRevision, agentSession: createSession(0) });
    expect(result.outputView).toBe("agent");

    result.setOutputView("json");
    flush();
    rerender({ sourceRevision: firstRevision, agentSession: createSession(0) });
    expect(result.outputView).toBe("json");

    result.setOutputView("trajectory");
    flush();
    rerender({ sourceRevision: firstRevision, agentSession: createSession(1) });
    expect(result.outputView).toBe("trajectory");
  });

  it("defaults Agent for a new revision with the same session structure", () => {
    const { result, rerender } = renderOutputView({
      sourceRevision: 1,
      agentSession: createSession(0),
    });

    expect(result.outputView).toBe("agent");

    result.setOutputView("json");
    flush();
    rerender({ sourceRevision: 2, agentSession: createSession(0) });

    expect(result.outputView).toBe("agent");
  });

  it("ignores output setters retained from an obsolete Source Revision", () => {
    const { result, rerender } = renderOutputView({
      sourceRevision: 1,
      agentSession: createSession(0),
    });
    const obsoleteSetOutputView = result.setOutputView;

    rerender({ sourceRevision: 2, agentSession: createSession(0) });
    result.setOutputView("trajectory");
    flush();
    expect(result.outputView).toBe("trajectory");

    obsoleteSetOutputView("json");
    flush();

    expect(result.outputView).toBe("trajectory");
  });

  it("defaults an asynchronously recognized Agent session only once per revision", () => {
    const thirdRevision = 3;
    const { result, rerender } = renderOutputView({
      sourceRevision: thirdRevision,
      agentSession: null,
    });

    rerender({ sourceRevision: thirdRevision, agentSession: createSession(0) });
    expect(result.outputView).toBe("agent");

    result.setOutputView("json");
    flush();
    rerender({ sourceRevision: thirdRevision, agentSession: createSession(0) });

    expect(result.outputView).toBe("json");
  });

  it("forces JSON for a new revision without an Agent session", () => {
    const { result, rerender } = renderOutputView({
      sourceRevision: 1,
      agentSession: createSession(0),
    });

    expect(result.outputView).toBe("agent");

    rerender({ sourceRevision: 4, agentSession: null });

    expect(result.outputView).toBe("json");
  });

  it("defaults Agent for a later revision after a non-Agent revision", () => {
    const { result, rerender } = renderOutputView({
      sourceRevision: 1,
      agentSession: createSession(0),
    });

    result.setOutputView("json");
    flush();
    rerender({ sourceRevision: 2, agentSession: null });
    expect(result.outputView).toBe("json");

    rerender({ sourceRevision: 3, agentSession: createSession(0) });

    expect(result.outputView).toBe("agent");
  });

  it("defaults Agent for each later Agent revision", () => {
    const { result, rerender } = renderOutputView({
      sourceRevision: 1,
      agentSession: createSession(0),
    });

    result.setOutputView("json");
    flush();
    rerender({ sourceRevision: 2, agentSession: createSession(0) });
    expect(result.outputView).toBe("agent");

    result.setOutputView("json");
    flush();
    rerender({ sourceRevision: 3, agentSession: createSession(0) });

    expect(result.outputView).toBe("agent");
  });

  it("restores the active Agent view when a session disappears and returns within one revision", () => {
    const firstRevision = 1;
    const { result, rerender } = renderOutputView({
      sourceRevision: firstRevision,
      agentSession: createSession(0),
    });

    expect(result.outputView).toBe("agent");

    rerender({ sourceRevision: firstRevision, agentSession: null });
    expect(result.outputView).toBe("json");

    rerender({ sourceRevision: firstRevision, agentSession: createSession(0) });

    expect(result.outputView).toBe("agent");
  });

  it("restores a manual Trajectory choice after a same-revision session refresh", () => {
    const firstRevision = 1;
    const { result, rerender } = renderOutputView({
      sourceRevision: firstRevision,
      agentSession: createSession(0),
    });

    result.setOutputView("trajectory");
    flush();
    rerender({ sourceRevision: firstRevision, agentSession: null });
    expect(result.outputView).toBe("json");

    rerender({ sourceRevision: firstRevision, agentSession: createSession(1) });
    expect(result.outputView).toBe("trajectory");
  });

  it("recognizes only supported output views", () => {
    expect(isOutputView("agent")).toBe(true);
    expect(isOutputView("trajectory")).toBe(true);
    expect(isOutputView("json")).toBe(true);
    expect(isOutputView("unknown")).toBe(false);
  });
});
