import type { ConfigEnv } from "wxt";
import { describe, expect, it } from "vitest";
import { createExtensionManifest } from "../src/distribution";
import baseConfig from "../wxt.config";
import devConfig from "../wxt.dev.config";

const manifestFor = (config: typeof baseConfig, browser: ConfigEnv["browser"]) => {
  const { manifest } = config;
  return typeof manifest === "function"
    ? manifest({ browser, manifestVersion: 3, mode: "production", command: "build" })
    : manifest;
};

describe("extension manifest policy", () => {
  it("declares the expected permissions, commands, locale, and icons", () => {
    const manifest = createExtensionManifest();

    expect(manifest.permissions).toEqual(["alarms", "contextMenus", "storage", "clipboardRead"]);
    expect(manifest.default_locale).toBe("en");
    expect(manifest.commands.open_unquote).toEqual({
      suggested_key: { default: "Ctrl+Shift+U", mac: "Command+Shift+U" },
      description: "__MSG_openUnquote__",
    });
    expect(manifest.icons).toEqual({
      "16": "icon16.png",
      "48": "icon48.png",
      "128": "icon128.png",
    });
    expect(manifest).not.toHaveProperty("options_ui");
  });
});

describe("build target configuration", () => {
  it("gives every target its own output directory", () => {
    expect(baseConfig.outDirTemplate).toBe("extension");
    expect(devConfig.outDirTemplate).toBe("dev-extension");
  });

  it("derives the dev manifest from the shipping one", () => {
    // The output directory is the only difference a target is allowed to
    // declare; anything else would be drift.
    expect(manifestFor(devConfig, "chrome")).toEqual(createExtensionManifest());
    expect(manifestFor(baseConfig, "chrome")).toEqual(createExtensionManifest());
  });

  it("targets manifest v3 on every build", () => {
    expect(baseConfig.manifestVersion).toBe(3);
    expect(devConfig.manifestVersion).toBe(3);
  });
});
