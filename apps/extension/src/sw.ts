/**
 * Service worker: side-panel wiring only (ADR-005). Holds no private data, performs no
 * network I/O (also blocked by the extension_pages CSP, which governs the SW), registers no
 * external message handlers.
 *
 * The toolbar click is handled HERE (action.onClicked) rather than by
 * `openPanelOnActionClick`. A classic action click is what grants `activeTab` for that tab; on the
 * owner's real Chrome 158 the declarative panel-open path did not, so "Check this page" was refused
 * (inject_failed) on the live demo store (28 Nov 2026). sidePanel.open() is called inside the same
 * user gesture. No new permission: activeTab + sidePanel only, as before.
 */
chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});

chrome.action.onClicked.addListener((tab) => {
  if (tab.windowId === undefined) return;
  // Must stay synchronous up to this call: sidePanel.open() needs the click's user gesture.
  void chrome.sidePanel.open({ windowId: tab.windowId });
});
