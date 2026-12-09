// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). The differences are detected from the APIs themselves, never from
// the user agent (which MobilePreview itself changes inside the preview).
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';
export const EXT_ORIGIN = chrome.runtime.getURL('').replace(/\/$/, '');

// Header rules (device user agent, showing sites that forbid framing).
export const CAN_DNR = !!chrome.declarativeNetRequest?.updateSessionRules;
// Screen recording: getDisplayMedia + MediaRecorder. Region capture (recording exactly one
// device out of the tab) is Chrome-only; elsewhere the user picks a window or screen.
export const CAN_RECORD = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && typeof MediaRecorder !== 'undefined';
export const CAN_CROP_RECORDING = typeof globalThis.CropTarget !== 'undefined';
export const CAN_COPY_IMAGE = typeof ClipboardItem !== 'undefined';
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
