// UI test: screenshots the popup and settings page in light and dark, and drives every entry
// point (popup switches and sliders, keyboard-shortcut actions, the right-click menu action,
// settings rows, import/export, reset) against a real page, checking the page reacts.
//   node test/ui.mjs     → test/out/ui/*.png
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(root, '..', 'extension');
const out = path.join(root, 'out', 'ui');
fs.mkdirSync(out, { recursive: true });

const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', req.url.split('?')[0]);
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.css') ? 'text/css' : 'text/html' });
  res.end(fs.readFileSync(f, 'utf8').replaceAll('CROSS', ''));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

fs.rmSync(path.join(root, '.profile-ui'), { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(path.join(root, '.profile-ui'), {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 }, acceptDownloads: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
const errors = [];
const check = (ok, msg) => { if (!ok) errors.push(msg); console.log(`${ok ? '✓' : '✗'} ${msg}`); };
const settings = () => sw.evaluate(() => globalThis.NP.loadSettings());
const wait = ms => new Promise(r => setTimeout(r, ms));

const site = await ctx.newPage();
await site.goto(`${base}/light.html`);
await wait(800);
const state = () => site.evaluate(() => ({ engine: document.documentElement.dataset.nightpages || null, state: document.documentElement.dataset.nightpagesState || null, bg: getComputedStyle(document.body).backgroundColor }));
const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u + '/*' }))[0].id, base);
check((await state()).state === 'transform', 'page is dark on install (default on)');

async function openPopup(scheme) {
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(`popup: ${e.message}`));
  await pg.emulateMedia({ colorScheme: scheme });
  await pg.setViewportSize({ width: 340, height: 600 });
  await pg.goto(E(`popup.html?tab=${tabId}`));
  await pg.waitForTimeout(600);
  return pg;
}

// ---------------------------------------------------------------- popup
let pg = await openPopup('light');
check(await pg.locator('#siteTitle').innerText() === '127.0.0.1', 'popup shows the site');
check((await pg.locator('#siteNote').innerText()) === 'On', `popup status says On (${await pg.locator('#siteNote').innerText()})`);
await pg.click('#siteRow');
await wait(700);
check((await settings()).siteList.includes('127.0.0.1') && !(await state()).engine, 'site switch turns the site off and restores the page');
await pg.click('#siteRow');
await wait(900);
check(!(await settings()).siteList.length && (await state()).state === 'transform', 'site switch turns it back on');
// Slider: brightness → saved and applied.
const slider = pg.locator('#sl-brightness');
await slider.fill('80'); await slider.dispatchEvent('change');
await wait(500);
check((await settings()).theme.brightness === 80, 'brightness slider saves');
// Theme: light
await pg.click('#scheme [data-v="light"]'); await wait(700);
check((await settings()).theme.scheme === 'light', 'theme switch saves light');
await pg.click('#scheme [data-v="dark"]'); await wait(500);
// Engine select
await pg.selectOption('#engine', 'filter'); await wait(700);
check((await state()).engine === 'filter', 'engine select switches the page to Filter');
await pg.selectOption('#engine', 'dynamic'); await wait(700);
// Only for this site
await pg.click('#onlySite'); await wait(300);
await pg.locator('#sl-sepia').fill('30'); await pg.locator('#sl-sepia').dispatchEvent('change'); await wait(400);
let s = await settings();
check(s.siteThemes['127.0.0.1']?.sepia === 30 && s.theme.sepia === 0, '“Only for this site” keeps adjustments per site');
await pg.click('#onlySite'); await wait(400);
check(!Object.keys((await settings()).siteThemes).length, 'turning “Only for this site” off removes them');
await pg.locator('#sl-brightness').dblclick(); await wait(400);
await pg.reload(); await pg.waitForTimeout(500);
await pg.screenshot({ path: `${out}/popup-light.png` });
// Schedule, straight from the popup
await pg.selectOption('#automation', 'night'); await wait(900);
const nightNow = await sw.evaluate(() => globalThis.NP.automationActive({ automation: 'night' }));
check((await settings()).automation === 'night' && !!(await state()).engine === nightNow, `popup: “At night” saves and applies (night now: ${nightNow})`);
check(/\d.*–.*\d/.test(await pg.locator('#scheduleInfo').innerText()), `popup: shows tonight’s hours (${await pg.locator('#scheduleInfo').innerText()})`);
for (const scheme of ['light', 'dark']) { await pg.emulateMedia({ colorScheme: scheme }); await pg.screenshot({ path: `${out}/popup-night-${scheme}.png` }); }
await pg.emulateMedia({ colorScheme: 'light' });
await pg.selectOption('#automation', 'time'); await wait(500);
await pg.fill('#timeStart', '00:00'); await pg.locator('#timeStart').dispatchEvent('change');
await pg.fill('#timeEnd', '23:59'); await pg.locator('#timeEnd').dispatchEvent('change'); await wait(800);
check((await settings()).timeEnd === '23:59' && (await state()).engine === 'dynamic', 'popup: set times can be edited and apply');
await pg.screenshot({ path: `${out}/popup-times-light.png` });
await pg.selectOption('#automation', 'off'); await wait(600);
check((await state()).engine === 'dynamic' && await pg.locator('#timesNote').isHidden(), 'popup: back to always on');
await sw.evaluate(() => chrome.storage.sync.remove(['timeStart', 'timeEnd'])); await wait(300);
// Global switch
await pg.click('#enabled'); await wait(700);
check(!(await state()).engine && (await settings()).enabled === false, 'global switch turns everything off');
await pg.screenshot({ path: `${out}/popup-off-light.png` });
await pg.click('#enabled'); await wait(700);
await pg.close();
pg = await openPopup('dark');
await pg.screenshot({ path: `${out}/popup-dark.png` });
await pg.close();

