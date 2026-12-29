import { cleanup, render, screen, waitFor } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { flush, type ComponentProps } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImportDialog } from "../src/components/import-dialog";
import { I18nProvider } from "../src/i18n/context";

afterEach(cleanup);

const renderDialog = (overrides: Partial<ComponentProps<typeof ImportDialog>> = {}) => {
  const onClose = overrides.onClose ?? vi.fn();
  render(() => (
    <I18nProvider>
      <ImportDialog open dismissible {...overrides} onClose={onClose}>
        {overrides.children ?? <p>import panel</p>}
      </ImportDialog>
    </I18nProvider>
  ));
  flush();
  return { onClose };
};

describe("ImportDialog", () => {
  it("stays out of the tree while closed", () => {
    renderDialog({ open: false });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText("import panel")).not.toBeInTheDocument();
  });

  it("frames the import panel with its title and subtitle", async () => {
    renderDialog();
    const dialog = await screen.findByRole("dialog", { name: "Import data" });

    expect(dialog).toHaveAccessibleDescription("Paste text, choose a file, or drop one in");
    expect(screen.getByText("import panel")).toBeInTheDocument();
  });

  it("offers Back only when there is a workspace to go back to", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog();
    await screen.findByRole("dialog");

    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(onClose).toHaveBeenCalledOnce();

    cleanup();
    renderDialog({ dismissible: false });
    await screen.findByRole("dialog");
    expect(screen.queryByRole("button", { name: "Back" })).not.toBeInTheDocument();
  });

  it("closes on Escape even without a Back button", async () => {
    const user = userEvent.setup();
    const { onClose } = renderDialog({ dismissible: false });
    await screen.findByRole("dialog");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});
