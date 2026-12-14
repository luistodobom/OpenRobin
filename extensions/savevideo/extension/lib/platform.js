// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (scripts/build.mjs writes a manifest per
// browser). Differences are detected from the APIs themselves:
//   • chrome.offscreen — Chrome only: a hidden document where streams are merged (service workers
//                        have no blob URLs). Firefox and Safari use an extension tab instead.
//   • chrome.downloads — Chrome and Firefox; Safari has none, so files are saved through an
//                        <a download> link from the extension tab.
//   • chrome.declarativeNetRequest session rules — send the page's Referer with our own requests.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';

export const CAN_OFFSCREEN = !!chrome.offscreen;
export const CAN_DOWNLOAD = !!chrome.downloads;
export const CAN_SHOW_FOLDER = !!chrome.downloads?.show;
export const CAN_SET_REFERER = !!chrome.declarativeNetRequest?.updateSessionRules;
// Private window as seen from an extension page.
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
