// Yield the main thread so long analysis or export loops keep the UI responsive.
export const yieldToMain = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export const defaultYieldSliceMs = 8;

export interface YieldController {
  shouldYield: () => boolean;
  yieldNow: (signal?: AbortSignal) => Promise<void>;
}

// Yields only after an elapsed time slice instead of on fixed iteration counts,
// avoiding Chromium's 4 ms nested timer clamp on fast loops while keeping long
// tasks bounded under slow CPUs.
export const createYieldController = (sliceMs = defaultYieldSliceMs): YieldController => {
  let deadline = performance.now() + sliceMs;
  return {
    shouldYield: () => performance.now() >= deadline,
    async yieldNow(signal?: AbortSignal) {
      signal?.throwIfAborted();
      await yieldToMain();
      signal?.throwIfAborted();
      deadline = performance.now() + sliceMs;
    },
  };
};
