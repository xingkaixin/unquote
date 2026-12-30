import type { JSX } from "@solidjs/web";
import { Errored, Show, createSignal } from "solid-js";
import { DeferredLoadError } from "./deferred-load-error";

export interface DeferredLoadBoundaryProps {
  children: JSX.Element;
  resetKey: string;
}

export const DeferredLoadBoundary = (props: DeferredLoadBoundaryProps) => {
  const [retryCount, setRetryCount] = createSignal(0);

  return (
    // Remount via the keyed Show so nested useDeferredComponent hooks restart
    // cleanly from idle instead of re-reading their failed error state.
    <Show when={props.resetKey ? `${props.resetKey}:${retryCount()}` : false} keyed>
      {(_resetKey) => (
        <Errored
          fallback={(_error, reset) => (
            <DeferredLoadError
              onRetry={() => {
                setRetryCount((count) => count + 1);
                reset();
              }}
            />
          )}
        >
          {props.children}
        </Errored>
      )}
    </Show>
  );
};
