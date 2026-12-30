import { render } from "@solidjs/web";
import { I18nProvider, UnquoteApp, useTranslation } from "@unquote/ui";
import { persistLocale } from "@unquote/ui/i18n";
import "@unquote/ui/styles.css";
import { initializeThemePreference } from "@unquote/ui/theme-preference";
import { createEffect, createSignal } from "solid-js";
import { changelogPaths } from "./changelog-routes";
import { ImportWelcome, preparePreRenderedHome, welcomeExample } from "./import-welcome";
import { clearLegacySourceHash } from "./legacy-source-hash";
import {
  CHROME_WEB_STORE_URL,
  EDGE_ADDONS_URL,
  isHomeLocale,
  resolveHomeRuntime,
} from "./site-links";
import { trackAnalyticsEvent } from "./telemetry";
import { welcomeCopy } from "./welcome-copy";

initializeThemePreference();

clearLegacySourceHash(window.location, window.history);

const rawHomeLocale = document.documentElement.dataset.homeLocale;

const preRenderedLocale = rawHomeLocale && isHomeLocale(rawHomeLocale) ? rawHomeLocale : null;

const { analyticsPage, ...i18nProps } = resolveHomeRuntime(rawHomeLocale);

const rootElement = document.getElementById("root")!;

const preRenderedHome = preRenderedLocale ? preparePreRenderedHome(rootElement) : null;

if (!preRenderedHome) {
  rootElement.replaceChildren();
}

const WebApp = () => {
  const i18n = useTranslation();
  const [allowPreRendered, setAllowPreRendered] = createSignal(
    Boolean(preRenderedHome && i18n.locale === preRenderedLocale),
  );

  createEffect(
    () => i18n.locale === preRenderedLocale,
    (matches) => {
      if (!matches) {
        setAllowPreRendered(false);
      }
    },
  );

  createEffect(allowPreRendered, (active) => {
    if (!active && preRenderedHome && preRenderedHome.shell.parentNode === rootElement) {
      preRenderedHome.shell.remove();
    }
  });

  const activePreRendered = () =>
    allowPreRendered() && preRenderedHome?.shell.isConnected ? preRenderedHome : null;

  return (
    <UnquoteApp
      preRenderedShell={activePreRendered()}
      changelogUrls={changelogPaths}
      chromeWebStoreUrl={CHROME_WEB_STORE_URL}
      edgeAddonsUrl={EDGE_ADDONS_URL}
      onAnalyticsEvent={(event) => trackAnalyticsEvent(event, analyticsPage)}
      renderWelcome={(controls, onSelectSample) => (
        <ImportWelcome
          locale={i18n.locale}
          t={i18n.t}
          copy={welcomeCopy[i18n.locale]}
          preRendered={activePreRendered()}
          onSelectLocale={persistLocale}
          onTryExample={() =>
            onSelectSample({
              id: "welcome",
              label: welcomeCopy[i18n.locale].tryExample,
              value: welcomeExample.input,
              expandedPathsByRecord: [{ recordId: "record-1", paths: ["$.body"] }],
            })
          }
        >
          {controls}
        </ImportWelcome>
      )}
    />
  );
};

render(
  () => (
    <I18nProvider {...i18nProps}>
      <WebApp />
    </I18nProvider>
  ),
  rootElement,
);
