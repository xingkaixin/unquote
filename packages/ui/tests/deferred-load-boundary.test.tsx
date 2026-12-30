import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { Show, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeferredLoadBoundary } from "../src/components/deferred-load-boundary";
import { DeferredLoadError } from "../src/components/deferred-load-error";
import { I18nProvider } from "../src/i18n/context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const BrokenView = () => {
  throw new Error("chunk unavailable");
};

describe("DeferredLoadBoundary", () => {
  it("contains a render failure and resets when resetKey changes independently", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldFail = true;
    const ExternalRecoverableView = () => {
      if (shouldFail) {
        throw new Error("chunk unavailable");
      }
      return <div>Recovered via resetKey</div>;
    };
    const [resetKey, setResetKey] = createSignal<"agent" | "json">("agent");
    render(() => (
      <I18nProvider>
        <DeferredLoadBoundary resetKey={resetKey()}>
          <ExternalRecoverableView />
        </DeferredLoadBoundary>
      </I18nProvider>
    ));

    expect(screen.getByRole("alert")).toHaveTextContent("This view couldn't be loaded");

    shouldFail = false;
    setResetKey("json");
    flush();

    await waitFor(() => expect(screen.getByText("Recovered via resetKey")).toBeInTheDocument());
  });

  it("contains a render failure and resets when the owning view changes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [resetKey, setResetKey] = createSignal<"agent" | "json">("agent");
    render(() => (
      <I18nProvider>
        <DeferredLoadBoundary resetKey={resetKey()}>
          <Show when={resetKey() === "agent"} fallback={<div>Recovered view</div>}>
            <BrokenView />
          </Show>
        </DeferredLoadBoundary>
      </I18nProvider>
    ));

    expect(screen.getByRole("alert")).toHaveTextContent("This view couldn't be loaded");

    setResetKey("json");
    flush();

    await waitFor(() => expect(screen.getByText("Recovered view")).toBeInTheDocument());
  });

  it("retries in place without reloading the page when Try again is clicked", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let shouldFail = true;
    const RecoverableView = () => {
      if (shouldFail) {
        throw new Error("chunk unavailable");
      }
      return <div>Recovered in place</div>;
    };
    const [workspaceText] = createSignal("kept open workspace");

    render(() => (
      <I18nProvider>
        <div>{workspaceText()}</div>
        <DeferredLoadBoundary resetKey="diff">
          <RecoverableView />
        </DeferredLoadBoundary>
      </I18nProvider>
    ));

    expect(screen.getByRole("alert")).toHaveTextContent("This view couldn't be loaded");
    expect(screen.getByText("kept open workspace")).toBeInTheDocument();

    shouldFail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(screen.getByText("Recovered in place")).toBeInTheDocument());
    expect(screen.getByText("kept open workspace")).toBeInTheDocument();
  });

  it("keeps healthy children mounted when resetKey changes", () => {
    let mounts = 0;
    const TrackedView = () => {
      mounts += 1;
      return <div>Mounted {mounts}</div>;
    };
    const [resetKey, setResetKey] = createSignal("1:agent");

    render(() => (
      <I18nProvider>
        <DeferredLoadBoundary resetKey={resetKey()}>
          <TrackedView />
        </DeferredLoadBoundary>
      </I18nProvider>
    ));

    expect(screen.getByText("Mounted 1")).toBeInTheDocument();

    setResetKey("1:trajectory");
    flush();

    expect(mounts).toBe(1);
    expect(screen.getByText("Mounted 1")).toBeInTheDocument();
  });

  it("provides an explicit retry action", () => {
    const onRetry = vi.fn();
    render(() => (
      <I18nProvider>
        <DeferredLoadError onRetry={onRetry} />
      </I18nProvider>
    ));

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(onRetry).toHaveBeenCalledOnce();
  });
});
