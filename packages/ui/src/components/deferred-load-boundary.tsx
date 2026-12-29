import type { JSX } from "@solidjs/web";
import { Errored, Show } from "solid-js";
import { DeferredLoadError } from "./deferred-load-error";

export interface DeferredLoadBoundaryProps {
  children: JSX.Element;
  resetKey: string;
}

const reloadApplication = () => {
  window.location.reload();
};

export const DeferredLoadBoundary = (props: DeferredLoadBoundaryProps) => (
  <Show when={props.resetKey} keyed>
    {(_resetKey) => (
      <Errored fallback={() => <DeferredLoadError onRetry={reloadApplication} />}>
        {props.children}
      </Errored>
    )}
  </Show>
);
