import { createSignal, onSettled, type Accessor } from "solid-js";

const compactViewportQuery = "(max-width: 639px)";

export const useCompactViewport = (): Accessor<boolean> => {
  const mediaQuery = window.matchMedia(compactViewportQuery);
  const [isCompact, setIsCompact] = createSignal(mediaQuery.matches);

  onSettled(() => {
    const syncViewport = () => setIsCompact(mediaQuery.matches);
    mediaQuery.addEventListener("change", syncViewport);
    return () => mediaQuery.removeEventListener("change", syncViewport);
  });

  return isCompact;
};
