import type { JSX } from "@solidjs/web";
import { Errored, Show, createEffect, createSignal, untrack } from "solid-js";
import { DeferredLoadError } from "./deferred-load-error";

export interface DeferredLoadBoundaryProps {
  children: JSX.Element;
  resetKey: string;
}

export const DeferredLoadBoundary = (props: DeferredLoadBoundaryProps) => {
  const [retryCount, setRetryCount] = createSignal(0);

  // Key only on retryCount so normal tab/view switches do not remount healthy
  // children, while explicit retries remount nested useDeferredComponent hooks
  // cleanly from idle instead of re-reading their failed error state.
  return (
    <Show when={retryCount() + 1} keyed>
      {(_attempt) => (
        <Errored
          fallback={(_error, reset) => {
            const failedKey = untrack(() => props.resetKey);
            createEffect(
              () => props.resetKey,
              (nextKey) => {
                if (nextKey !== failedKey) {
                  reset();
                }
              },
            );
            return (
              <DeferredLoadError
                onRetry={() => {
                  setRetryCount((count) => count + 1);
                  reset();
                }}
              />
            );
          }}
        >
          {props.children}
        </Errored>
      )}
    </Show>
  );
};
