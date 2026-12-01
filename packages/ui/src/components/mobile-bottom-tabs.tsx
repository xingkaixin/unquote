import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import BracketsCurlyIcon from "@phosphor-icons/core/regular/brackets-curly.svg?react";
import ChatsCircleIcon from "@phosphor-icons/core/regular/chats-circle.svg?react";
import PathIcon from "@phosphor-icons/core/regular/path.svg?react";
import { useTranslation } from "../i18n/context";
import { useScrollFold } from "../hooks/use-scroll-fold";
import { preferredScrollBehavior } from "../lib/motion-preference";
import type { OutputView } from "../lib/output-view";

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

export const MobileBottomTabs = ({ value, jsonLabel, onChange }: MobileBottomTabsProps) => {
  const { t } = useTranslation();
  const listRef = useRef<HTMLElement>(null);
  const [focusedTab, setFocusedTab] = useState<OutputView | undefined>(undefined);
  const { folded, unfold, focusHandlers } = useScrollFold({
    enabled: true,
    containerSelector: "#main-content",
  });

  useEffect(() => {
    unfold();
  }, [unfold, value]);

  const tabs: ReadonlyArray<{
    id: OutputView;
    label: string;
    Icon: typeof ChatsCircleIcon;
    translate?: "no";
  }> = [
    { id: "agent", label: t("app.tab.agent"), Icon: ChatsCircleIcon },
    { id: "trajectory", label: t("app.tab.trajectory"), Icon: PathIcon },
    { id: "json", label: jsonLabel, Icon: BracketsCurlyIcon, translate: "no" },
  ];

  const tabbableId = focusedTab ?? value;

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const list = listRef.current;
    if (!list) {
      return;
    }
    const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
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
    <div className="uq-foot-bar sm:hidden" {...focusHandlers}>
      <nav
        ref={listRef}
        role="tablist"
        aria-label={t("app.views")}
        data-folded={folded ? "" : undefined}
        className="uq-foot-capsule"
        onKeyDown={handleKeyDown}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node) || !listRef.current?.contains(next)) {
            setFocusedTab(undefined);
          }
        }}
      >
        {tabs.map(({ id, label, Icon, translate }) => {
          const active = value === id;
          return (
            <button
              key={id}
              id={`uq-mobile-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls="uq-mobile-tabpanel"
              tabIndex={tabbableId === id ? 0 : -1}
              data-active={active ? "" : undefined}
              data-output-tab={id}
              translate={translate}
              className={`uq-foot-item flex-col gap-0.5 px-2 font-mono text-[10.5px] uppercase tracking-[var(--tracking-tag)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active
                  ? "border border-accent bg-accent-soft font-semibold text-text-primary"
                  : "text-text-secondary"
              }`}
              onFocus={() => setFocusedTab(id)}
              onClick={() => {
                if (folded) {
                  unfold();
                  return;
                }
                if (active) {
                  scrollActiveViewToTop();
                  return;
                }
                setFocusedTab(undefined);
                onChange(id);
              }}
            >
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="max-w-full truncate">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
