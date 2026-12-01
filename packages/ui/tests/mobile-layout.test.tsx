import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppHeader, type AppHeaderProps } from "../src/components/app-header";
import { MobileBottomTabs } from "../src/components/mobile-bottom-tabs";
import { TooltipProvider } from "../src/components/tooltip";
import { WorkspaceColumns } from "../src/components/workspace-columns";
import { I18nProvider } from "../src/i18n/context";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const baseHeaderProps = (overrides: Partial<AppHeaderProps> = {}): AppHeaderProps => ({
  enabled: false,
  isCompact: true,
  sourceName: null,
  changelogUrl: "/changelog/",
  onClear: vi.fn(),
  onOpenImport: vi.fn(),
  onOpenTable: vi.fn(),
  onOpenDiff: vi.fn(),
  outputView: null,
  jsonTabLabel: "JSONL",
  onOutputViewChange: vi.fn(),
  search: {
    query: "",
    matchCount: 0,
    currentMatchIndex: 0,
    disabled: false,
    onQueryChange: vi.fn(),
    onSubmitQuery: vi.fn(),
    onClearQuery: vi.fn(),
    onPrevMatch: vi.fn(),
    onNextMatch: vi.fn(),
  },
  onOpenCommandPalette: vi.fn(),
  theme: "system",
  onThemeChange: vi.fn(),
  copyBlocked: false,
  onCopyJsonl: vi.fn(),
  onCopyFormattedJson: vi.fn(),
  onExportJsonl: vi.fn(),
  onExportFormattedJson: vi.fn(),
  ...overrides,
});

