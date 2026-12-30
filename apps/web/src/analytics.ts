export const analyticsConfig = {
  src: "https://umami.xingkaixin.me/script.js",
  websiteId: "65b7d2aa-b029-43fc-8a87-a62ca0f3f23d",
  domains: "unquote.xingkaixin.me",
  excludeHash: "true",
  performance: "true",
} as const;

export const analyticsBootstrapScript =
  '<script type="module" src="/src/analytics-bootstrap.ts"></script>';

export const addAnalytics = (html: string) =>
  html.replace("</body>", `${analyticsBootstrapScript}</body>`);

export const appendAnalyticsScript = (doc: Document = document) => {
  if (doc.querySelector(`script[src="${analyticsConfig.src}"]`)) {
    return null;
  }
  const script = doc.createElement("script");
  script.async = true;
  script.src = analyticsConfig.src;
  script.dataset.websiteId = analyticsConfig.websiteId;
  script.dataset.domains = analyticsConfig.domains;
  script.dataset.excludeHash = analyticsConfig.excludeHash;
  script.dataset.performance = analyticsConfig.performance;
  doc.head.appendChild(script);
  return script;
};

interface AnalyticsScheduleWindow {
  addEventListener(type: "load", listener: () => void, options: { once: boolean }): void;
  setTimeout(handler: () => void, timeout: number): void;
}

export const scheduleAnalytics = (
  doc: Document = document,
  win: AnalyticsScheduleWindow = window,
) => {
  // Append after load completes so a slow or unreachable analytics host cannot
  // delay DOMContentLoaded, load, or keep the browser loading indicator spinning.
  const deferInject = () => {
    win.setTimeout(() => {
      appendAnalyticsScript(doc);
    }, 0);
  };

  if (doc.readyState === "complete") {
    deferInject();
    return;
  }
  win.addEventListener("load", deferInject, { once: true });
};
