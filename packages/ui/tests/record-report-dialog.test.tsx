import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { flush } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";
import { parseInput } from "@unquote/core";
import { RecordReportDialog } from "../src/components/record-report-dialog";
import { I18nProvider } from "../src/i18n/context";
import { createTextSourceRevision } from "../src/lib/published-source";

afterEach(cleanup);

it("requires a current preview before export and invalidates it when redactions change", async () => {
  const user = userEvent.setup();
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  const text = '{"token":"secret"}';
  render(() => (
    <I18nProvider>
      <RecordReportDialog
        source={createTextSourceRevision(1, text, "json")}
        records={parseInput(text).records}
        activeLine={1}
        onClose={vi.fn()}
      />
    </I18nProvider>
  ));
  await screen.findByRole("dialog");
  expect(screen.getByRole("button", { name: "Copy Markdown" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Download JSONL" })).toBeDisabled();
  fireEvent.change(screen.getByRole("textbox", { name: "Redact paths, one per line" }), {
    target: { value: "$.token" },
  });
  flush();
  await user.click(screen.getByRole("button", { name: "Build preview" }));
  expect(await screen.findByText("1 records · 1 values redacted")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy Markdown" })).toBeEnabled();
  expect(screen.getByRole("button", { name: "Download JSONL" })).toBeEnabled();
  expect(screen.getByText(/# Unquote report/)).not.toHaveTextContent("secret");

  await user.click(screen.getByRole("button", { name: "Copy Markdown" }));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("# Unquote report"));
  expect(writeText).not.toHaveBeenCalledWith(expect.stringContaining("secret"));

  fireEvent.change(screen.getByRole("textbox", { name: "Redact paths, one per line" }), {
    target: { value: "$.other" },
  });
  flush();
  expect(screen.getByRole("button", { name: "Copy Markdown" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Download JSONL" })).toBeDisabled();
});
