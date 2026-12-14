// Settings for extension pages and the background (ES module wrapper around lib/sites.js).
// Settings live in storage.sync so they follow the browser profile; the user can turn that off
// ("Sync settings"), and then storage.local is used. `useSync` itself is always local.
import './color.js';
import './timezones.js';
import './sites.js';
const NP = globalThis.NP;
export { NP };
export const DEFAULTS = NP.DEFAULTS;
export const THEME_DEFAULTS = NP.THEME_DEFAULTS;

export const getSettings = () => NP.loadSettings();

async function area() {
  const { useSync } = await chrome.storage.local.get('useSync');
  return useSync !== false && chrome.storage.sync ? chrome.storage.sync : chrome.storage.local;
}

export async function setSettings(patch) {
  const a = await area();
  try { await a.set(patch); }
  catch (e) {
    // storage.sync has small per-item quotas (8 KB); large site fixes fall back to local storage.
    if (a === chrome.storage.sync && /quota/i.test(String(e?.message || e))) {
      const all = await chrome.storage.sync.get(null);
      await chrome.storage.local.set({ ...all, ...patch, useSync: false });
      throw new Error('Your settings are too large to sync, so they are now saved on this device only.');
    }
    throw e;
  }
}

export async function setTheme(patch) {
  const s = await getSettings();
  await setSettings({ theme: { ...s.theme, ...patch } });
}

export async function setUseSync(on) {
  const s = await getSettings();
  const data = Object.fromEntries(NP.SETTING_KEYS.map(k => [k, s[k]]));
  if (on) { await chrome.storage.sync.set(data); await chrome.storage.local.set({ useSync: true }); }
  else { await chrome.storage.local.set({ ...data, useSync: false }); }
}

export async function resetSettings() {
  const a = await area();
  await a.remove(NP.SETTING_KEYS);
}

export function exportSettings(s) {
  const data = Object.fromEntries(NP.SETTING_KEYS.map(k => [k, s[k]]));
  return JSON.stringify({ app: 'NightPages', version: 1, settings: data }, null, 2);
}

// Accepts our own export format; unknown keys are ignored.
export async function importSettings(text) {
  const j = JSON.parse(text);
  const src = j && j.settings ? j.settings : j;
  if (!src || typeof src !== 'object') throw new Error('Not a NightPages settings file.');
  const patch = {};
  for (const k of NP.SETTING_KEYS) {
    const v = src[k], d = DEFAULTS[k];
    if (v === undefined) continue;
    if (d === null || Array.isArray(d) ? (d === null || Array.isArray(v)) : typeof v === typeof d) patch[k] = v;
  }
  if (patch.theme) patch.theme = { ...THEME_DEFAULTS, ...patch.theme };
  if (!Object.keys(patch).length) throw new Error('No NightPages settings found in this file.');
  await setSettings(patch);
  return Object.keys(patch).length;
}

// Turn the dark theme on/off for the site of `url`. In private windows this is remembered only
// until the last private window closes (kept by the background in storage.session).
export async function toggleSite(url, { incognito = false } = {}) {
  const s = await getSettings();
  const host = NP.hostOf(url);
  if (incognito) {
    const cur = NP.resolve(s, url, { privateSites: await chrome.runtime.sendMessage({ type: 'privateSites' }) || {} });
    const on = !(cur.active || cur.reason === 'schedule');
    await chrome.runtime.sendMessage({ type: 'setPrivateSite', host, on });
    return on;
  }
  // "Darken anyway" overrides are cleared together with the site.
  const siteList = NP.toggleSiteList(s.siteList, url);
  await setSettings({ siteList });
  const r = NP.resolve({ ...s, siteList, enabled: true, automation: 'off' }, url);
  return r.active;
}
