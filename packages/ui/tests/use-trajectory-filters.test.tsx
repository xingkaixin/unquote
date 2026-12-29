import { cleanup, renderHook } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { useTrajectoryFilters } from "../src/hooks/use-trajectory-filters";

afterEach(() => {
  cleanup();
});

describe("useTrajectoryFilters", () => {
  it("keeps filter state across re-renders for the same Source Revision", () => {
    const [revision, setRevision] = createSignal(1);
    const { result } = renderHook(() => useTrajectoryFilters(revision));

    result.setQuery("shell");
    result.setKind("tool");
    result.setStatus("failed");
    result.setToolName("Bash");
    result.setTimeRange({ start: 10, end: 20 });
    setRevision(1);
    flush();

    expect(result.query).toBe("shell");
    expect(result.kind).toBe("tool");
    expect(result.status).toBe("failed");
    expect(result.toolName).toBe("Bash");
    expect(result.timeRange).toEqual({ start: 10, end: 20 });
  });

  it("resets every filter when the Source Revision changes", () => {
    const [revision, setRevision] = createSignal(1);
    const { result } = renderHook(() => useTrajectoryFilters(revision));

    result.setQuery("shell");
    result.setKind("tool");
    result.setToolName("Bash");
    result.setTimeRange({ start: 10, end: 20 });
    setRevision(2);
    flush();

    expect(result.query).toBe("");
    expect(result.kind).toBe("all");
    expect(result.toolName).toBeNull();
    expect(result.timeRange).toBeNull();
  });

  it("clears all filters on demand", () => {
    const { result } = renderHook(() => useTrajectoryFilters(() => 1));

    result.setQuery("shell");
    result.setKind("user");
    result.setStatus("running");
    result.setToolName("Bash");
    result.setTimeRange({ start: 1, end: 2 });
    result.clear();
    flush();

    expect(result.query).toBe("");
    expect(result.kind).toBe("all");
    expect(result.status).toBe("all");
    expect(result.toolName).toBeNull();
    expect(result.timeRange).toBeNull();
  });
});
