import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { cn } from "../lib/utils";

export interface SeparatorProps extends JSX.HTMLAttributes<HTMLDivElement> {
  orientation?: "horizontal" | "vertical";
}

export const Separator = (props: SeparatorProps) => {
  const rest = omit(props, "class", "orientation");
  const orientation = () => props.orientation ?? "horizontal";

  return (
    <div
      role="separator"
      aria-orientation={orientation()}
      class={cn(
        "shrink-0 bg-border",
        orientation() === "horizontal" ? "h-px w-full" : "h-full w-px",
        typeof props.class === "string" ? props.class : undefined,
      )}
      {...rest}
    />
  );
};
