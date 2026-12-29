import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, type Accessor } from "solid-js";

export type DeferredRenderComponent<TProps extends object> = (props: TProps) => JSX.Element;

type DeferredComponentState<TProps extends object> =
  | { status: "idle"; component: null }
  | { status: "loading"; component: null }
  | { status: "ready"; component: DeferredRenderComponent<TProps> }
  | { status: "error"; component: null };

export const useDeferredComponent = <TProps extends object>(
  load: () => Promise<DeferredRenderComponent<TProps>>,
  enabled: Accessor<boolean>,
) => {
  const [attempt, setAttempt] = createSignal(0);
  const [state, setState] = createSignal<DeferredComponentState<TProps>>({
    status: "idle",
    component: null,
  });
  let ready = false;

  createEffect(
    () => ({ attempt: attempt(), enabled: enabled() }),
    ({ enabled: isEnabled }) => {
      if (!isEnabled || ready) {
        return;
      }

      let active = true;
      setState({ status: "loading", component: null });
      void load().then(
        (component) => {
          if (active) {
            ready = true;
            setState({ status: "ready", component });
          }
        },
        () => {
          if (active) {
            setState({ status: "error", component: null });
          }
        },
      );
      return () => {
        active = false;
      };
    },
  );

  const retry = () => {
    setAttempt((current) => current + 1);
  };

  return {
    component: () => state().component,
    loading: () => state().status === "loading",
    failed: () => state().status === "error",
    retry,
  };
};
