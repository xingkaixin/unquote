import MonitorIcon from "@phosphor-icons/core/regular/monitor.svg?solid";
import MoonIcon from "@phosphor-icons/core/regular/moon.svg?solid";
import SunIcon from "@phosphor-icons/core/regular/sun.svg?solid";
import { Match, Switch } from "solid-js";
import { useTranslation } from "../i18n/context";
import { Button } from "./button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./dropdown-menu";

export interface ThemeToggleProps {
  theme: "system" | "light" | "dark";
  onChange: (theme: "system" | "light" | "dark") => void;
}

const ThemeIcon = (props: { theme: "system" | "light" | "dark" }) => (
  <Switch>
    <Match when={props.theme === "dark"}>
      <MoonIcon class="size-4" />
    </Match>
    <Match when={props.theme === "light"}>
      <SunIcon class="size-4" />
    </Match>
    <Match when={props.theme === "system"}>
      <MonitorIcon class="size-4" />
    </Match>
  </Switch>
);

export const ThemeToggle = (props: ThemeToggleProps) => {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(triggerProps) => (
          <Button
            {...triggerProps}
            size="icon"
            class="uq-icon-button"
            aria-label={t("theme.toggle")}
          >
            <ThemeIcon theme={props.theme} />
          </Button>
        )}
      />
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={props.theme}
          onValueChange={(value) => props.onChange(value)}
        >
          <DropdownMenuRadioItem value="light">
            <SunIcon class="mr-2 size-3.5" />
            {t("theme.light")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            <MoonIcon class="mr-2 size-3.5" />
            {t("theme.dark")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">
            <MonitorIcon class="mr-2 size-3.5" />
            {t("theme.system")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
