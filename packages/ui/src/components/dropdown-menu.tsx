import { Portal, type JSX } from "@solidjs/web";
import {
  Show,
  createContext,
  createEffect,
  createSignal,
  omit,
  untrack,
  useContext,
} from "solid-js";
import { callEventHandler, type DomEvent } from "../lib/solid-events";
import { cn } from "../lib/utils";
import { FluidHover } from "./fluid-hover";

interface DropdownMenuContextValue {
  readonly open: boolean;
  setOpen: (next: boolean) => void;
  closeAndRestoreFocus: () => void;
  getTriggerEl: () => HTMLElement | null;
  setTriggerEl: (el: HTMLElement | null) => void;
  getPopupEl: () => HTMLDivElement | null;
  setPopupEl: (el: HTMLDivElement | null) => void;
}

const DropdownMenuContext = createContext<DropdownMenuContextValue | null>(null);

interface RadioGroupContextValue {
  readonly value: string;
  onValueChange: (value: string) => void;
}

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null);

export interface DropdownMenuProps {
  open?: boolean | undefined;
  defaultOpen?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children: JSX.Element;
}

export const DropdownMenu = (props: DropdownMenuProps) => {
  const [uncontrolledOpen, setUncontrolledOpen] = createSignal(
    untrack(() => props.defaultOpen ?? false),
  );
  const open = () => (props.open !== undefined ? props.open : uncontrolledOpen());
  let triggerEl: HTMLElement | null = null;
  let popupEl: HTMLDivElement | null = null;

  const setOpen = (next: boolean) => {
    if (props.open === undefined) {
      setUncontrolledOpen(next);
    }
    props.onOpenChange?.(next);
  };

  const closeAndRestoreFocus = () => {
    setOpen(false);
    triggerEl?.focus();
  };

  const value: DropdownMenuContextValue = {
    get open() {
      return open();
    },
    setOpen,
    closeAndRestoreFocus,
    getTriggerEl: () => triggerEl,
    setTriggerEl: (el) => {
      triggerEl = el;
    },
    getPopupEl: () => popupEl,
    setPopupEl: (el) => {
      popupEl = el;
    },
  };

  return <DropdownMenuContext value={value}>{props.children}</DropdownMenuContext>;
};

export interface DropdownMenuTriggerRenderProps {
  ref: (el: HTMLElement) => void;
  "aria-haspopup": "menu";
  "aria-expanded": "true" | "false";
  onClick: (event: DomEvent<HTMLElement, MouseEvent>) => void;
  onKeyDown: (event: DomEvent<HTMLElement, KeyboardEvent>) => void;
}

export interface DropdownMenuTriggerProps extends JSX.ButtonHTMLAttributes<HTMLButtonElement> {
  render?: ((triggerProps: DropdownMenuTriggerRenderProps) => JSX.Element) | undefined;
}

