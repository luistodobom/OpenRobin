// Model setup from extension pages (popup, settings, documents). Chrome only starts a model or
// language-pack download after a user gesture, and the service worker never has one, so on
// Chrome the download is started right here, in the page the user clicked in. Other engines
// download/load in the background, which reports progress through status().
import { ENGINE } from './platform.js';

export async function send(type, args = {}) {
  const r = await chrome.runtime.sendMessage({ type, ...args });
  if (!r?.ok) { const e = new Error(r?.error || 'No answer from ReWord'); e.name = r?.name || 'Error'; throw e; }
  return r.result;
}

export const status = () => send('status');

// Call from a click handler. Resolves when the model is ready.
export async function ensureModel(onProgress) {
  if (ENGINE === 'nano') {
    const { default: nano } = await import('./engine.js');
    return nano.prepare(onProgress);
  }
  await send('prepare');
  // poll the background for progress until ready
  for (let i = 0; ; i++) {
    const s = await status();
    if (s.state === 'ready') return;
    // a stale 'error' from the previous attempt can linger for a moment after a retry
    if (s.state === 'unavailable' || (s.state === 'error' && i > 2)) throw new Error(s.message || 'The model is unavailable.');
    if (s.progress != null) onProgress?.(s.progress);
    await new Promise(r => setTimeout(r, 500));
  }
}

// Call from a click handler before translating from `from` to `to`.
export async function ensureTranslation(from, to, onProgress) {
  if (!from || from === to) return;
  const st = await send('translationStatus', { from, to });
  if (st !== 'download') return;
  if (ENGINE === 'nano') {
    const { default: nano } = await import('./engine.js');
    await nano.prepareTranslation(from, to, onProgress);
  }
}
