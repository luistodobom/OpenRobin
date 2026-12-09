// Which browser we run in, detected from the extension URL scheme (never the user agent).
// The same source runs in Chrome, Firefox and Safari (scripts/build.mjs writes a manifest per
// browser). ReplayDocs needs no browser-specific APIs; the differences are:
//   • private windows: Chrome gives incognito its own extension instance ("split"); Firefox and
//     Safari share one ("spanning"), so documents analysed in private windows are never saved;
//   • keyboard-shortcut settings live on a different page in each browser.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';
export const SPLIT_INCOGNITO = IS_CHROME;
// Private window as seen from an extension page (Chrome's split incognito instance, or a
// Firefox extension page opened in a private window).
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
