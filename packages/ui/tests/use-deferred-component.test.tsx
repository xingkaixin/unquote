import { cleanup, fireEvent, render, screen, waitFor } from "@solidjs/testing-library";
import { Match, Switch, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useDeferredComponent,
  type DeferredRenderComponent,
} from "../src/hooks/use-deferred-component";

type DeferredView = DeferredRenderComponent<Record<never, never>>;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const LoadedView: DeferredView = () => <div>Loaded view</div>;

const DeferredComponentProbe = (props: {
  load: () => Promise<DeferredView>;
  enabled?: boolean;
}) => {
  const deferred = useDeferredComponent(
    () => props.load(),
    () => props.enabled ?? true,
  );

  return (
    <Switch
      fallback={
        <div>{deferred.loading() ? "Loading deferred component" : "Deferred component idle"}</div>
      }
    >
      <Match when={deferred.failed()}>
        <button onClick={deferred.retry}>Retry deferred component</button>
      </Match>
      <Match when={deferred.component()} keyed>
        {(LoadedComponent) => <LoadedComponent />}
      </Match>
    </Switch>
  );
};

describe("useDeferredComponent", () => {
  it("contains a loader rejection and retries it", async () => {
    const load = vi
      .fn<() => Promise<DeferredView>>()
      .mockRejectedValueOnce(new Error("chunk unavailable"))
      .mockResolvedValueOnce(LoadedView);
    render(() => <DeferredComponentProbe load={load} />);

    const retry = await screen.findByRole("button", { name: "Retry deferred component" });
    expect(load).toHaveBeenCalledTimes(1);

    fireEvent.click(retry);

    expect(await screen.findByText("Loaded view")).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("waits until loading is enabled and retains the loaded component", async () => {
    const load = vi.fn<() => Promise<DeferredView>>().mockResolvedValue(LoadedView);
    const [enabled, setEnabled] = createSignal(false);
    render(() => <DeferredComponentProbe load={load} enabled={enabled()} />);

    expect(screen.getByText("Deferred component idle")).toBeInTheDocument();
    expect(load).not.toHaveBeenCalled();

    setEnabled(true);
    flush();
    expect(await screen.findByText("Loaded view")).toBeInTheDocument();

    setEnabled(false);
    flush();
    await waitFor(() => expect(screen.getByText("Loaded view")).toBeInTheDocument());
    expect(load).toHaveBeenCalledTimes(1);
  });
});
