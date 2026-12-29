import { createEffect, createSignal } from "solid-js";
import {
  applyThemePreference,
  readThemePreference,
  themeMediaQuery,
  themeStorageKey,
  type Theme,
} from "../lib/theme-preference";

export const useThemePreference = () => {
  const [theme, setTheme] = createSignal<Theme>(readThemePreference());

  createEffect(theme, (currentTheme) => {
    try {
      localStorage.setItem(themeStorageKey, currentTheme);
    } catch {
      // Theme application must continue when persistence is unavailable.
    }
    if (currentTheme !== "system") {
      applyThemePreference(currentTheme);
      return;
    }

    const mediaQuery = window.matchMedia(themeMediaQuery);
    const applySystemTheme = (event: MediaQueryListEvent | MediaQueryList) => {
      applyThemePreference("system", event.matches);
    };
    applySystemTheme(mediaQuery);
    mediaQuery.addEventListener("change", applySystemTheme);
    return () => mediaQuery.removeEventListener("change", applySystemTheme);
  });

  return { theme, setTheme };
};
