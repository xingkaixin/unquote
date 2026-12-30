import type { JSX } from "@solidjs/web";
import { Show, createContext, createSignal, omit, untrack, useContext } from "solid-js";
import { callEventHandler, type DomEvent } from "../lib/solid-events";
import { cn } from "../lib/utils";
import { FluidHover } from "./fluid-hover";

interface TabsContextValue {
  readonly value: string | undefined;
  readonly focusedValue: string | undefined;
  setFocusedValue: (next: string | undefined) => void;
  select: (next: string) => void;
}

const TabsContext = createContext<TabsContextValue | null>(null);

export interface TabsProps extends JSX.HTMLAttributes<HTMLDivElement> {
  value?: string | undefined;
  defaultValue?: string | undefined;
  onValueChange?: ((value: string) => void) | undefined;
}

export const Tabs = (props: TabsProps) => {
  const rest = omit(props, "value", "defaultValue", "onValueChange", "children");
  const [uncontrolledValue, setUncontrolledValue] = createSignal(untrack(() => props.defaultValue));
  const value = () => (props.value !== undefined ? props.value : uncontrolledValue());
  const [focusedValue, setFocusedValue] = createSignal<string | undefined>(undefined);

  const select = (next: string) => {
    setFocusedValue(undefined);
    if (props.value === undefined) {
      setUncontrolledValue(next);
    }
    props.onValueChange?.(next);
  };

  const ctx: TabsContextValue = {
    get value() {
      return value();
    },
    get focusedValue() {
      return focusedValue() ?? value();
    },
    setFocusedValue,
    select,
  };

  return (
    <TabsContext value={ctx}>
      <div {...rest}>{props.children}</div>
    </TabsContext>
  );
};

export const TabsList = (props: JSX.HTMLAttributes<HTMLDivElement>) => {
  const rest = omit(props, "class", "children", "onFocusOut", "onKeyDown");
  const ctx = useContext(TabsContext);
  let listEl: HTMLDivElement | undefined;

  const handleKeyDown = (event: DomEvent<HTMLDivElement, KeyboardEvent>) => {
    callEventHandler(props.onKeyDown, event);
    if (event.defaultPrevented || !listEl) {
      return;
    }

    const tabs = Array.from(
      listEl.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)'),
    );
    if (tabs.length === 0) {
      return;
    }

    const activeElement = document.activeElement;
    const currentIndex = tabs.findIndex((tab) => tab === activeElement);
    if (currentIndex === -1) {
      return;
    }

    let nextIndex = -1;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = tabs.length - 1;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      const target = tabs[nextIndex];
      const nextValue = target?.dataset.tabValue;
      if (nextValue !== undefined) {
        ctx?.setFocusedValue(nextValue);
      }
      target?.focus();
    }
  };

  return (
    <div
      ref={(el) => {
        listEl = el;
      }}
      role="tablist"
      onFocusOut={(event) => {
        callEventHandler(props.onFocusOut, event);
        const nextFocused = event.relatedTarget;
        if (!(nextFocused instanceof Node) || !listEl?.contains(nextFocused)) {
          ctx?.setFocusedValue(undefined);
        }
      }}
      onKeyDown={handleKeyDown}
      class={cn(
        "inline-flex h-7 items-center gap-0.5 whitespace-nowrap rounded-md border border-border bg-surface-200 p-0.5",
        typeof props.class === "string" ? props.class : undefined,
      )}
      {...rest}
    >
      <FluidHover axis="x">{props.children}</FluidHover>
    </div>
  );
};

export interface TabsTriggerProps extends Omit<
  JSX.ButtonHTMLAttributes<HTMLButtonElement>,
  "value"
> {
  value: string;
}

export const TabsTrigger = (props: TabsTriggerProps) => {
  const rest = omit(props, "class", "value", "onClick", "onFocus", "onKeyDown");
  const ctx = useContext(TabsContext);
  const isActive = () => ctx?.value === props.value;
  const isTabbable = () => ctx?.focusedValue === props.value;

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isActive() ? "true" : "false"}
      data-active={isActive() ? "" : undefined}
      data-tab-value={props.value}
      data-fluid-hover-item=""
      tabindex={isTabbable() ? 0 : -1}
      class={cn(
        "inline-flex h-full items-center rounded-sm px-2.5 py-1 text-[12px] font-medium text-text-secondary outline-none transition-[color,background-color,box-shadow] duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-active:bg-surface-100 data-active:text-text-primary data-active:shadow-[var(--shadow-sm)] sm:px-3",
        typeof props.class === "string" ? props.class : undefined,
      )}
      onFocus={(event) => {
        callEventHandler(props.onFocus, event);
        ctx?.setFocusedValue(props.value);
      }}
      onClick={(event) => {
        callEventHandler(props.onClick, event);
        if (!event.defaultPrevented && !props.disabled) {
          ctx?.select(props.value);
        }
      }}
      onKeyDown={(event) => {
        callEventHandler(props.onKeyDown, event);
        if (
          !event.defaultPrevented &&
          !props.disabled &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          ctx?.select(props.value);
        }
      }}
      {...rest}
    />
  );
};

export interface TabsContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  value: string;
}

export const TabsContent = (props: TabsContentProps) => {
  const rest = omit(props, "class", "value");
  const ctx = useContext(TabsContext);

  return (
    <Show when={ctx?.value === props.value}>
      <div
        role="tabpanel"
        class={cn("outline-none", typeof props.class === "string" ? props.class : undefined)}
        {...rest}
      />
    </Show>
  );
};
