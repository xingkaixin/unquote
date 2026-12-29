import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../src/components/tooltip";

afterEach(cleanup);

const renderTooltip = (sideOffset?: number) =>
  render(() => (
    <TooltipProvider>
      <Tooltip defaultOpen>
        <TooltipTrigger>Trigger</TooltipTrigger>
        <TooltipContent
          class="custom-tooltip"
          {...(sideOffset === undefined ? {} : { sideOffset })}
        >
          Helpful text
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ));

describe("TooltipContent", () => {
  it("renders open tooltip content with the default offset", async () => {
    renderTooltip();

    expect(await screen.findByText("Helpful text")).toHaveClass("custom-tooltip");
  });

  it("accepts a custom side offset", async () => {
    renderTooltip(12);

    const content = await screen.findByText("Helpful text");
    expect(content.parentElement).toHaveStyle({ transform: "translate(0px, -12px)" });
  });

  it("ignores touch pointer enter while opening on mouse pointer enter", () => {
    render(() => (
      <TooltipProvider delay={0} closeDelay={0}>
        <Tooltip>
          <TooltipTrigger>Trigger</TooltipTrigger>
          <TooltipContent>Touch-safe tip</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    ));

    const trigger = screen.getByRole("button", { name: "Trigger" });
    fireEvent.pointerEnter(trigger, { pointerType: "touch" });
    flush();
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    flush();
    expect(screen.getByRole("tooltip")).toHaveTextContent("Touch-safe tip");
  });
});
