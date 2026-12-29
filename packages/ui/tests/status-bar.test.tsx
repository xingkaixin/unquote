import { cleanup, render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatusBar, type StatusBarProps } from "../src/components/status-bar";
import { I18nProvider } from "../src/i18n/context";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const renderBar = (overrides: Partial<StatusBarProps> = {}) => {
  const props: StatusBarProps = {
    summary: "3 total · 2 ok · 1 err",
    failedCount: 0,
    onSelectFailed: vi.fn(),
    maxDepth: 4,
    expandedNestedCount: 2,
    sourceStatus: undefined,
    sourceBusy: false,
    sourceProgress: null,
    hasData: true,
    onClear: vi.fn(),
    ...overrides,
  };
  const [barProps, setBarProps] = createSignal<StatusBarProps>(props);
  const rendered = render(() => (
    <I18nProvider>
      <StatusBar {...barProps()} />
    </I18nProvider>
  ));
  const update = (next: Partial<StatusBarProps>) => {
    setBarProps((current) => ({ ...current, ...next }));
    flush();
  };
  return { ...rendered, props, update };
};

describe("StatusBar source progress", () => {
  it.each([
    { progress: -1, scale: 0 },
    { progress: 0.42, scale: 0.42 },
    { progress: 2, scale: 1 },
  ])("renders determinate progress $progress as scaleX($scale)", ({ progress, scale }) => {
    const { container } = renderBar({
      sourceStatus: "Reading payload.json",
      sourceBusy: true,
      sourceProgress: progress,
    });
    const indicator = container.querySelector<HTMLElement>(".uq-motion-progress");

    expect(indicator).toHaveClass("w-full", "origin-left", "transition-transform");
    expect(indicator).toHaveStyle({ transform: `scaleX(${scale})` });
    expect(indicator?.style.width).toBe("");
  });

  it("preserves the indeterminate pulse without a determinate transform", () => {
    const { container } = renderBar({
      sourceStatus: "Reading payload.json",
      sourceBusy: true,
      sourceProgress: null,
    });
    const indicator = container.querySelector<HTMLElement>(".uq-motion-progress");

    expect(indicator).toHaveClass("uq-motion-pulse", "w-1/2", "animate-pulse");
    expect(indicator?.style.transform).toBe("");
  });
});

describe("StatusBar summary", () => {
  it("reports the parse summary, depth, and expanded nesting", () => {
    renderBar();

    expect(screen.getByText("3 total · 2 ok · 1 err")).toBeInTheDocument();
    expect(screen.getByText("max depth 4")).toBeInTheDocument();
    expect(screen.getByText("2 nested expanded")).toBeInTheDocument();
  });

  it("hides max depth when the available structure is only a lower bound", () => {
    renderBar({ maxDepth: null });

    expect(screen.queryByText(/max depth/)).not.toBeInTheDocument();
    expect(screen.getByText("2 nested expanded")).toBeInTheDocument();
  });

  it("offers the failed count as the only jump into the error filter", async () => {
    const user = userEvent.setup();
    const { props, update } = renderBar({ failedCount: 1 });

    await user.click(screen.getByRole("button", { name: "1 failed" }));
    expect(props.onSelectFailed).toHaveBeenCalledOnce();

    update({ failedCount: 0 });
    expect(screen.queryByRole("button", { name: /failed/ })).not.toBeInTheDocument();
  });

  it("announces a parse failure once, from a region that predates it", () => {
    // Reading a file mounts its own progress region, so the failure region has
    // to be identified by what it announces rather than by being the only one.
    const liveRegions = () => Array.from(document.querySelectorAll("[aria-live]"));
    const { container, update } = renderBar({
      failedCount: 0,
      sourceStatus: "Reading payload.jsonl",
      sourceBusy: true,
    });
    const mounted = liveRegions();

    update({ failedCount: 2, sourceStatus: "Reading payload.jsonl", sourceBusy: true });

    const announcing = liveRegions().filter((region) => region.textContent?.includes("2 failed"));
    expect(announcing).toHaveLength(1);
    // A live region only announces if it was in the DOM before its content
    // changed, so it cannot be mounted together with the failed count.
    expect(mounted).toContain(announcing[0]);
    expect(container.textContent?.match(/2 failed/g)).toHaveLength(1);
  });

  it("clears the loaded source", async () => {
    const user = userEvent.setup();
    const { props } = renderBar();

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(props.onClear).toHaveBeenCalledOnce();
  });

  it("hides the data-scoped readouts until a source is loaded", () => {
    renderBar({ hasData: false, summary: "No data loaded · waiting for import" });

    expect(screen.getByText("No data loaded · waiting for import")).toBeInTheDocument();
    expect(screen.queryByText("max depth 4")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();
    // The empty state disables the search field and ⌘K, so it must not
    // advertise their shortcuts (dc:319-326 gates the hints on hasData).
    expect(screen.queryByText("⌘K command palette")).not.toBeInTheDocument();
    expect(screen.queryByText("Enter jump to path")).not.toBeInTheDocument();
  });

  it.each([
    {
      locale: "en",
      paletteHint: "⌘K command palette",
      pathHint: "Enter jump to path",
      falseMatchHint: "prev/next match",
    },
    {
      locale: "zh-CN",
      paletteHint: "⌘K 命令面板",
      pathHint: "Enter 跳转路径",
      falseMatchHint: "上下匹配",
    },
  ])("advertises only registered shortcuts in $locale", (contract) => {
    localStorage.setItem("unquote-locale", contract.locale);
    const { container } = renderBar();

    expect(screen.getByText(contract.paletteHint)).toBeInTheDocument();
    expect(screen.getByText(contract.pathHint)).toBeInTheDocument();
    expect(container).not.toHaveTextContent(/[↑↓]/);
    expect(container).not.toHaveTextContent(contract.falseMatchHint);
  });

  it("renders store links whether or not a source is loaded", () => {
    renderBar({
      hasData: false,
      chromeWebStoreUrl: "https://chrome.example/extension",
      edgeAddonsUrl: "https://edge.example/extension",
    });

    for (const link of screen.getAllByRole("link", { name: /Extension$/ })) {
      expect(link).toHaveAttribute("target", "_blank");
      expect(link).toHaveAttribute("rel", "noreferrer");
    }
  });

  it.each([
    { locale: "en", label: "Product updates", href: "/changelog/" },
    { locale: "zh-CN", label: "更新日志", href: "/zh-CN/changelog/" },
    { locale: "ja", label: "更新履歴", href: "/ja/changelog/" },
  ])("renders the configured product updates link in $locale", ({ locale, label, href }) => {
    localStorage.setItem("unquote-locale", locale);
    renderBar({
      changelogUrls: {
        en: "/changelog/",
        "zh-CN": "/zh-CN/changelog/",
        ja: "/ja/changelog/",
      },
    });

    expect(screen.getByRole("link", { name: label })).toHaveAttribute("href", href);
  });
});
