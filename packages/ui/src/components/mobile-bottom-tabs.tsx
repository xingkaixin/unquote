import BracketsCurlyIcon from "@phosphor-icons/core/regular/brackets-curly.svg?solid";
import ChatsCircleIcon from "@phosphor-icons/core/regular/chats-circle.svg?solid";
import PathIcon from "@phosphor-icons/core/regular/path.svg?solid";
import { For, createEffect, createSignal } from "solid-js";
import { useScrollFold } from "../hooks/use-scroll-fold";
import { useTranslation } from "../i18n/context";
import { preferredScrollBehavior } from "../lib/motion-preference";
import type { OutputView } from "../lib/output-view";
import type { DomEvent } from "../lib/solid-events";

export interface MobileBottomTabsProps {
  value: OutputView;
  jsonLabel: string;
  onChange: (view: OutputView) => void;
}

const scrollActiveViewToTop = () => {
  const main = document.getElementById("main-content");
  if (!main) {
    return;
  }
  const behavior = preferredScrollBehavior();
  for (const el of main.querySelectorAll<HTMLElement>(".overflow-y-auto, [data-tree-scroller]")) {
    if (el.scrollTop > 0) {
      el.scrollTo({ top: 0, behavior });
    }
  }
};

export const MobileBottomTabs = (props: MobileBottomTabsProps) => {
  const { t } = useTranslation();
  let listEl: HTMLElement | undefined;
  const [focusedTab, setFocusedTab] = createSignal<OutputView | undefined>(undefined);
  const { folded, unfold, focusRef } = useScrollFold({
    enabled: true,
    containerSelector: "#main-content",
  });

  createEffect(
    () => props.value,
    () => {
      unfold();
    },
  );

  const tabs: ReadonlyArray<{
    id: OutputView;
    label: () => string;
    Icon: typeof ChatsCircleIcon;
    translate?: "no";
  }> = [
    { id: "agent", label: () => t("app.tab.agent"), Icon: ChatsCircleIcon },
    { id: "trajectory", label: () => t("app.tab.trajectory"), Icon: PathIcon },
    { id: "json", label: () => props.jsonLabel, Icon: BracketsCurlyIcon, translate: "no" },
  ];

  const tabbableId = () => focusedTab() ?? props.value;

  const handleKeyDown = (event: DomEvent<HTMLElement, KeyboardEvent>) => {
    if (!listEl) {
      return;
    }
    const buttons = Array.from(listEl.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const currentIndex = buttons.findIndex((button) => button === document.activeElement);
    if (currentIndex === -1) {
      return;
    }

    let nextIndex = -1;
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % buttons.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + buttons.length) % buttons.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = buttons.length - 1;
    }

    if (nextIndex !== -1) {
      event.preventDefault();
      unfold();
      const nextTab = tabs[nextIndex]?.id;
      if (nextTab) {
        setFocusedTab(nextTab);
      }
      buttons[nextIndex]?.focus();
    }
  };

  return (
    <div ref={focusRef} class="uq-foot-bar sm:hidden">
      <nav
        ref={(el) => {
          listEl = el;
        }}
        role="tablist"
        aria-label={t("app.views")}
        data-folded={folded() ? "" : undefined}
        class="uq-foot-capsule"
        onKeyDown={handleKeyDown}
        onFocusOut={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !listEl?.contains(next)) {
            setFocusedTab(undefined);
          }
        }}
      >
        <For each={tabs}>
          {(tab) => {
            const active = () => props.value === tab.id;
            return (
              <button
                id={`uq-mobile-tab-${tab.id}`}
                type="button"
                role="tab"
                aria-selected={active() ? "true" : "false"}
                aria-controls="uq-mobile-tabpanel"
                tabindex={tabbableId() === tab.id ? 0 : -1}
                data-active={active() ? "" : undefined}
                data-output-tab={tab.id}
                translate={tab.translate}
                class={`uq-foot-item flex-col gap-0.5 px-2 font-mono text-[10.5px] uppercase tracking-[var(--tracking-tag)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  active()
                    ? "border border-accent bg-accent-soft font-semibold text-text-primary"
                    : "text-text-secondary"
                }`}
                onFocus={() => setFocusedTab(tab.id)}
                onClick={() => {
                  if (folded()) {
                    unfold();
                    return;
                  }
                  if (active()) {
                    scrollActiveViewToTop();
                    return;
                  }
                  setFocusedTab(undefined);
                  props.onChange(tab.id);
                }}
              >
                {tab.Icon({ class: "size-4 shrink-0", "aria-hidden": "true" })}
                <span class="max-w-full truncate">{tab.label()}</span>
              </button>
            );
          }}
        </For>
      </nav>
    </div>
  );
};
