import { Portal, type JSX } from "@solidjs/web";
import {
  Show,
  createContext,
  createEffect,
  createSignal,
  createUniqueId,
  omit,
  onSettled,
  untrack,
  useContext,
} from "solid-js";
import { assignElementRef, callEventHandler, type DomEvent } from "../lib/solid-events";
import { cn } from "../lib/utils";

interface TooltipProviderConfig {
  readonly delay: number;
  readonly closeDelay: number;
}

const TooltipProviderContext = createContext<TooltipProviderConfig>({
  delay: 600,
  closeDelay: 0,
});

export interface TooltipProviderProps {
  delay?: number | undefined;
  closeDelay?: number | undefined;
  children: JSX.Element;
}

export const TooltipProvider = (props: TooltipProviderProps) => {
  const value: TooltipProviderConfig = {
    get delay() {
      return props.delay ?? 600;
    },
    get closeDelay() {
      return props.closeDelay ?? 0;
    },
  };
  return <TooltipProviderContext value={value}>{props.children}</TooltipProviderContext>;
};

interface TooltipContextValue {
  readonly open: boolean;
  readonly contentId: string;
  getTriggerEl: () => HTMLElement | null;
  setTriggerEl: (el: HTMLElement | null) => void;
  openWithDelay: () => void;
  openImmediately: () => void;
  closeWithDelay: () => void;
  closeImmediately: () => void;
}

const TooltipContext = createContext<TooltipContextValue | null>(null);

export interface TooltipProps {
  defaultOpen?: boolean | undefined;
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children: JSX.Element;
}

export const Tooltip = (props: TooltipProps) => {
  const provider = useContext(TooltipProviderContext);
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(
    untrack(() => props.defaultOpen ?? false),
  );
  const open = () => (props.open !== undefined ? props.open : uncontrolledOpen());
  const contentId = createUniqueId();
  let triggerEl: HTMLElement | null = null;
  let timerId: number | null = null;

  const clearTimer = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
  };

  const setOpen = (next: boolean) => {
    if (props.open === undefined) {
      setUncontrolledOpen(next);
    }
    props.onOpenChange?.(next);
  };

  const openWithDelay = () => {
    clearTimer();
    const delay = provider.delay;
    if (delay <= 0) {
      setOpen(true);
      return;
    }
    timerId = window.setTimeout(() => {
      timerId = null;
      setOpen(true);
    }, delay);
  };

  const openImmediately = () => {
    clearTimer();
    setOpen(true);
  };

  const closeWithDelay = () => {
    clearTimer();
    const closeDelay = provider.closeDelay;
    if (closeDelay <= 0) {
      setOpen(false);
      return;
    }
    timerId = window.setTimeout(() => {
      timerId = null;
      setOpen(false);
    }, closeDelay);
  };

  const closeImmediately = () => {
    clearTimer();
    setOpen(false);
  };

  onSettled(() => clearTimer);

  createEffect(open, (isOpen) => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeImmediately();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  });

  const value: TooltipContextValue = {
    get open() {
      return open();
    },
    contentId,
    getTriggerEl: () => triggerEl,
    setTriggerEl: (el) => {
      triggerEl = el;
    },
    openWithDelay,
    openImmediately,
    closeWithDelay,
    closeImmediately,
  };

  return <TooltipContext value={value}>{props.children}</TooltipContext>;
};

export interface TooltipTriggerRenderProps {
  ref: (el: HTMLElement) => void;
  "aria-describedby": string | undefined;
  onPointerEnter: (event: DomEvent<HTMLElement, PointerEvent>) => void;
  onPointerLeave: (event: DomEvent<HTMLElement, PointerEvent>) => void;
  onFocus: (event: DomEvent<HTMLElement, FocusEvent>) => void;
  onBlur: (event: DomEvent<HTMLElement, FocusEvent>) => void;
  onPointerDown: (event: DomEvent<HTMLElement, PointerEvent>) => void;
}

export interface TooltipTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  render?: ((triggerProps: TooltipTriggerRenderProps) => JSX.Element) | undefined;
}

