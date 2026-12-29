import type { JSX } from "@solidjs/web";

export type DomEvent<T extends Element, E extends Event> = E & {
  currentTarget: T;
  target: Element;
};

export const callEventHandler = <T extends Element, E extends Event>(
  handler: JSX.EventHandlerUnion<T, E> | undefined,
  event: DomEvent<T, E>,
): void => {
  if (!handler) {
    return;
  }
  if (typeof handler === "function") {
    handler(event);
    return;
  }
  handler[0](handler[1], event);
};

export const assignElementRef = <T extends Element>(ref: JSX.Ref<T> | undefined, node: T): void => {
  if (typeof ref === "function") {
    ref(node);
    return;
  }
  if (Array.isArray(ref)) {
    for (const entry of ref) {
      if (typeof entry === "function") {
        entry(node);
      }
    }
  }
};
