import { render } from "@solidjs/web";
import { I18nProvider, UnquoteApp, useTranslation } from "@unquote/ui";
import { persistLocale } from "@unquote/ui/i18n";
import "@unquote/ui/styles.css";
import { initializeThemePreference } from "@unquote/ui/theme-preference";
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
  const i18n = useTranslation();
  return (
    <UnquoteApp
      changelogUrls={changelogPaths}
      chromeWebStoreUrl={CHROME_WEB_STORE_URL}
      edgeAddonsUrl={EDGE_ADDONS_URL}
      onAnalyticsEvent={(event) => trackAnalyticsEvent(event, analyticsPage)}
      renderWelcome={(controls, onSelectSample) => (
        <ImportWelcome
          locale={i18n.locale}
          t={i18n.t}
          copy={welcomeCopy[i18n.locale]}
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

const rootElement = document.getElementById("root")!;

// Clear build-time static fallback markup before mounting the Solid app.
rootElement.replaceChildren();

render(
  () => (
    <I18nProvider {...i18nProps}>
      <WebApp />
    </I18nProvider>
  ),
  rootElement,
);