export const TooltipTrigger = (props: TooltipTriggerProps) => {
  const rest = omit(
    props,
    "render",
    "children",
    "onPointerEnter",
    "onPointerLeave",
    "onFocus",
    "onBlur",
    "onPointerDown",
  );
  const ctx = useContext(TooltipContext);

  const handlePointerEnter = (event: DomEvent<HTMLElement, PointerEvent>) => {
    if (event.pointerType === "mouse") {
      ctx?.openWithDelay();
    }
  };
  const handlePointerLeave = (event: DomEvent<HTMLElement, PointerEvent>) => {
    if (event.pointerType === "mouse") {
      ctx?.closeWithDelay();
    }
  };
  const handleFocus = () => ctx?.openImmediately();
  const handleBlur = () => ctx?.closeImmediately();
  const handlePointerDown = () => ctx?.closeImmediately();

  const renderProps: TooltipTriggerRenderProps = {
    ref: (node) => {
      ctx?.setTriggerEl(node);
    },
    get "aria-describedby"() {
      return ctx?.open ? ctx.contentId : undefined;
    },
    onPointerEnter: handlePointerEnter,
    onPointerLeave: handlePointerLeave,
    onFocus: handleFocus,
    onBlur: handleBlur,
    onPointerDown: handlePointerDown,
  };

  return (
    <Show
      when={props.render}
      keyed
      fallback={
        <button
          type="button"
          ref={(node) => {
            ctx?.setTriggerEl(node);
          }}
          aria-describedby={ctx?.open ? ctx.contentId : undefined}
          onPointerEnter={(event) => {
            callEventHandler(props.onPointerEnter, event);
            handlePointerEnter(event);
          }}
          onPointerLeave={(event) => {
            callEventHandler(props.onPointerLeave, event);
            handlePointerLeave(event);
          }}
          onFocus={(event) => {
            callEventHandler(props.onFocus, event);
            handleFocus();
          }}
          onBlur={(event) => {
            callEventHandler(props.onBlur, event);
            handleBlur();
          }}
          onPointerDown={(event) => {
            callEventHandler(props.onPointerDown, event);
            handlePointerDown();
          }}
          {...rest}
        >
          {props.children}
        </button>
      }
    >
      {(renderFn) => renderFn(renderProps)}
    </Show>
  );
};

export interface TooltipContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  sideOffset?: number | undefined;
}

export const TooltipContent = (props: TooltipContentProps) => {
  const rest = omit(props, "class", "sideOffset", "style", "ref");
  const ctx = useContext(TooltipContext);
  const sideOffset = () => props.sideOffset ?? 6;
  const [popupEl, setPopupEl] = createSignal<HTMLDivElement | null>(null);
  const [coords, setCoords] = createSignal<{ x: number; y: number }>({
    x: 0,
    y: -untrack(sideOffset),
  });

  createEffect(
    () => ({ open: ctx?.open ?? false, popup: popupEl(), offset: sideOffset() }),
    ({ open, popup, offset }) => {
      if (!open) {
        return;
      }
      const trigger = ctx?.getTriggerEl() ?? null;
      if (!trigger || !popup) {
        setCoords({ x: 0, y: -offset });
        return;
      }
      const triggerRect = trigger.getBoundingClientRect();
      const popupRect = popup.getBoundingClientRect();
      if (triggerRect.width === 0 && triggerRect.height === 0) {
        setCoords({ x: 0, y: -offset });
        return;
      }
      const rawX = triggerRect.left + (triggerRect.width - popupRect.width) / 2;
      const x = Math.round(
        Math.max(8, Math.min(rawX, Math.max(8, window.innerWidth - popupRect.width - 8))),
      );
      const aboveY = triggerRect.top - popupRect.height - offset;
      const y = Math.round(aboveY >= 8 ? aboveY : triggerRect.bottom + offset);
      setCoords({ x, y });
    },
  );

  return (
    <Show when={ctx?.open && typeof document !== "undefined"}>
      <Portal mount={document.body}>
        <div
          class="pointer-events-none fixed left-0 top-0 z-50"
          style={{ transform: `translate(${coords().x}px, ${coords().y}px)` }}
        >
          <div
            ref={(node) => {
              setPopupEl(node);
              assignElementRef(props.ref, node);
            }}
            id={ctx?.contentId}
            role="tooltip"
            class={cn(
              "rounded-md border border-border-medium bg-surface-50 px-2 py-1 text-[12px] text-text-primary shadow-[var(--shadow-panel)]",
              typeof props.class === "string" ? props.class : undefined,
            )}
            style={props.style}
            {...rest}
          />
        </div>
      </Portal>
    </Show>
  );
};
