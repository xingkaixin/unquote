import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
  type Key,
  type PartialKeys,
  type VirtualItem,
  type VirtualizerOptions,
} from "@tanstack/virtual-core";
import { createEffect, createSignal, createStore, onSettled, reconcile, untrack } from "solid-js";

export type SolidVirtualizerOptions<
  TScrollElement extends Element,
  TItemElement extends Element,
  TKey extends Key = Key,
> = PartialKeys<
  VirtualizerOptions<TScrollElement, TItemElement, TKey>,
  "observeElementRect" | "observeElementOffset" | "scrollToFn"
>;

export interface SolidVirtualizer<
  TScrollElement extends Element,
  TItemElement extends Element,
  TKey extends Key = Key,
> {
  getVirtualItems: () => readonly VirtualItem[];
  getTotalSize: () => number;
  measureElement: (node: TItemElement | null | undefined) => void;
  measure: () => void;
  scrollToIndex: Virtualizer<TScrollElement, TItemElement, TKey>["scrollToIndex"];
  scrollToOffset: Virtualizer<TScrollElement, TItemElement, TKey>["scrollToOffset"];
}

export const createVirtualizer = <
  TScrollElement extends Element,
  TItemElement extends Element,
  TKey extends Key = Key,
>(
  getOptions: () => SolidVirtualizerOptions<TScrollElement, TItemElement, TKey>,
): SolidVirtualizer<TScrollElement, TItemElement, TKey> => {
  const resolveOptions = (): VirtualizerOptions<TScrollElement, TItemElement, TKey> => {
    const options = getOptions();
    return {
      observeElementRect,
      observeElementOffset,
      scrollToFn: elementScroll,
      ...options,
      onChange: (inst, sync) => {
        inst._willUpdate();
        syncState(inst);
        options.onChange?.(inst, sync);
      },
    };
  };

  const instance = new Virtualizer<TScrollElement, TItemElement, TKey>(untrack(resolveOptions));
  const [virtualItems, setVirtualItems] = createStore<VirtualItem[]>(instance.getVirtualItems());
  const [totalSize, setTotalSize] = createSignal(instance.getTotalSize());

  const syncState = (inst: Virtualizer<TScrollElement, TItemElement, TKey>) => {
    const nextItems = inst.getVirtualItems();
    setVirtualItems((draft) => {
      reconcile(nextItems, "key")(draft);
    });
    setTotalSize(inst.getTotalSize());
  };

  onSettled(() => {
    const cleanup = instance._didMount();
    instance._willUpdate();
    syncState(instance);
    return cleanup;
  });

  createEffect(resolveOptions, (resolved) => {
    instance.setOptions(resolved);
    instance._willUpdate();
    syncState(instance);
  });

  return {
    getVirtualItems: () => virtualItems,
    getTotalSize: totalSize,
    measureElement: (node) => instance.measureElement(node ?? null),
    measure: () => instance.measure(),
    scrollToIndex: (index, options) => instance.scrollToIndex(index, options),
    scrollToOffset: (toOffset, options) => instance.scrollToOffset(toOffset, options),
  };
};
