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

export const useScrollFold = ({ enabled, containerSelector }: UseScrollFoldOptions) => {
  const [folded, setFolded] = useState(false);
  const foldedRef = useRef(false);
  const focusWithinRef = useRef(false);
  const lockTimerRef = useRef<number | null>(null);
  const lockedRef = useRef(false);
  const queuedRef = useRef<boolean | null>(null);
  const lastTopByTargetRef = useRef(new WeakMap<EventTarget, number>());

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
      const prev = lastTopByTargetRef.current.get(target);
      lastTopByTargetRef.current.set(target, metrics.top);
      if (prev === undefined) {
        return;
      }

      // Ignore overscroll bounce past top/bottom and programmatic >1-screen jumps.
      if (metrics.top < 0 || metrics.top > metrics.max) {
        return;
      }
      const delta = metrics.top - prev;
      if (Math.abs(delta) > metrics.viewport) {
        return;
      }

      if (metrics.top <= NEAR_TOP_THRESHOLD) {
        requestFold(false);
      } else if (delta >= SCROLL_DELTA_THRESHOLD) {
        requestFold(true);
      } else if (delta <= -SCROLL_DELTA_THRESHOLD) {
        requestFold(false);
      }
    };

    const capture = Boolean(containerSelector);
    host.addEventListener("scroll", onScroll, { passive: true, capture });
    return () => {
      host.removeEventListener("scroll", onScroll, capture);
      if (lockTimerRef.current !== null) {
        window.clearTimeout(lockTimerRef.current);
        lockTimerRef.current = null;
        lockedRef.current = false;
      }
    };
  }, [containerSelector, enabled, requestFold, unfold]);

  const onFocusCapture = useCallback(() => {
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
    focusHandlers: { onFocusCapture, onBlurCapture },
  };
};
