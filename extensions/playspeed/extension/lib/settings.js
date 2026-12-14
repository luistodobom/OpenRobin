// Central definition of user settings and their defaults (the values live in
// content/defaults.js, which the content script also loads).
import '../content/defaults.js';

export const DEFAULTS = globalThis.PS_DEFAULTS;
export const KEY_LABELS = globalThis.PS_KEY_LABELS;

export async function getSettings() {
  const stored = await chrome.storage.sync.get(null);
  return { ...DEFAULTS, ...stored, keys: { ...DEFAULTS.keys, ...(stored.keys || {}) } };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}