export const DropdownMenuTrigger = (props: DropdownMenuTriggerProps) => {
  const rest = omit(props, "render", "children", "onClick", "onKeyDown");
  const ctx = useContext(DropdownMenuContext);

  const toggle = () => {
    ctx?.setOpen(!ctx.open);
  };

  const handleKeyDown = (event: DomEvent<HTMLElement, KeyboardEvent>) => {
    if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
      if (!ctx?.open) {
        event.preventDefault();
        ctx?.setOpen(true);
      }
    }
  };

  const renderProps: DropdownMenuTriggerRenderProps = {
    ref: (node) => {
      ctx?.setTriggerEl(node);
    },
    "aria-haspopup": "menu",
    get "aria-expanded"() {
      return ctx?.open ? "true" : "false";
    },
    onClick: (event) => {
      const targetDisabled =
        "disabled" in event.currentTarget && Boolean(event.currentTarget.disabled);
      if (!event.defaultPrevented && !targetDisabled) {
        toggle();
      }
    },
    onKeyDown: (event) => {
      const targetDisabled =
        "disabled" in event.currentTarget && Boolean(event.currentTarget.disabled);
      if (!event.defaultPrevented && !targetDisabled) {
        handleKeyDown(event);
      }
    },
  };

  return (
    <Show
      when={props.render}
      keyed
      fallback={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={ctx?.open ? "true" : "false"}
          ref={(node) => {
            ctx?.setTriggerEl(node);
          }}
          onClick={(event) => {
            callEventHandler(props.onClick, event);
            if (!event.defaultPrevented && !props.disabled) {
              toggle();
            }
          }}
          onKeyDown={(event) => {
            callEventHandler(props.onKeyDown, event);
            if (!event.defaultPrevented && !props.disabled) {
              handleKeyDown(event);
            }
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

export interface DropdownMenuRadioGroupProps<T extends string = string> {
  value: T;
  onValueChange: (value: T) => void;
  children: JSX.Element;
}

export const DropdownMenuRadioGroup = <T extends string = string>(
  props: DropdownMenuRadioGroupProps<T>,
) => {
  const ctx: RadioGroupContextValue = {
    get value() {
      return props.value;
    },
    // SAFETY: Radio items inside this group carry values from the caller's T union.
    onValueChange: (next) => props.onValueChange(next as T),
  };
  return <RadioGroupContext value={ctx}>{props.children}</RadioGroupContext>;
};

const menuItemSelector =
  '[role="menuitem"]:not([aria-disabled="true"]):not([data-disabled]), [role="menuitemradio"]:not([aria-disabled="true"]):not([data-disabled])';

export interface DropdownMenuContentProps extends JSX.HTMLAttributes<HTMLDivElement> {
  align?: "start" | "center" | "end" | undefined;
}

export const DropdownMenuContent = (props: DropdownMenuContentProps) => {
  const rest = omit(props, "class", "align", "children", "style", "onKeyDown");
  const ctx = useContext(DropdownMenuContext);
  const [starting, setStarting] = createSignal(true);
  const [popupEl, setPopupEl] = createSignal<HTMLDivElement | null>(null);
  const [positionStyle, setPositionStyle] = createSignal<JSX.CSSProperties>({
    top: "0px",
    left: "0px",
  });

  createEffect(
    () => ({ open: ctx?.open ?? false, popup: popupEl(), align: props.align ?? "start" }),
    ({ open, popup, align }) => {
      if (!open) {
        setStarting(true);
        return;
      }

      const trigger = ctx?.getTriggerEl() ?? null;
      if (!trigger || !popup) {
        return;
      }

      const triggerRect = trigger.getBoundingClientRect();
      const popupRect = popup.getBoundingClientRect();
      const sideOffset = 8;
      const viewportWidth = window.innerWidth || 1024;
      const viewportHeight = window.innerHeight || 768;

      let left = triggerRect.left;
      if (align === "end") {
        left = triggerRect.right - popupRect.width;
      } else if (align === "center") {
        left = triggerRect.left + (triggerRect.width - popupRect.width) / 2;
      }
      left = Math.max(8, Math.min(left, Math.max(8, viewportWidth - popupRect.width - 8)));

      const belowTop = triggerRect.bottom + sideOffset;
      const fitsBelow = belowTop + popupRect.height <= viewportHeight - 8;
      const top = fitsBelow
        ? belowTop
        : Math.max(8, triggerRect.top - popupRect.height - sideOffset);

      setPositionStyle({
        top: `${Math.round(top)}px`,
        left: `${Math.round(left)}px`,
        "--transform-origin": fitsBelow
          ? align === "end"
            ? "top right"
            : "top left"
          : align === "end"
            ? "bottom right"
            : "bottom left",
      });

      const frame = requestAnimationFrame(() => setStarting(false));
      if (!popup.contains(document.activeElement)) {
        popup.querySelector<HTMLElement>(menuItemSelector)?.focus({ preventScroll: true });
      }
      return () => cancelAnimationFrame(frame);
    },
  );

  createEffect(
    () => ctx?.open ?? false,
    (open) => {
      if (!open || !ctx) {
        return;
      }

      const handlePointerDown = (event: PointerEvent) => {
        const target = event.target;
        if (!(target instanceof Node)) {
          return;
        }
        if (ctx.getPopupEl()?.contains(target) || ctx.getTriggerEl()?.contains(target)) {
          return;
        }
        ctx.setOpen(false);
      };

      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") {
          event.preventDefault();
          ctx.closeAndRestoreFocus();
        }
      };

      document.addEventListener("pointerdown", handlePointerDown, true);
      document.addEventListener("keydown", handleKeyDown);
      return () => {
        document.removeEventListener("pointerdown", handlePointerDown, true);
        document.removeEventListener("keydown", handleKeyDown);
      };
    },
  );

  const handleMenuKeyDown = (event: DomEvent<HTMLDivElement, KeyboardEvent>) => {
    callEventHandler(props.onKeyDown, event);
    if (event.defaultPrevented || !ctx) {
      return;
    }

    if (event.key === "Tab") {
      // Restore focus to the trigger before the browser advances Tab order out
      // of the portaled menu, so Tab / Shift+Tab land on adjacent controls.
      ctx.closeAndRestoreFocus();
      return;
    }

    const popup = ctx.getPopupEl();
    if (!popup) {
      return;
    }
    const items = Array.from(popup.querySelectorAll<HTMLElement>(menuItemSelector));
    if (items.length === 0) {
      return;
    }

    const currentIndex = items.findIndex((item) => item === document.activeElement);
    let nextIndex = -1;
    if (event.key === "ArrowDown") {
      nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % items.length;
    } else if (event.key === "ArrowUp") {
      nextIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = items.length - 1;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      items[nextIndex]?.focus();
    }
  };

  return (
    <Show when={ctx?.open && typeof document !== "undefined"}>
      <Portal mount={document.body}>
        <div
          ref={(el) => {
            setPopupEl(el);
            ctx?.setPopupEl(el);
          }}
          role="menu"
          data-starting-style={starting() ? "" : undefined}
          onKeyDown={handleMenuKeyDown}
          style={{
            position: "fixed",
            "z-index": 50,
            ...positionStyle(),
            ...(typeof props.style === "object" ? props.style : undefined),
          }}
          class={cn(
            "uq-dropdown-popup min-w-40 rounded-xl border border-border-medium bg-surface-100 p-1 shadow-[var(--shadow-panel)] outline-none",
            typeof props.class === "string" ? props.class : undefined,
          )}
          {...rest}
        >
          <FluidHover>{props.children}</FluidHover>
        </div>
      </Portal>
    </Show>
  );
};

const itemClassName =
  "flex cursor-pointer select-none items-center rounded-none px-3 py-2 font-mono uq-text-11 uppercase tracking-[0.08em] outline-none focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent data-highlighted:bg-surface-200 data-highlighted:text-text-primary";

export interface DropdownMenuItemProps extends JSX.HTMLAttributes<HTMLDivElement> {
  disabled?: boolean | undefined;
}

export const DropdownMenuItem = (props: DropdownMenuItemProps) => {
  const rest = omit(props, "class", "disabled", "onClick", "onKeyDown");
  const ctx = useContext(DropdownMenuContext);

  const activate = (event: DomEvent<HTMLDivElement, MouseEvent>) => {
    if (props.disabled) {
      return;
    }
    callEventHandler(props.onClick, event);
    ctx?.closeAndRestoreFocus();
  };

  return (
    <div
      role="menuitem"
      tabindex={props.disabled ? undefined : -1}
      aria-disabled={props.disabled ? "true" : undefined}
      data-disabled={props.disabled ? "" : undefined}
      data-fluid-hover-item=""
      class={cn(
        itemClassName,
        props.disabled ? "cursor-default text-text-tertiary" : "text-text-secondary",
        typeof props.class === "string" ? props.class : undefined,
      )}
      onClick={activate}
      onKeyDown={(event) => {
        callEventHandler(props.onKeyDown, event);
        if (
          !event.defaultPrevented &&
          !props.disabled &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
      {...rest}
    />
  );
};

export interface DropdownMenuRadioItemProps extends JSX.HTMLAttributes<HTMLDivElement> {
  value: string;
  closeOnClick?: boolean | undefined;
  disabled?: boolean | undefined;
}

export const DropdownMenuRadioItem = (props: DropdownMenuRadioItemProps) => {
  const rest = omit(props, "class", "value", "closeOnClick", "disabled", "onClick", "onKeyDown");
  const menu = useContext(DropdownMenuContext);
  const radioGroup = useContext(RadioGroupContext);
  const checked = () => radioGroup?.value === props.value;

  const activate = (event: DomEvent<HTMLDivElement, MouseEvent>) => {
    if (props.disabled) {
      return;
    }
    callEventHandler(props.onClick, event);
    radioGroup?.onValueChange(props.value);
    if (props.closeOnClick ?? true) {
      menu?.closeAndRestoreFocus();
    }
  };

  return (
    <div
      role="menuitemradio"
      tabindex={props.disabled ? undefined : -1}
      aria-checked={checked() ? "true" : "false"}
      aria-disabled={props.disabled ? "true" : undefined}
      data-disabled={props.disabled ? "" : undefined}
      data-fluid-hover-item=""
      class={cn(
        itemClassName,
        props.disabled ? "cursor-default text-text-tertiary" : "text-text-secondary",
        typeof props.class === "string" ? props.class : undefined,
      )}
      onClick={activate}
      onKeyDown={(event) => {
        callEventHandler(props.onKeyDown, event);
        if (
          !event.defaultPrevented &&
          !props.disabled &&
          (event.key === "Enter" || event.key === " ")
        ) {
          event.preventDefault();
          event.currentTarget.click();
        }
      }}
      {...rest}
    />
  );
};
