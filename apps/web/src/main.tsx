import React from "react";
import ReactDOM from "react-dom/client";
import { I18nProvider, UnquoteApp, useTranslation } from "@unquote/ui";
import { persistLocale } from "@unquote/ui/i18n";
import { initializeThemePreference } from "@unquote/ui/theme-preference";
import "@unquote/ui/styles.css";
import { changelogPaths } from "./changelog-routes";
import { ImportWelcome, welcomeExample } from "./import-welcome";
import { clearLegacySourceHash } from "./legacy-source-hash";
import { CHROME_WEB_STORE_URL, EDGE_ADDONS_URL, resolveHomeRuntime } from "./site-links";
import { trackAnalyticsEvent } from "./telemetry";
import { welcomeCopy } from "./welcome-copy";

initializeThemePreference();

clearLegacySourceHash(window.location, window.history);

const { analyticsPage, ...i18nProps } = resolveHomeRuntime(
  document.documentElement.dataset.homeLocale,
);

const WebApp = () => {
  const { t, locale } = useTranslation();
  return (
    <UnquoteApp
      changelogUrls={changelogPaths}
      chromeWebStoreUrl={CHROME_WEB_STORE_URL}
      edgeAddonsUrl={EDGE_ADDONS_URL}
      onAnalyticsEvent={(event) => trackAnalyticsEvent(event, analyticsPage)}
      renderWelcome={(controls, onSelectSample) => (
        <ImportWelcome
          locale={locale}
          t={t}
          copy={welcomeCopy[locale]}
          onSelectLocale={persistLocale}
          onTryExample={() =>
            onSelectSample({
              id: "welcome",
              label: welcomeCopy[locale].tryExample,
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

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <I18nProvider {...i18nProps}>
      <WebApp />
    </I18nProvider>
  </React.StrictMode>,
);
