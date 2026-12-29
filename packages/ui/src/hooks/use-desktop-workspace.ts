import { createSignal, onSettled, type Accessor } from "solid-js";

const desktopWorkspaceQuery = "(min-width: 64rem)";

export const useDesktopWorkspace = (): Accessor<boolean> => {
  const mediaQuery = window.matchMedia(desktopWorkspaceQuery);
  const [isDesktop, setIsDesktop] = createSignal(mediaQuery.matches);

  onSettled(() => {
    const syncViewport = () => setIsDesktop(mediaQuery.matches);
    mediaQuery.addEventListener("change", syncViewport);
    return () => mediaQuery.removeEventListener("change", syncViewport);
  });

  return isDesktop;
};
