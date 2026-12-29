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

interface DialogContextValue {
  readonly open: boolean;
  readonly onOpenChange: ((open: boolean) => void) | undefined;
  readonly titleId: string;
  readonly descriptionId: string;
  readonly hasDescription: boolean;
  registerDescription: () => () => void;
  readonly starting: boolean;
}

const DialogContext = createContext<DialogContextValue | null>(null);

const useDialogContext = () => {
  const context = useContext(DialogContext);
  if (!context) {
    throw new Error("Dialog components must be rendered within Dialog.Root");
  }
  return context;
};

const focusableSelector =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const getFocusableElements = (container: HTMLElement) =>
  Array.from(container.querySelectorAll<HTMLElement>(focusableSelector)).filter(
    (element) => element.tabIndex >= 0 && !element.hasAttribute("inert"),
  );

interface DialogRootProps {
  open?: boolean | undefined;
  onOpenChange?: ((open: boolean) => void) | undefined;
  children?: JSX.Element;
}

const DialogRoot = (props: DialogRootProps) => {
  const titleId = createUniqueId();
  const descriptionId = createUniqueId();
  const [descriptionCount, setDescriptionCount] = createSignal(0);
  const [starting, setStarting] = createSignal(untrack(() => props.open ?? false));

  createEffect(
    () => props.open ?? false,
    (isOpen) => {
      if (!isOpen) {
        setStarting(true);
        return;
      }

      setStarting(true);
      const frame = requestAnimationFrame(() => setStarting(false));
      return () => cancelAnimationFrame(frame);
    },
  );

  const registerDescription = () => {
    setDescriptionCount((count) => count + 1);
    return () => setDescriptionCount((count) => Math.max(0, count - 1));
  };

  const contextValue: DialogContextValue = {
    get open() {
      return props.open ?? false;
    },
    get onOpenChange() {
      return props.onOpenChange;
    },
    titleId,
    descriptionId,
    get hasDescription() {
      return descriptionCount() > 0;
    },
    registerDescription,
    get starting() {
      return starting();
    },
  };

  return <DialogContext value={contextValue}>{props.children}</DialogContext>;
};

const inertCountByElement = new WeakMap<HTMLElement, number>();

const acquireBackgroundInert = (portalElement: HTMLElement) => {
  const locked: HTMLElement[] = [];
  for (const child of Array.from(document.body.children)) {
    if (
      !(child instanceof HTMLElement) ||
      child === portalElement ||
      child.hasAttribute("data-dialog-portal")
    ) {
      continue;
    }
    const count = inertCountByElement.get(child) ?? 0;
    if (count === 0) {
      child.inert = true;
    }
    inertCountByElement.set(child, count + 1);
    locked.push(child);
  }
  return () => {
    for (const child of locked) {
      const next = (inertCountByElement.get(child) ?? 1) - 1;
      if (next <= 0) {
        inertCountByElement.delete(child);
        child.inert = false;
      } else {
        inertCountByElement.set(child, next);
      }
    }
  };
};

interface DialogPortalProps {
  children?: JSX.Element;
}

const DialogPortal = (props: DialogPortalProps) => {
  const ctx = useDialogContext();
  const [portalEl, setPortalEl] = createSignal<HTMLDivElement | null>(null);

  createEffect(
    () => ({ open: ctx.open, portal: portalEl() }),
    ({ open, portal }) => {
      if (!open || !portal) {
        return;
      }
      return acquireBackgroundInert(portal);
    },
  );

  return (
    <Show when={ctx.open && typeof document !== "undefined"}>
      <Portal mount={document.body}>
        <div ref={(el) => setPortalEl(el)} data-dialog-portal="">
          {props.children}
        </div>
      </Portal>
    </Show>
  );
};

interface DialogBackdropProps extends JSX.HTMLAttributes<HTMLDivElement> {}

