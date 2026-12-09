// Toolbar (action) icon colour.
//
// Chrome doesn't let extensions see the toolbar's colours: there is no theme API, and its
// light/dark mode doesn't help because custom themes can make the toolbar light in dark mode
// (or the reverse). So the icon colour is simply a user setting (`toolbarIcon`):
//   • 'black' (default) — near-black glyph, for light toolbars;
//   • 'white'           — near-white glyph, for dark toolbars.
// When NightPages is turned off everywhere the glyph switches to its outline ("off") version.
import { getSettings } from './settings.js';

const path = file => ({
  16: `/icons/toolbar-${file}-16.png`,
  32: `/icons/toolbar-${file}-32.png`,
});
// File names: "light" = the glyph for light toolbars (black), "dark" = for dark toolbars (white).
const FILE = { black: 'light', white: 'dark' };

export async function syncActionIcon() {
  const s = await getSettings().catch(() => ({}));
  const glyph = s.toolbarIcon === 'white' ? 'white' : 'black';
  const off = s.enabled === false;
  globalThis.npToolbarIcon = glyph + (off ? '-off' : ''); // read by the UI test
  chrome.action.setTitle({ title: off ? 'NightPages (off)' : 'NightPages' }).catch?.(() => {});
  return chrome.action.setIcon({ path: path(FILE[glyph] + (off ? '-off' : '')) }).catch(() => {});
}

// Service-worker side. Safe to call on every service-worker start.
export function initThemeIcon() {
  syncActionIcon();
  chrome.storage.onChanged.addListener((c, area) => { if (area !== 'session' && (c.toolbarIcon || c.enabled || c.useSync)) syncActionIcon(); });
}