describe("compact AppHeader", () => {
  it("hides disabled search and export controls in empty state", () => {
    render(
      <I18nProvider>
        <TooltipProvider>
          <AppHeader {...baseHeaderProps({ enabled: false })} />
        </TooltipProvider>
      </I18nProvider>,
    );

    expect(screen.getByText("UNQUOTE")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Search or jump" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change language" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch theme" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "More actions" })).toBeInTheDocument();
  });

  it("expands search on toggle and exposes command palette and Clear when loaded", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const onOpenCommandPalette = vi.fn();
    render(
      <I18nProvider>
        <TooltipProvider>
          <AppHeader
            {...baseHeaderProps({
              enabled: true,
              sourceName: "session.jsonl",
              outputView: "agent",
              onClear,
              onOpenCommandPalette,
            })}
          />
        </TooltipProvider>
      </I18nProvider>,
    );

    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Search or jump" })).not.toBeInTheDocument();

    const searchToggle = screen.getByRole("button", { name: "Toggle search" });
    expect(searchToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(searchToggle);
    expect(searchToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("textbox", { name: "Search or jump" })).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Commands" }));
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Open command panel" }));
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole("button", { name: "More actions" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Chinese (Simplified)" }));
    expect(screen.getByRole("button", { name: "更多操作" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "更多操作" }));
    await user.click(await screen.findByRole("menuitem", { name: "清空" }));
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("clears query when closing compact search and collapses when source is cleared", async () => {
    const user = userEvent.setup();
    const onClearQuery = vi.fn();
    const props = baseHeaderProps({
      enabled: true,
      sourceName: "session.jsonl",
      search: {
        ...baseHeaderProps().search,
        query: "error",
        onClearQuery,
      },
    });
    const { rerender } = render(
      <I18nProvider>
        <TooltipProvider>
          <AppHeader {...props} />
        </TooltipProvider>
      </I18nProvider>,
    );

    const searchToggle = screen.getByRole("button", { name: "Toggle search" });
    expect(searchToggle).toHaveAttribute("aria-expanded", "true");
    await user.click(searchToggle);
    expect(onClearQuery).toHaveBeenCalledOnce();

    rerender(
      <I18nProvider>
        <TooltipProvider>
          <AppHeader {...props} enabled={false} search={{ ...props.search, query: "" }} />
        </TooltipProvider>
      </I18nProvider>,
    );
    expect(screen.queryByRole("textbox", { name: "Search or jump" })).not.toBeInTheDocument();
  });

  it("announces reading progress inside the sticky compact header from a pre-mounted live region", () => {
    const props = baseHeaderProps({ enabled: false });
    const { container, rerender } = render(
      <I18nProvider>
        <TooltipProvider>
          <AppHeader {...props} />
        </TooltipProvider>
      </I18nProvider>,
    );
    const liveRegion = container.querySelector<HTMLElement>("[aria-live='polite']");
    expect(liveRegion).not.toBeNull();
    expect(liveRegion).toHaveClass("sr-only");

    rerender(
      <I18nProvider>
        <TooltipProvider>
          <AppHeader {...props} sourceStatus="Reading log.jsonl" sourceBusy sourceProgress={0.5} />
        </TooltipProvider>
      </I18nProvider>,
    );
    expect(liveRegion).not.toHaveClass("sr-only");
    expect(liveRegion).toHaveTextContent("Reading log.jsonl");
  });
});

describe("MobileBottomTabs scroll folding", () => {
  const setupScrollable = (onChange = vi.fn()) => {
    const utils = render(
      <I18nProvider>
        <main id="main-content">
          <div data-testid="scroller" className="overflow-y-auto" />
        </main>
        <MobileBottomTabs value="agent" jsonLabel="JSONL" onChange={onChange} />
      </I18nProvider>,
    );
    const scroller = screen.getByTestId("scroller");
    let scrollTop = 0;
    const scrollTo = vi.fn(({ top }: { top: number }) => {
      scrollTop = top;
    });
    Object.defineProperties(scroller, {
      scrollTop: {
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
        configurable: true,
      },
      scrollHeight: { value: 1600, configurable: true },
      clientHeight: { value: 600, configurable: true },
      scrollTo: { value: scrollTo, configurable: true },
    });
    const scrollByTo = (nextTop: number) => {
      scrollTop = nextTop;
      fireEvent.scroll(scroller);
    };
    return { ...utils, scroller, scrollTo, scrollByTo, onChange };
  };

  it("folds on scroll down, unfolds on tap without switching tabs, and scrolls active tab to top", async () => {
    const user = userEvent.setup();
    const { scrollByTo, scrollTo, onChange } = setupScrollable();
    const tablist = screen.getByRole("tablist", { name: "Views" });

    // First scroll records baseline, second scroll crosses >= 8px threshold past 48px near-top.
    scrollByTo(40);
    scrollByTo(120);
    expect(tablist).toHaveAttribute("data-folded", "");

    // Tapping an item while folded only unfolds without navigating or scrolling to top.
    await user.click(screen.getByRole("tab", { name: "Agent" }));
    expect(tablist).not.toHaveAttribute("data-folded");
    expect(onChange).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();

    // Tapping the active tab while unfolded scrolls the active pane back to top.
    await user.click(screen.getByRole("tab", { name: "Agent" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

    // Tapping another tab switches views.
    await user.click(screen.getByRole("tab", { name: "Trajectory" }));
    expect(onChange).toHaveBeenCalledWith("trajectory");
  });

  it("accumulates slow incremental scroll steps past the threshold to fold", () => {
    const { scrollByTo } = setupScrollable();
    const tablist = screen.getByRole("tablist", { name: "Views" });

    scrollByTo(40);
    for (let pos = 44; pos <= 200; pos += 4) {
      scrollByTo(pos);
    }
    expect(tablist).toHaveAttribute("data-folded", "");
  });

  it("supports roving tabindex, arrow keys, Home/End, and aria-controls", async () => {
    const user = userEvent.setup();
    setupScrollable();
    const agent = screen.getByRole("tab", { name: "Agent" });
    const trajectory = screen.getByRole("tab", { name: "Trajectory" });
    const jsonl = screen.getByRole("tab", { name: "JSONL" });

    expect(agent).toHaveAttribute("id", "uq-mobile-tab-agent");
    expect(agent).toHaveAttribute("tabindex", "0");
    expect(agent).toHaveAttribute("aria-controls", "uq-mobile-tabpanel");
    expect(trajectory).toHaveAttribute("tabindex", "-1");
    expect(jsonl).toHaveAttribute("tabindex", "-1");

    agent.focus();
    await user.keyboard("{ArrowRight}");
    expect(trajectory).toHaveFocus();
    expect(trajectory).toHaveAttribute("tabindex", "0");

    await user.keyboard("{End}");
    expect(jsonl).toHaveFocus();
    await user.keyboard("{Home}");
    expect(agent).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(jsonl).toHaveFocus();
  });

  it("unfolds when scrolling back near the top", () => {
    vi.useFakeTimers();
    try {
      const { scrollByTo } = setupScrollable();
      const tablist = screen.getByRole("tablist", { name: "Views" });

      scrollByTo(40);
      scrollByTo(120);
      expect(tablist).toHaveAttribute("data-folded", "");

      vi.advanceTimersByTime(350);
      scrollByTo(20);
      expect(tablist).not.toHaveAttribute("data-folded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores overscroll bounce, huge jumps, and folds while focused", () => {
    vi.useFakeTimers();
    try {
      const { scrollByTo } = setupScrollable();
      const tablist = screen.getByRole("tablist", { name: "Views" });
      const agentTab = screen.getByRole("tab", { name: "Agent" });

      // Overscroll bounce and >viewport jump are ignored.
      scrollByTo(40);
      scrollByTo(-10);
      expect(tablist).not.toHaveAttribute("data-folded");
      scrollByTo(800);
      expect(tablist).not.toHaveAttribute("data-folded");

      // Focus inside prevents folding; blur re-enables folding.
      fireEvent.focus(agentTab);
      scrollByTo(900);
      expect(tablist).not.toHaveAttribute("data-folded");
      fireEvent.blur(agentTab);

      // Queues unfold during the 320ms hold lock and commits once lock expires.
      scrollByTo(950);
      expect(tablist).toHaveAttribute("data-folded", "");
      // Bottom overscroll bounce (1000 -> 1020 -> 1000) must not unfold.
      vi.advanceTimersByTime(350);
      scrollByTo(1000);
      scrollByTo(1020);
      scrollByTo(1000);
      expect(tablist).toHaveAttribute("data-folded", "");

      scrollByTo(950);
      expect(tablist).not.toHaveAttribute("data-folded");
      vi.advanceTimersByTime(350);
      scrollByTo(980);
      expect(tablist).toHaveAttribute("data-folded", "");
      scrollByTo(920);
      expect(tablist).toHaveAttribute("data-folded", "");
      act(() => {
        vi.advanceTimersByTime(350);
      });
      expect(tablist).not.toHaveAttribute("data-folded");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("compact WorkspaceColumns", () => {
  it("collapses both side panes into top disclosures when bottomBarInset is set", () => {
    const { container } = render(
      <WorkspaceColumns
        isDesktop={false}
        isCompact
        bottomBarInset
        leftLabel="Timeline"
        rightLabel="Overview"
        rightWidth={280}
        left={<p>timeline-body</p>}
        center={<p>conversation-body</p>}
        right={<p>overview-body</p>}
      />,
    );

    const summaries = Array.from(container.querySelectorAll("details > summary")).map(
      (node) => node.textContent,
    );
    expect(summaries).toEqual(["Timeline", "Overview"]);
    const children = Array.from(container.firstElementChild!.children);
    expect(children[0]?.tagName).toBe("DETAILS");
    expect(children[1]?.tagName).toBe("DETAILS");
    expect(children[2]).toContainElement(screen.getByText("conversation-body"));
  });
});
