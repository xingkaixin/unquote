import TranslateIcon from "@phosphor-icons/core/regular/translate.svg?solid";
import { For } from "solid-js";
import { useTranslation } from "../i18n/context";
import { localeRegistry, supportedLocales } from "../i18n/i18n";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";

export const LocaleToggle = () => {
  const i18n = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(triggerProps) => (
          <Button
            {...triggerProps}
            size="icon"
            class="uq-icon-button"
            aria-label={i18n.t("locale.toggle")}
          >
            <TranslateIcon class="size-4" />
          </Button>
        )}
      />
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={i18n.locale} onValueChange={i18n.setLocale}>
          <For each={supportedLocales}>
            {(optionLocale) => (
              <DropdownMenuRadioItem value={optionLocale}>
                {i18n.t(localeRegistry[optionLocale].label)}
              </DropdownMenuRadioItem>
            )}
          </For>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
