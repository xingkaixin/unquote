import { useEffect, useMemo, useState } from "react";

const compactViewportQuery = "(max-width: 639px)";

export const useCompactViewport = () => {
  const mediaQuery = useMemo(() => window.matchMedia(compactViewportQuery), []);
  const [isCompact, setIsCompact] = useState(mediaQuery.matches);

  useEffect(() => {
    const syncViewport = () => setIsCompact(mediaQuery.matches);
    mediaQuery.addEventListener("change", syncViewport);
    return () => mediaQuery.removeEventListener("change", syncViewport);
  }, [mediaQuery]);

  return isCompact;
};
