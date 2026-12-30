import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AgentTimelinePane,
  timelineVirtualizationThreshold,
} from "../src/components/agent-timeline-pane";
import { I18nProvider } from "../src/i18n/context";
import type { AgentTimelineEvent } from "../src/lib/agent-session";

const scrollViewportHeight = 600;

const measuredRowHeight = 54;

const buildEvent = (index: number): AgentTimelineEvent => ({
  id: `event-${index}`,
  recordId: `record-${index}`,
  lineNumber: index + 1,
  category: "assistant",
  kind: "message",
  label: `Event ${index}`,
  preview: "",
  conversationItems: [],
});

const renderPane = (
  events: AgentTimelineEvent[],
  overrides: Partial<{
    highlightedRecordId: string | undefined;
    onSelectEvent: (eventId: string) => void;
  }> = {},
) => {
  const onSelectEvent = overrides.onSelectEvent ?? vi.fn();
  const view = render(() => (
    <I18nProvider>
      <AgentTimelinePane
        events={events}
        highlightedRecordId={overrides.highlightedRecordId}
        onSelectEvent={onSelectEvent}
      />
    </I18nProvider>
  ));
  return { onSelectEvent, ...view };
};

const timelineButtons = () => screen.getAllByRole("button", { name: /^Timeline:/ });

const timelineItem = (button: HTMLElement) => button.closest<HTMLElement>("[role='listitem']")!;

// jsdom has no layout engine: the virtualizer reads the scroll container's
// clientHeight for its viewport size and each row's getBoundingClientRect
// for its measured size, both of which default to 0 without this stub.
beforeEach(() => {
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(scrollViewportHeight);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
    width: 400,
    height: measuredRowHeight,
    top: 0,
    left: 0,
    right: 400,
    bottom: measuredRowHeight,
    x: 0,
    y: 0,
    toJSON: () => {},
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AgentTimelinePane", () => {
  it("renders every event without virtualizing below the threshold", () => {
    const events = Array.from({ length: 5 }, (_, index) => buildEvent(index));
    const { onSelectEvent } = renderPane(events, { highlightedRecordId: "record-2" });

    const buttons = timelineButtons();
    expect(buttons).toHaveLength(5);
    expect(screen.getByRole("list", { name: "Timeline" })).toBeInTheDocument();
    expect(timelineItem(buttons[2]!)).toHaveAttribute("aria-current", "true");
    expect(buttons[2]).toHaveClass("bg-accent-soft");
    expect(timelineItem(buttons[0]!)).not.toHaveAttribute("aria-current");
    expect(timelineItem(buttons[2]!)).not.toHaveAttribute("aria-setsize");

    fireEvent.click(buttons[0]!);
    expect(onSelectEvent).toHaveBeenCalledWith("event-0");
  });

  it("leads with the category, then the envelope type and line meta", () => {
    renderPane([{ ...buildEvent(0), preview: "a preview line", turnIndex: 2 }]);

    // dc:587 orders the row `category · type` so the column scans by kind, and
    // the accessible name has to carry the same order (WCAG 2.5.3).
    const [row] = timelineButtons();
    expect(row).toHaveTextContent(/^assistant· Event 0Line 1 · Turn 2$/);
    expect(row).toHaveAccessibleName("Timeline: assistant · Event 0");
    expect(screen.queryByText("a preview line")).not.toBeInTheDocument();
  });

  it("names the turn in the header only when the first event carries one", () => {
    const { unmount } = renderPane([buildEvent(0)]);
    expect(screen.getByText("Timeline")).toBeInTheDocument();
    expect(screen.queryByText("· Turn 1")).not.toBeInTheDocument();
    unmount();

    renderPane([{ ...buildEvent(0), turnIndex: 1 }]);
    expect(screen.getByText("· Turn 1")).toBeInTheDocument();
  });

  it("windows the rendered rows once events exceed the virtualization threshold", () => {
    const total = timelineVirtualizationThreshold + 340;
    const events = Array.from({ length: total }, (_, index) => buildEvent(index));
    renderPane(events);

    const buttons = timelineButtons();
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.length).toBeLessThan(total);
    expect(screen.getByText("· Event 0")).toBeInTheDocument();
    expect(screen.queryByText(`· Event ${total - 1}`)).not.toBeInTheDocument();
    for (const item of screen.getAllByRole("listitem")) {
      expect(item).toHaveAttribute("aria-setsize", String(total));
      expect(item).toHaveAttribute("aria-posinset", String(Number(item.dataset.index) + 1));
    }
  });

  it("selects a windowed row and reports the highlighted event as current", () => {
    const total = timelineVirtualizationThreshold + 40;
    const events = Array.from({ length: total }, (_, index) => buildEvent(index));
    const { onSelectEvent } = renderPane(events, { highlightedRecordId: "record-1" });

    const buttons = timelineButtons();
    const highlighted = screen.getByLabelText("Timeline: assistant · Event 1");
    expect(timelineItem(highlighted)).toHaveAttribute("aria-current", "true");

    fireEvent.click(buttons[0]!);
    expect(onSelectEvent).toHaveBeenCalled();
  });

  it("renders event timestamps and stays bounded when crossing above the virtualization threshold", () => {
    const smallEvents = [
      { ...buildEvent(0), timestamp: Date.parse("2026-04-01T10:20:30Z") },
      ...Array.from({ length: 4 }, (_, index) => buildEvent(index + 1)),
    ];
    const largeEvents = Array.from({ length: timelineVirtualizationThreshold + 120 }, (_, index) =>
      buildEvent(index),
    );
    const [events, setEvents] = createSignal(smallEvents);
    render(() => (
      <I18nProvider>
        <AgentTimelinePane
          events={events()}
          highlightedRecordId={undefined}
          onSelectEvent={vi.fn()}
        />
      </I18nProvider>
    ));
    flush();

    expect(timelineButtons()[0]!.textContent).toMatch(/Line 1/);

    setEvents(largeEvents);
    flush();

    expect(screen.getAllByRole("listitem").length).toBeLessThan(timelineVirtualizationThreshold);
  });
});
