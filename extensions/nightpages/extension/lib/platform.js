// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). The differences are detected from the APIs themselves:
//   • chrome.debugger  — Chrome only: high-resolution capture and the screenshot fallback.
//   • chrome.offscreen — Chrome only: blob URLs for auto-download from the service worker.
//                        Firefox's background is an event page with a DOM, so it exports directly.
//   • chrome.downloads — Chrome and Firefox; Safari has none, so files are saved through an
//                        <a download> link from the viewer and auto-download is unavailable.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';

export const CAN_HIRES = !!chrome.debugger;
export const CAN_DOWNLOAD = !!chrome.downloads;
// Auto-download needs both the downloads API and somewhere to create blob URLs.
export const CAN_AUTO_DOWNLOAD = CAN_DOWNLOAD && (!!chrome.offscreen || typeof document !== 'undefined');
// Chrome keeps incognito captures in a separate extension instance ("incognito": "split").
// Firefox and Safari only offer "spanning" (one instance for both), so captures made in private
// windows are tagged and deleted when the last private window closes (see background.js).
export const SPLIT_INCOGNITO = IS_CHROME;
// Private window as seen from an extension page (true in Chrome's split incognito instance,
// and in Firefox for extension pages opened in a private window).
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
