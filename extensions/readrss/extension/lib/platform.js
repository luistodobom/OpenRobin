// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). Differences are detected from the APIs themselves:
//   • chrome.notifications — Chrome and Firefox; Safari has none, so notification settings are hidden.
//   • chrome.offscreen     — Chrome only: plays the notification sound (a service worker can't).
//                            Firefox's background is an event page with a DOM and plays it directly.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';
export const IS_FIREFOX = BROWSER === 'firefox';

export const CAN_NOTIFY = !!chrome.notifications?.create;
export const CAN_SOUND = CAN_NOTIFY && (!!chrome.offscreen || typeof document !== 'undefined');
// Firefox closes the popup when a permission prompt opens, which loses the request; there the
// popup hands "Follow" over to the reader page, which can show the prompt.
export const POPUP_CAN_REQUEST_PERMISSIONS = !IS_FIREFOX;
export const CAN_TTS = typeof speechSynthesis !== 'undefined';