// Already-dark site: popup offers "Darken anyway".
await site.goto(`${base}/dark.html`); await wait(1500);
pg = await openPopup('light');
check(!(await pg.locator('#darkNote').isHidden()), 'already-dark site: popup offers Darken anyway');
await pg.screenshot({ path: `${out}/popup-darksite-light.png` });
await pg.click('#darkenAnyway'); await wait(900);
check((await state()).state === 'transform', 'Darken anyway darkens the page');
await pg.click('#undoForce'); await wait(400);
await pg.close();
await site.goto(`${base}/light.html`); await wait(800);

// ---------------------------------------------------------------- shortcuts & right-click menu
await sw.evaluate(() => globalThis.npToggleGlobal()); await wait(600);
check(!(await state()).engine, 'Alt+Shift+D action turns NightPages off');
const iconOff = await sw.evaluate(() => globalThis.npToolbarIcon);
await sw.evaluate(() => globalThis.npToggleGlobal()); await wait(600);
check((await state()).engine === 'dynamic', 'Alt+Shift+D action turns it back on');
check(iconOff === 'black-off', `toolbar icon shows the off glyph when off (${iconOff})`);
await site.bringToFront();
await sw.evaluate(t => chrome.tabs.get(t).then(tab => globalThis.npToggleSite(tab)), tabId); await wait(700);
check(!(await state()).engine, 'Alt+Shift+A / right-click action turns the site off');
await sw.evaluate(t => chrome.tabs.get(t).then(tab => globalThis.npToggleSite(tab)), tabId); await wait(700);
await sw.evaluate(() => globalThis.npSwitchEngine()); await wait(600);
check((await state()).engine === 'filter', 'switch-engine shortcut cycles to the next engine');
await sw.evaluate(() => chrome.storage.sync.set({ theme: { ...globalThis.NP.THEME_DEFAULTS } })); await wait(500);

// ---------------------------------------------------------------- automation
await sw.evaluate(() => chrome.storage.sync.set({ automation: 'time', timeStart: '00:00', timeEnd: '00:01' })); await wait(700);
const now = new Date();
const inWindow = now.getHours() === 0 && now.getMinutes() < 1;
check(!!(await state()).engine === inWindow, 'schedule: off outside the set hours');
// Night by time zone: the real page must match the sun in the zone the browser runs in, and the
// times must be right for known places and dates.
const night = await sw.evaluate(async () => {
  const NP = globalThis.NP, on = (zone, iso) => { const t = NP.nightTimes(new Date(iso), zone); return t; };
  await chrome.storage.sync.set({ automation: 'night' });
  return { now: NP.automationActive({ automation: 'night' }), here: NP.nightTimes(), utc: on('UTC', '2026-06-21T12:00'), polar: on('Arctic/Longyearbyen', '2026-12-21T12:00').polar, sunny: on('Arctic/Longyearbyen', '2026-06-21T12:00').polar,
    missing: Intl.supportedValuesOf('timeZone').filter(z => z !== 'UTC' && NP.timeZonePlace(z).lat == null) };
}); await wait(800);
check(!!(await state()).engine === night.now, `schedule: “at night” follows the time zone (${night.here.city || night.here.zone}, night now: ${night.now})`);
check(night.utc.sunset === 1140 && night.polar === 'night' && night.sunny === 'day', 'schedule: zones without a place and polar zones');
check(!night.missing.length, `schedule: every time zone has a place (${night.missing.join(' ') || 'all'})`);
await sw.evaluate(() => chrome.storage.sync.set({ automation: 'system' })); await wait(500);
check(!(await state()).engine, 'schedule: “system dark mode” is off while the system is light');
await site.emulateMedia({ colorScheme: 'dark' }); await wait(700);
check((await state()).engine === 'dynamic', 'schedule: turns on when the system switches to dark');
await site.emulateMedia({ colorScheme: 'light' });
await sw.evaluate(() => chrome.storage.sync.set({ automation: 'off' })); await wait(500);

