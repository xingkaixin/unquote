import { createEffect, createSignal } from "solid-js";
import { prefersReducedMotion } from "../lib/motion-preference";

const SCROLL_DELTA_THRESHOLD = 8;

const NEAR_TOP_THRESHOLD = 48;

const FOLD_HOLD_MS = 320;

interface UseScrollFoldOptions {
  readonly enabled: boolean;
  /** Selector for an internal scroll root (capture phase); omit to track window scroll. */
  readonly containerSelector?: string | undefined;
}

const readScrollMetrics = (target: EventTarget | null) => {
  if (target === window || target === document || target === document.documentElement) {
    return {
      top: window.scrollY,
      max: Math.max(0, document.documentElement.scrollHeight - window.innerHeight),
      viewport: window.innerHeight,
    };
  }
  if (target instanceof HTMLElement) {
    return {
      top: target.scrollTop,
      max: Math.max(0, target.scrollHeight - target.clientHeight),
      viewport: target.clientHeight,
    };
  }
  return null;
};

interface ScrollState {
  lastTop: number;
  anchorTop: number;
  dir: 1 | -1 | 0;
}

export const useScrollFold = (options: UseScrollFoldOptions) => {
  const [folded, setFolded] = createSignal(false);
  const [focusContainer, setFocusContainer] = createSignal<HTMLElement | null>(null);
  let foldedValue = false;
  let focusWithin = false;
  let pointerActivating = false;
  let pointerResetTimer: number | null = null;
  let lockTimer: number | null = null;
  let locked = false;
  let queued: boolean | null = null;
  const scrollStateByTarget = new WeakMap<EventTarget, ScrollState>();

  const commitFold = (next: boolean) => {
    if (foldedValue === next) {
      return;
    }
    foldedValue = next;
    setFolded(next);

    if (prefersReducedMotion()) {
      return;
    }

    locked = true;
    queued = null;
    if (lockTimer !== null) {
      window.clearTimeout(lockTimer);
    }
    lockTimer = window.setTimeout(() => {
      lockTimer = null;
      locked = false;
      const pending = queued;
      queued = null;
      if (pending !== null && pending !== foldedValue && !(pending && focusWithin)) {
        commitFold(pending);
      }
    }, FOLD_HOLD_MS);
  };

  const requestFold = (next: boolean) => {
    if (next && focusWithin) {
      return;
    }
    if (locked) {
      queued = next;
      return;
    }
    commitFold(next);
  };

  const unfold = () => {
    queued = null;
    if (lockTimer !== null) {
      window.clearTimeout(lockTimer);
      lockTimer = null;
      locked = false;
    }
    commitFold(false);
  };

  createEffect(
    () => ({ enabled: options.enabled, containerSelector: options.containerSelector }),
    ({ enabled, containerSelector }) => {
      if (!enabled) {
        unfold();
        return;
      }

      const host: EventTarget | null = containerSelector
        ? document.querySelector(containerSelector)
        : window;
      if (!host) {
        return;
      }

      const onScroll = (event: Event) => {
        const target = containerSelector ? event.target : window;
        if (!target) {
          return;
        }
        const metrics = readScrollMetrics(target);
        if (!metrics || metrics.max <= 0) {
          return;
        }
        const state = scrollStateByTarget.get(target);
        if (!state) {
          scrollStateByTarget.set(target, {
            lastTop: metrics.top,
            anchorTop: metrics.top,
            dir: 0,
          });
          return;
        }

        // Ignore overscroll bounce past top/bottom and programmatic >1-screen jumps.
        if (metrics.top < 0 || metrics.top > metrics.max) {
          const clamped = Math.max(0, Math.min(metrics.max, metrics.top));
          state.lastTop = clamped;
          state.anchorTop = clamped;
          state.dir = 0;
          return;
        }
        const delta = metrics.top - state.lastTop;
        if (delta === 0) {
          return;
        }
        if (Math.abs(delta) > metrics.viewport) {
          state.lastTop = metrics.top;
          state.anchorTop = metrics.top;
          state.dir = 0;
          return;
        }

        const nextDir: 1 | -1 = delta > 0 ? 1 : -1;
        if (state.dir !== nextDir) {
          state.anchorTop = state.lastTop;
          state.dir = nextDir;
        }
        state.lastTop = metrics.top;

        const travel = metrics.top - state.anchorTop;
        if (metrics.top <= NEAR_TOP_THRESHOLD) {
          requestFold(false);
          state.anchorTop = metrics.top;
        } else if (travel >= SCROLL_DELTA_THRESHOLD) {
          requestFold(true);
          state.anchorTop = metrics.top;
        } else if (travel <= -SCROLL_DELTA_THRESHOLD) {
          requestFold(false);
          state.anchorTop = metrics.top;
        }
      };

      const resetPointerFlag = () => {
        if (!pointerActivating) {
          return;
        }
        if (pointerResetTimer !== null) {
          window.clearTimeout(pointerResetTimer);
        }
        pointerResetTimer = window.setTimeout(() => {
          pointerResetTimer = null;
          pointerActivating = false;
        }, 0);
      };

      const capture = Boolean(containerSelector);
      host.addEventListener("scroll", onScroll, { passive: true, capture });
      window.addEventListener("pointerup", resetPointerFlag, { passive: true });
      window.addEventListener("pointercancel", resetPointerFlag, { passive: true });
      return () => {
        host.removeEventListener("scroll", onScroll, capture);
        window.removeEventListener("pointerup", resetPointerFlag);
        window.removeEventListener("pointercancel", resetPointerFlag);
        if (lockTimer !== null) {
          window.clearTimeout(lockTimer);
          lockTimer = null;
          locked = false;
        }
        if (pointerResetTimer !== null) {
          window.clearTimeout(pointerResetTimer);
          pointerResetTimer = null;
        }
        pointerActivating = false;
      };
    },
  );

  // Pointer presses fire focus before click; deferring pointer-triggered unfold
  // to click lets the first tap on a folded bar unfold without navigating.
  createEffect(focusContainer, (element) => {
    if (!element) {
      return;
    }

    const onPointerDownCapture = () => {
      pointerActivating = true;
      focusWithin = false;
    };

    const onFocusCapture = () => {
      if (pointerActivating) {
        return;
      }
      focusWithin = true;
      unfold();
    };

    const onBlurCapture = (event: FocusEvent) => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !element.contains(next)) {
        focusWithin = false;
      }
    };

    element.addEventListener("pointerdown", onPointerDownCapture, true);
    element.addEventListener("focus", onFocusCapture, true);
    element.addEventListener("blur", onBlurCapture, true);
    return () => {
      element.removeEventListener("pointerdown", onPointerDownCapture, true);
      element.removeEventListener("focus", onFocusCapture, true);
      element.removeEventListener("blur", onBlurCapture, true);
    };
  });

  const focusRef = (el: HTMLElement) => {
    setFocusContainer(el);
  };

  return {
    folded,
    unfold,
    focusRef,
  };
};
