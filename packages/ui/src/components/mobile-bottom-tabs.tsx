import { useEffect } from "react";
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

  return (
    <div className="uq-foot-bar sm:hidden" {...focusHandlers}>
      <nav
        role="tablist"
        aria-label={t("app.views")}
        data-folded={folded ? "" : undefined}
        className="uq-foot-capsule"
      >
        {tabs.map(({ id, label, Icon, translate }) => {
          const active = value === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              data-active={active ? "" : undefined}
              data-output-tab={id}
              translate={translate}
              className={`uq-foot-item flex-col gap-0.5 px-2 font-mono text-[10.5px] uppercase tracking-[var(--tracking-tag)] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                active ? "bg-accent text-white" : "text-text-secondary"
              }`}
              onClick={() => {
                if (folded) {
                  unfold();
                  return;
                }
                if (active) {
                  scrollActiveViewToTop();
                  return;
                }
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
