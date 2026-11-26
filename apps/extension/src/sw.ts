/**
 * Service worker: side-panel wiring only (ADR-005). Holds no private data, performs no
 * network I/O (also blocked by the extension_pages CSP, which governs the SW), registers no
 * external message handlers.
 */
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});
