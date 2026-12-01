const icons = {
  "16": "icon16.png",
  "48": "icon48.png",
  "128": "icon128.png",
};

const permissions = ["alarms", "contextMenus", "storage", "clipboardRead"] as const;

export const createExtensionManifest = () => ({
  name: "__MSG_appName__",
  description: "__MSG_appDescription__",
  default_locale: "en",
  permissions: [...permissions],
  commands: {
    open_unquote: {
      suggested_key: {
        default: "Ctrl+Shift+U",
        mac: "Command+Shift+U",
      },
      description: "__MSG_openUnquote__",
    },
  },
  action: {
    default_icon: icons,
  },
  icons,
});
