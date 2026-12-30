import { Show, createComponent, createMemo } from "solid-js";
import {
  useDeferredComponent,
  type DeferredRenderComponent,
} from "../hooks/use-deferred-component";

export class DeferredComponentLoadError extends Error {
  constructor() {
    super("Deferred component failed to load");
    this.name = "DeferredComponentLoadError";
  }
}

export const deferredComponent = <TProps extends object>(
  load: () => Promise<DeferredRenderComponent<TProps>>,
) => {
  let loaded: DeferredRenderComponent<TProps> | null = null;
  let pending: Promise<DeferredRenderComponent<TProps>> | null = null;

  const preload = () => {
    if (!pending) {
      try {
        pending = load().then(
          (component) => {
            loaded = component;
            return component;
          },
          // oxlint-disable-next-line anti-slop/no-unknown-parameters -- Loader rejections are not restricted to Error instances.
          (error: unknown) => {
            pending = null;
            throw error;
          },
        );
      } catch (error) {
        pending = null;
        return Promise.reject(error);
      }
    }
    return pending;
  };

  const DeferredComponent = (props: TProps) => {
    const deferred = useDeferredComponent(preload, () => loaded === null);
    const resolved = createMemo(() => {
      if (deferred.failed()) {
        throw new DeferredComponentLoadError();
      }
      return loaded ?? deferred.component();
    });

    return (
      <Show when={resolved()} keyed>
        {(Component) => createComponent(Component, props)}
      </Show>
    );
  };

  return Object.assign(DeferredComponent, { preload });
};
