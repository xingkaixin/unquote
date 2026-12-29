// @vitest-environment jsdom
import type { JSX } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OptionsRuntimeMessenger } from "../src/options-initial-input";
import { claimSelectionHandoffMessageType } from "../src/selection-handoff";

const mocks = vi.hoisted(() => {
  const disposers: Array<() => void> = [];
  return {
    disposers,
    initializeThemePreference: vi.fn(),
    getMessage: vi.fn(() => "Import failed. Please paste or open a file."),
    sendMessage: vi.fn<OptionsRuntimeMessenger["sendMessage"]>(),
  };
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- Track real render disposers created by the entrypoint so each test can unmount them.
vi.mock("@solidjs/web", async (importOriginal) => {
  const original = await importOriginal<typeof import("@solidjs/web")>();
  return {
    ...original,
    render: (code: () => JSX.Element, element: Element) => {
      const dispose = original.render(code, element);
      mocks.disposers.push(dispose);
      return dispose;
    },
  };
});

// oxlint-disable-next-line anti-slop/no-module-mocking -- Node tests cannot execute the bundled CSS entrypoint.
vi.mock("@unquote/ui/styles.css", () => ({}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- Observe initialization ordering at the extension entrypoint.
vi.mock("@unquote/ui/theme-preference", () => ({
  initializeThemePreference: mocks.initializeThemePreference,
}));

// oxlint-disable-next-line anti-slop/no-module-mocking -- jsdom has no extension APIs; the fake exercises browser events and storage behavior.
vi.mock("wxt/browser", () => ({
  browser: { runtime: { sendMessage: mocks.sendMessage }, i18n: { getMessage: mocks.getMessage } },
}));

const handoffId = "00000000-0000-4000-8000-000000000001";

const warningText = "Import failed. Please paste or open a file.";

const warningCount = () => document.querySelectorAll("[data-sonner-toast]").length;

const input = () => document.querySelector("textarea")?.value;

const openPage = async () => {
  vi.resetModules();
  // oxlint-disable-next-line anti-slop/no-module-mocking -- Rebind the lightweight UI stub after resetModules so Toaster shares the same solid-sonner module instance as the reloaded entrypoint.
  vi.doMock("@unquote/ui", async () => {
    const { createComponent } = await import("@solidjs/web");
    const { Toaster } = await import("solid-sonner");
    return {
      I18nProvider: (props: { children: JSX.Element }) => props.children,
      UnquoteApp: (props: { initialInput: string }) => {
        const textarea = document.createElement("textarea");
        textarea.setAttribute("aria-label", "Input");
        textarea.value = props.initialInput;
        return [textarea, createComponent(Toaster, { closeButton: true })];
      },
    };
  });
  await import("../entrypoints/options/main");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const { flush } = await import("solid-js");
  flush();
};

const reloadPage = async () => {
  mocks.disposers.pop()?.();
  await openPage();
};

describe("extension options entrypoint", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    document.body.innerHTML = '<div id="root"></div>';
    window.history.replaceState({ retained: true }, "", "/options.html");
  });

  afterEach(() => {
    for (const dispose of mocks.disposers.splice(0)) dispose();
  });

  it("imports the selection and clears only the handoff parameter before reload", async () => {
    window.history.replaceState({ retained: true }, "", `?handoff=${handoffId}&other=keep#editor`);
    mocks.sendMessage.mockResolvedValue("selected input");
    await openPage();
    expect(input()).toBe("selected input");
    expect(mocks.sendMessage).toHaveBeenCalledExactlyOnceWith({
      type: claimSelectionHandoffMessageType,
      handoffId,
    });
    expect(window.location.search).toBe("?other=keep");
    expect(window.location.hash).toBe("#editor");
    expect(window.history.state).toEqual({ retained: true });
    expect(warningCount()).toBe(0);

    await reloadPage();
    expect(input()).toBe("");
    expect(mocks.sendMessage).toHaveBeenCalledOnce();
    expect(warningCount()).toBe(0);
  });

  it.each(["?handoff=failed", `?handoff=${handoffId}`])(
    "renders one dismissible warning for %s and does not repeat it on reload",
    async (search) => {
      window.history.replaceState(null, "", search);
      mocks.sendMessage.mockResolvedValue("");
      await openPage();
      await new Promise((resolve) => setTimeout(resolve, 30));
      const { flush } = await import("solid-js");
      flush();
      expect(input()).toBe("");
      expect(document.body.textContent).toContain(warningText);
      expect(warningCount()).toBe(1);
      expect(document.querySelector("[data-close-button]")).not.toBeNull();
      expect(window.location.search).toBe("");
      await reloadPage();
      expect(warningCount()).toBe(0);
    },
  );

  it("opens normally without messaging or warning", async () => {
    await openPage();
    expect(input()).toBe("");
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(warningCount()).toBe(0);
  });
});
