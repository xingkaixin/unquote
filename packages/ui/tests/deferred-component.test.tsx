import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deferredComponent } from "../src/components/deferred-component";
import { DeferredLoadBoundary } from "../src/components/deferred-load-boundary";
import { I18nProvider } from "../src/i18n/context";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LoadedView = (props: { label: string }) => <div>{props.label}</div>;

describe("deferredComponent", () => {
  it("renders a preloaded component in the first commit", async () => {
    const load = vi.fn(() => Promise.resolve(LoadedView));
    const Deferred = deferredComponent(load);

    await Deferred.preload();
    render(() => <Deferred label="Loaded view" />);

    expect(screen.getByText("Loaded view")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("reports a loader rejection to the deferred load boundary and recovers in place on retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const load = vi
      .fn<() => Promise<typeof LoadedView>>()
      .mockRejectedValueOnce(new Error("chunk unavailable"))
      .mockResolvedValueOnce(LoadedView);
    const Deferred = deferredComponent<{ label: string }>(load);

    render(() => (
      <I18nProvider>
        <div>Open workspace data</div>
        <DeferredLoadBoundary resetKey="view">
          <Deferred label="Loaded view" />
        </DeferredLoadBoundary>
      </I18nProvider>
    ));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("Loaded view")).not.toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Loaded view")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Open workspace data")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });
});