// ---------------------------------------------------------------- settings page
for (const scheme of ['light', 'dark']) {
  const op = await ctx.newPage();
  op.on('pageerror', e => errors.push(`options: ${e.message}`));
  await op.emulateMedia({ colorScheme: scheme });
  await op.setViewportSize({ width: 1100, height: 900 });
  await op.goto(E('options.html')); await op.waitForTimeout(600);
  await op.screenshot({ path: `${out}/options-${scheme}.png` });
  await op.goto(E('options.html#sites')); await op.waitForTimeout(400);
  await op.screenshot({ path: `${out}/options-sites-${scheme}.png` });
  if (scheme === 'light') {
    await op.fill('#siteList input[name="v"]', 'https://www.Example.com/'); await op.press('#siteList input[name="v"]', 'Enter'); await wait(400);
    check((await settings()).siteList.includes('Example.com') || (await settings()).siteList.includes('example.com'), 'settings: add a site to the list');
    await op.click('#siteList [data-del="0"]'); await wait(300);
    check(!(await settings()).siteList.length, 'settings: remove a site');
    await op.click('#addFix'); await wait(300);
    await op.fill('.fix [data-f="pattern"]', '127.0.0.1'); await op.locator('.fix [data-f="pattern"]').dispatchEvent('change');
    await op.fill('.fix [data-f="css"]', '#title { outline: 3px solid red !important; }'); await op.locator('.fix [data-f="css"]').dispatchEvent('change'); await wait(700);
    check(await site.evaluate(() => getComputedStyle(document.getElementById('title')).outlineStyle) === 'solid', 'settings: a site fix applies to the page');
    await op.goto(E('options.html#site-fixes')); await op.waitForTimeout(300);
    await op.screenshot({ path: `${out}/options-fixes-light.png` });
    // Schedule rows appear for "Between set times".
    await op.selectOption('[data-k="automation"]', 'time'); await wait(300);
    check(await op.locator('[data-row="timeStart"]').isVisible(), 'settings: schedule shows time fields');
    await op.goto(E('options.html#schedule')); await op.waitForTimeout(300);
    await op.screenshot({ path: `${out}/options-schedule-light.png` });
    await op.selectOption('[data-k="automation"]', 'night'); await wait(400);
    check(/Time zone|time zone/.test(await op.locator('[data-row="automation"] small').innerText()), `settings: night schedule shows its hours (${await op.locator('[data-row="automation"] small').innerText()})`);
    await op.screenshot({ path: `${out}/options-night-light.png` });
    await op.selectOption('[data-k="automation"]', 'off'); await wait(300);
    // Font
    await op.click('[data-row="theme.useFont"]'); await wait(300);
    check((await settings()).theme.useFont === true, 'settings: font switch');
    // Export → import round trip
    const [dl] = await Promise.all([op.waitForEvent('download'), op.click('#export')]);
    const file = path.join(out, 'export.json'); await dl.saveAs(file);
    const exported = JSON.parse(fs.readFileSync(file, 'utf8'));
    check(exported.app === 'NightPages' && exported.settings.fixes.length === 1, 'settings: export writes a JSON backup');
    op.once('dialog', d => d.accept());
    await op.click('#reset'); await wait(600);
    check(!(await settings()).fixes.length && !(await settings()).theme.useFont, 'settings: reset restores defaults');
    await op.setInputFiles('#importFile', file); await wait(700);
    check((await settings()).fixes.length === 1, 'settings: import restores the backup');
    op.once('dialog', d => d.accept());
    await op.click('#reset'); await wait(400);
    // Search
    await op.fill('#q', 'sepia'); await wait(200);
    check(await op.locator('[data-row="theme.sepia"]').isVisible() && !(await op.locator('#schedule').isVisible()), 'settings: search filters rows');
    await op.screenshot({ path: `${out}/options-search-light.png` });
  }
  await op.close();
}

// ---------------------------------------------------------------- toolbar icon
await sw.evaluate(() => chrome.storage.sync.set({ toolbarIcon: 'white' })); await wait(500);
check(await sw.evaluate(() => globalThis.npToolbarIcon) === 'white', 'toolbar icon: white setting');
await sw.evaluate(() => chrome.storage.sync.remove('toolbarIcon')); await wait(500);
check(await sw.evaluate(() => globalThis.npToolbarIcon) === 'black', 'toolbar icon: black by default');

await ctx.close(); server.close();
console.log(errors.length ? `\n${errors.length} problem(s):\n` + errors.join('\n') : '\nall UI checks passed');
process.exit(errors.length ? 1 : 0);
