import type { JSX } from "@solidjs/web";
import {
  createContext,
  createEffect,
  createMemo,
  createSignal,
  untrack,
  useContext,
} from "solid-js";
import { createTranslator, detectLocale, localeRegistry, persistLocale } from "./i18n";
import type { Locale, MessageKey } from "./i18n";

interface I18nContextValue {
  readonly locale: Locale;
  readonly t: (key: MessageKey, params?: Record<string, string | number>) => string;
  setLocale: (locale: Locale) => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export const I18nProvider = (props: {
  children: JSX.Element;
  initialLocale?: Locale | undefined;
}) => {
  const [locale, setLocaleState] = createSignal<Locale>(
    untrack(() => props.initialLocale) ?? detectLocale(),
  );

  createEffect(locale, (currentLocale) => {
    const previousLang = document.documentElement.getAttribute("lang");
    document.documentElement.lang = currentLocale;

    return () => {
      if (previousLang === null) {
        document.documentElement.removeAttribute("lang");
      } else {
        document.documentElement.lang = previousLang;
      }
    };
  });

  const translator = createMemo(() => createTranslator(localeRegistry[locale()].messages));

  const value: I18nContextValue = {
    get locale() {
      return locale();
    },
    t: (key, params) => translator()(key, params),
    setLocale: (next: Locale) => {
      persistLocale(next);
      setLocaleState(next);
    },
  };

  return <I18nContext value={value}>{props.children}</I18nContext>;
};

export const useTranslation = () => {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error("useTranslation must be used within an I18nProvider");
  }
  return ctx;
};
