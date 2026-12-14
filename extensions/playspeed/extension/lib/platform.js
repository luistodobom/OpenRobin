// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). Differences are detected from the APIs themselves:
//   • chrome.tabCapture + chrome.offscreen — Chrome only: Tab audio mode.
//   • chrome.commands.openShortcutSettings — Firefox 137+: open its shortcut editor.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';

export const CAN_TAB_AUDIO = !!chrome.tabCapture?.getMediaStreamId && !!chrome.offscreen;
export const CAN_EDIT_SHORTCUTS = IS_CHROME || !!chrome.commands?.openShortcutSettings;
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