const DialogBackdrop = (props: DialogBackdropProps) => {
  const rest = omit(props, "onClick", "onMouseDown");
  const ctx = useDialogContext();
  return (
    <div
      aria-hidden="true"
      data-starting-style={ctx.starting ? "" : undefined}
      onMouseDown={(event) => {
        callEventHandler(props.onMouseDown, event);
        if (!event.defaultPrevented) {
          // Keep focus inside the dialog if a non-dismissible modal stays open.
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        callEventHandler(props.onClick, event);
        if (!event.defaultPrevented) {
          ctx.onOpenChange?.(false);
        }
      }}
      {...rest}
    />
  );
};

interface DialogViewportProps extends JSX.HTMLAttributes<HTMLDivElement> {}

const DialogViewport = (props: DialogViewportProps) => {
  const rest = omit(props, "onClick", "onMouseDown");
  const ctx = useDialogContext();
  return (
    <div
      onMouseDown={(event) => {
        callEventHandler(props.onMouseDown, event);
        if (!event.defaultPrevented && event.target === event.currentTarget) {
          event.preventDefault();
        }
      }}
      onClick={(event) => {
        callEventHandler(props.onClick, event);
        if (!event.defaultPrevented && event.target === event.currentTarget) {
          ctx.onOpenChange?.(false);
        }
      }}
      {...rest}
    />
  );
};

interface DialogPopupProps extends JSX.HTMLAttributes<HTMLDivElement> {
  initialFocus?: (() => HTMLElement | null) | undefined;
}

const DialogPopup = (props: DialogPopupProps) => {
  const rest = omit(props, "initialFocus", "onKeyDown", "ref");
  const ctx = useDialogContext();
  const [popupEl, setPopupEl] = createSignal<HTMLDivElement | null>(null);

  createEffect(
    () => ({ open: ctx.open, popup: popupEl(), initialFocus: props.initialFocus }),
    ({ open, popup, initialFocus }) => {
      if (!open || !popup) {
        return;
      }

      const previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const focusTarget = initialFocus?.() ?? getFocusableElements(popup)[0] ?? popup;
      if (!popup.contains(document.activeElement)) {
        focusTarget.focus({ preventScroll: true });
      }

      return () => {
        if (
          previousFocus &&
          previousFocus.isConnected &&
          (document.activeElement === document.body || popup.contains(document.activeElement))
        ) {
          previousFocus.focus({ preventScroll: true });
        }
      };
    },
  );

  createEffect(
    () => ctx.open,
    (open) => {
      if (!open) {
        return;
      }

      const handleDocumentKeyDown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.key !== "Escape") {
          return;
        }

        event.preventDefault();
        ctx.onOpenChange?.(false);
      };

      document.addEventListener("keydown", handleDocumentKeyDown);
      return () => document.removeEventListener("keydown", handleDocumentKeyDown);
    },
  );

  const handleKeyDown = (event: DomEvent<HTMLDivElement, KeyboardEvent>) => {
    callEventHandler(props.onKeyDown, event);
    if (event.defaultPrevented || event.key !== "Tab") {
      return;
    }

    const popup = popupEl();
    if (!popup) {
      return;
    }

    const focusables = getFocusableElements(popup);
    if (focusables.length === 0) {
      event.preventDefault();
      popup.focus({ preventScroll: true });
      return;
    }

    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || active === popup || !popup.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !popup.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      ref={(node) => {
        setPopupEl(node);
        assignElementRef(props.ref, node);
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={ctx.titleId}
      aria-describedby={ctx.hasDescription ? ctx.descriptionId : undefined}
      tabindex={-1}
      data-starting-style={ctx.starting ? "" : undefined}
      onKeyDown={handleKeyDown}
      {...rest}
    />
  );
};

interface DialogTitleProps extends JSX.HTMLAttributes<HTMLHeadingElement> {}

const DialogTitle = (props: DialogTitleProps) => {
  const ctx = useDialogContext();
  return <h2 id={ctx.titleId} {...props} />;
};

interface DialogDescriptionProps extends JSX.HTMLAttributes<HTMLParagraphElement> {}

const DialogDescription = (props: DialogDescriptionProps) => {
  const ctx = useDialogContext();
  onSettled(() => ctx.registerDescription());
  return <p id={ctx.descriptionId} {...props} />;
};

export interface DialogCloseRenderProps {
  onClick: (event: DomEvent<HTMLElement, MouseEvent>) => void;
}

interface DialogCloseProps {
  render?: ((closeProps: DialogCloseRenderProps) => JSX.Element) | undefined;
  children?: JSX.Element;
  class?: string | undefined;
}

const DialogClose = (props: DialogCloseProps) => {
  const ctx = useDialogContext();

  const closeProps: DialogCloseRenderProps = {
    onClick: (event) => {
      if (!event.defaultPrevented) {
        ctx.onOpenChange?.(false);
      }
    },
  };

  return (
    <Show
      when={props.render}
      keyed
      fallback={
        <button type="button" class={props.class} onClick={() => ctx.onOpenChange?.(false)}>
          {props.children}
        </button>
      }
    >
      {(renderFn) => renderFn(closeProps)}
    </Show>
  );
};

export const Dialog = {
  Root: DialogRoot,
  Portal: DialogPortal,
  Backdrop: DialogBackdrop,
  Viewport: DialogViewport,
  Popup: DialogPopup,
  Title: DialogTitle,
  Description: DialogDescription,
  Close: DialogClose,
};
