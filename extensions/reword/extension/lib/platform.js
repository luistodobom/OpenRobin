// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). The browser is detected from the extension URL scheme, never the
// user agent; each engine then checks its own model's availability at run time.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';

// Which on-device model this browser uses (see lib/engines/*):
//   • Chrome: Gemini Nano through the built-in AI APIs (LanguageModel, Translator, LanguageDetector).
//   • Safari: Apple's on-device Foundation Model, reached through ReWord's own app extension
//             (runtime.sendNativeMessage → SafariWebExtensionHandler.swift).
//   • Firefox: Gemma, open weights, run by ONNX Runtime Web inside the extension (downloaded once).
export const ENGINE = BROWSER === 'safari' ? 'apple' : BROWSER === 'firefox' ? 'gemma' : 'nano';
export const ENGINE_NAME = { nano: 'Gemini Nano', apple: 'Apple Intelligence', gemma: 'Gemma' }[ENGINE];
// Firefox and Safari only support "spanning" incognito; ReWord keeps nothing per window, so the
// same instance serves private windows (nothing is stored from them).
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
export const CAN_SHORTCUT_SETTINGS = IS_CHROME || !!chrome.commands?.openShortcutSettings;
