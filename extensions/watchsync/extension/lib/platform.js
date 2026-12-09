// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (scripts/build.mjs writes a manifest per
// browser). Differences are detected from the APIs themselves, never from the user agent.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';
// Video chat needs camera access from the sidebar frame. All three engines support it, but it
// depends on the site not forbidding camera use in frames (Permissions-Policy); see party.js.
export const CAN_MEDIA = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
export const CAN_CONTEXT_MENUS = !!chrome.contextMenus;
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
