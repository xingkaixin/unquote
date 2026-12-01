import { useCallback, useEffect, useRef, useState } from "react";
import type { FocusEvent } from "react";
import { prefersReducedMotion } from "../lib/motion-preference";

const SCROLL_DELTA_THRESHOLD = 8;

const NEAR_TOP_THRESHOLD = 48;

const FOLD_HOLD_MS = 320;

interface UseScrollFoldOptions {
  enabled: boolean;
  /** Selector for an internal scroll root (capture phase); omit to track window scroll. */
  containerSelector?: string;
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

export const useScrollFold = ({ enabled, containerSelector }: UseScrollFoldOptions) => {
  const [folded, setFolded] = useState(false);
  const foldedRef = useRef(false);
  const focusWithinRef = useRef(false);
  const pointerActivatingRef = useRef(false);
  const pointerResetTimerRef = useRef<number | null>(null);
  const lockTimerRef = useRef<number | null>(null);
  const lockedRef = useRef(false);
  const queuedRef = useRef<boolean | null>(null);
  const scrollStateByTargetRef = useRef(new WeakMap<EventTarget, ScrollState>());

  const commitFold = useCallback((next: boolean) => {
    if (foldedRef.current === next) {
      return;
    }
    foldedRef.current = next;
    setFolded(next);

    if (prefersReducedMotion()) {
      return;
    }

    lockedRef.current = true;
    queuedRef.current = null;
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
    }
    lockTimerRef.current = window.setTimeout(() => {
      lockTimerRef.current = null;
      lockedRef.current = false;
      const pending = queuedRef.current;
      queuedRef.current = null;
      if (
        pending !== null &&
        pending !== foldedRef.current &&
        !(pending && focusWithinRef.current)
      ) {
        commitFold(pending);
      }
    }, FOLD_HOLD_MS);
  }, []);

  const requestFold = useCallback(
    (next: boolean) => {
      if (next && focusWithinRef.current) {
        return;
      }
      if (lockedRef.current) {
        queuedRef.current = next;
        return;
      }
      commitFold(next);
    },
    [commitFold],
  );

  const unfold = useCallback(() => {
    queuedRef.current = null;
    if (lockTimerRef.current !== null) {
      window.clearTimeout(lockTimerRef.current);
      lockTimerRef.current = null;
      lockedRef.current = false;
    }
    commitFold(false);
  }, [commitFold]);

  useEffect(() => {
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
      const state = scrollStateByTargetRef.current.get(target);
      if (!state) {
        scrollStateByTargetRef.current.set(target, {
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
      if (!pointerActivatingRef.current) {
        return;
      }
      if (pointerResetTimerRef.current !== null) {
        window.clearTimeout(pointerResetTimerRef.current);
      }
      pointerResetTimerRef.current = window.setTimeout(() => {
        pointerResetTimerRef.current = null;
        pointerActivatingRef.current = false;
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
      if (lockTimerRef.current !== null) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
        lockedRef.current = false;
      }
      if (pointerResetTimerRef.current !== null) {
        window.clearTimeout(pointerResetTimerRef.current);
        pointerResetTimerRef.current = null;
      }
      pointerActivatingRef.current = false;
    };
  }, [containerSelector, enabled, requestFold, unfold]);

  // Pointer presses fire focus before click; deferring pointer-triggered unfold
  // to click lets the first tap on a folded bar unfold without navigating.
  const onPointerDownCapture = useCallback(() => {
    pointerActivatingRef.current = true;
    focusWithinRef.current = false;
  }, []);

  const onFocusCapture = useCallback(() => {
    if (pointerActivatingRef.current) {
      return;
    }
    focusWithinRef.current = true;
    unfold();
  }, [unfold]);

  const onBlurCapture = useCallback((event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !event.currentTarget.contains(next)) {
      focusWithinRef.current = false;
    }
  }, []);

  return {
    folded,
    unfold,
    focusHandlers: { onPointerDownCapture, onFocusCapture, onBlurCapture },
  };
};
