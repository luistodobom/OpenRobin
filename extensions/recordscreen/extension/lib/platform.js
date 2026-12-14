// Which browser we run in, and which optional browser features are available.
//
// The same source runs in Chrome, Firefox and Safari (see scripts/build.mjs, which writes a
// manifest per browser). The differences are detected from the APIs themselves:
//   • chrome.tabCapture — Chrome only: record the current tab without a picker ("This tab").
//   • chrome.offscreen  — Chrome only: the recorder runs in a hidden document, so the user
//                         stays on their page. Elsewhere it runs in a small recorder window
//                         (pages/recorder.html).
//                         (The offscreen document itself only gets chrome.runtime, so code
//                         that runs there must test BROWSER, not these feature flags.)
//   • chrome.downloads  — Chrome and Firefox; Safari has none, so files are saved through an
//                         <a download> link from the editor.
const scheme = (() => { try { return new URL(chrome.runtime.getURL('')).protocol; } catch { return ''; } })();

export const BROWSER = scheme === 'moz-extension:' ? 'firefox'
  : scheme === 'safari-web-extension:' ? 'safari'
  : 'chrome';
export const BROWSER_NAME = { chrome: 'Chrome', firefox: 'Firefox', safari: 'Safari' }[BROWSER];
export const IS_CHROME = BROWSER === 'chrome';

export const CAN_TAB_CAPTURE = !!chrome.tabCapture;
export const HAS_OFFSCREEN = !!chrome.offscreen;
export const CAN_DOWNLOAD = !!chrome.downloads;
// Chrome keeps incognito recordings in a separate extension instance ("incognito": "split").
// Firefox and Safari only offer "spanning" (one instance for both), so recordings made in
// private windows are tagged and deleted when the last private window closes (background.js).
export const SPLIT_INCOGNITO = IS_CHROME;
// Private window as seen from an extension page.
export const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;

// MediaRecorder container support (only meaningful in pages, the service worker has none).
const mr = globalThis.MediaRecorder;
export const MP4_TYPE = mr && ['video/mp4;codecs=avc1.640033,opus', 'video/mp4;codecs=avc1,opus', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4']
  .find(t => mr.isTypeSupported(t)) || '';
export const WEBM_TYPE = mr && ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
  .find(t => mr.isTypeSupported(t)) || '';
export const CAN_MP4 = !!MP4_TYPE;
