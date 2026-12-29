import { render } from "@solidjs/web";
import { I18nProvider, UnquoteApp } from "@unquote/ui";
import "@unquote/ui/styles.css";
import { initializeThemePreference } from "@unquote/ui/theme-preference";
import { createEffect } from "solid-js";
import { browser } from "wxt/browser";
import { claimOptionsInitialInput } from "../../src/options-initial-input";
import { handoffQueryParameter } from "../../src/selection-handoff";

initializeThemePreference();

const OptionsApp = (props: { initialInput: string | null }) => {
  createEffect(
    () => props.initialInput,
    (initialInput) => {
      if (initialInput !== null) {
        return;
      }

      let active = true;
      void import("solid-sonner").then(({ toast }) => {
        if (!active) {
          return;
        }
        toast.error(browser.i18n.getMessage("selectionImportFailed"), {
          id: "selection-import-failed",
          duration: Infinity,
        });
      });

      return () => {
        active = false;
      };
    },
  );

  return (
    <UnquoteApp
      initialInput={props.initialInput ?? ""}
      toastHostActive={props.initialInput === null}
    />
  );
};

const initialize = async () => {
  const url = new URL(window.location.href);
  const initialInput = await claimOptionsInitialInput(url.search, browser.runtime);
  if (url.searchParams.has(handoffQueryParameter)) {
    url.searchParams.delete(handoffQueryParameter);
    window.history.replaceState(window.history.state, "", url.href);
  }
  const root = document.getElementById("root")!;
  render(
    () => (
      <I18nProvider>
        <OptionsApp initialInput={initialInput} />
      </I18nProvider>
    ),
    root,
  );
};

void initialize();
