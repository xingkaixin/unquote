import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";
import { Tabs, TabsList, TabsTrigger } from "../src/components/tabs";

afterEach(cleanup);

describe("TabsTrigger", () => {
  it("elevates the active tab inside the segmented track", () => {
    render(() => (
      <Tabs value="json">
        <TabsList>
          <TabsTrigger value="agent">AGENT</TabsTrigger>
          <TabsTrigger value="json">JSONL</TabsTrigger>
        </TabsList>
      </Tabs>
    ));

    const active = screen.getByRole("tab", { name: "JSONL" });
    const inactive = screen.getByRole("tab", { name: "AGENT" });

    expect(active).toHaveClass(
      "data-active:bg-surface-100",
      "data-active:text-text-primary",
      "data-active:shadow-[var(--shadow-sm)]",
    );
    expect(active).toHaveAttribute("data-active");
    // The active surface is a data-active variant, so only the attribute tells
    // the two tabs apart: both carry the resting classes in their class list.
    expect(inactive).not.toHaveAttribute("data-active");
  });
});
