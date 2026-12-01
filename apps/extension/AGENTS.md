# Browser Extension Guide

The WXT extension reuses `UnquoteApp` in its options page. `entrypoints/background.ts` owns the
context menu, keyboard shortcut, action click, and selection handoff through
`browser.storage.session`.

## Browser Builds

- `wxt.config.ts` owns the extension manifest. `wxt.dev.config.ts` only changes the output
  directory.
- Keep manifest localization catalogs aligned across `en`, `zh_CN`, and `ja`.

## Verification

Use the extension package tests for background, distribution, and manifest behavior.
