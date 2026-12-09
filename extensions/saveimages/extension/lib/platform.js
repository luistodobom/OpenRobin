// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). The differences are detected from the APIs themselves:
//   • chrome.downloads    — Chrome and Firefox. Safari has none, so files are saved through an
//                           <a download> link from an extension page, which needs the bytes.
//   • chrome.offscreen    — Chrome only: blob URLs for ZIP/converted files from the service
//                           worker. Firefox's background is an event page with a DOM.
//   • chrome.sidePanel    — Chrome's side panel; browser.sidebarAction is Firefox's sidebar.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';

export const CAN_DOWNLOAD = !!chrome.downloads;
// Somewhere to turn bytes into a downloadable URL from the background.
export const CAN_BG_BLOBS = !!chrome.offscreen || typeof document !== 'undefined';
const sidebar = globalThis.browser?.sidebarAction;
export const CAN_SIDE_PANEL = !!chrome.sidePanel?.open || !!sidebar?.open;
// Private window as seen from an extension page.
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;

/** Opens the side panel (Chrome) or sidebar (Firefox). Must run from a user gesture. */
export function openSidePanel(windowId) {
  if (chrome.sidePanel?.open) return chrome.sidePanel.open({ windowId });
  return sidebar.open();
}
