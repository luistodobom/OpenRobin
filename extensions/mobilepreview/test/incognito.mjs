// Incognito check. Turns on "Allow in Incognito" (test-only, through chrome://extensions'
// private API, exactly what the Details toggle does), opens an incognito window and checks that:
//   • the incognito instance has its own service worker and its context menus;
//   • a preview opened from an incognito tab opens in that window and its devices load, with
//     the device user agent (page and request header) and framing allowed;
//   • its header rules belong to the incognito instance and go away with the window;
//   • the regular profile still previews normally.
//   node test/incognito.mjs
import { launch, fixtureServer, sleep } from './lib.mjs';

const results = [];
const check = (name, ok, detail = '') => { results.push({ ok: !!ok }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${String(detail).slice(0, 140)})` : ''}`); };
async function until(fn, ms = 20000, what = 'condition') {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) { const v = await fn().catch(() => null); if (v) return v; }
  throw new Error(`Timed out waiting for ${what}`);
}

const { server, base } = await fixtureServer();
const L = await launch({ name: 'incognito' });
const { ctx, id } = L;
try {
  const admin = await ctx.newPage();
  await admin.goto(`chrome://extensions/?id=${id}`);
  await admin.evaluate(async id => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true });
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, incognitoAccess: true });
  }, id);
  // Toggling incognito access reloads the extension; wake the regular worker again.
  const driver = await ctx.newPage();
  await until(() => driver.goto(L.E('options.html')).then(() => true), 15000, 'extension reload');
  const inIncognito = w => w.evaluate(() => chrome.extension.inIncognitoContext).catch(() => null);
  const worker = async want => { for (const w of ctx.serviceWorkers()) if ((await inIncognito(w)) === want) return w; return null; };
  const sw = await until(() => worker(false), 15000, 'regular service worker');
  check('incognito access allowed', await sw.evaluate(() => chrome.extension.isAllowedIncognitoAccess()));

  // An incognito window with a page that forbids framing.
  const pageUrl = `${base}/probe.html?xfo=1&incognito`;
  await sw.evaluate(u => chrome.windows.create({ incognito: true, url: u }), pageUrl);
  const isw = await until(() => worker(true), 15000, 'incognito service worker');
  check('separate incognito service worker', isw !== sw);
  check('context menus registered in incognito', await isw.evaluate(() => chrome.contextMenus.update('mp-page', {}).then(() => true, e => e.message)) === true);
  const iTab = await until(async () => (await isw.evaluate(u => chrome.tabs.query({ url: u }), pageUrl)).find(t => t.status === 'complete'), 15000, 'incognito page');

  // Same path as the toolbar button.
  const previewP = ctx.waitForEvent('page', { predicate: p => p.url().includes('preview.html'), timeout: 20000 });
  await isw.evaluate(t => globalThis.mpOpenPreview(t.url, t), iTab);
  const pv = await previewP;
  await pv.waitForFunction(() => window.mobilePreview?.instances.length && mobilePreview.instances.every(i => i.loaded), null, { timeout: 20000 });
  await sleep(500);
  const pTab = (await isw.evaluate(() => chrome.tabs.query({}))).find(t => (t.url || '').includes('preview.html'));
  check('preview opens next to the page in the incognito window', pTab?.incognito && pTab.windowId === iTab.windowId && pTab.index === iTab.index + 1, pTab && `${pTab.windowId}/${pTab.index}`);
  check('preview runs in the incognito instance', await pv.evaluate(() => chrome.extension.inIncognitoContext));
  check('regular instance cannot see the incognito tabs', !(await sw.evaluate(() => chrome.tabs.query({}))).some(t => t.incognito));

  const frame = pv.frames().find(f => f.url().startsWith(`${base}/probe.html`));
  check('page that forbids framing is shown in the device', !!frame, frame?.url());
  const probe = await frame.evaluate(async () => ({ ua: navigator.userAgent, touch: matchMedia('(pointer: coarse)').matches, echo: await (await fetch('/echo-ua')).text() }));
  check('device user agent and touch in the page', /iPhone/.test(probe.ua) && probe.touch, probe.ua.slice(0, 60));
  check('device user agent sent to the server', /iPhone/.test(probe.echo), probe.echo.split('\n')[0].slice(0, 60));
  const rules = await isw.evaluate(() => chrome.declarativeNetRequest.getSessionRules());
  check('header rules scoped to the incognito preview tab', rules.length > 0 && rules.every(r => r.condition.tabIds?.includes(pTab.id)), JSON.stringify(rules.map(r => r.condition.tabIds)));

  // Closing the incognito window removes the rules.
  await isw.evaluate(w => chrome.windows.remove(w), iTab.windowId).catch(() => {});
  await sleep(1500);
  const left = await (await worker(true))?.evaluate(() => chrome.declarativeNetRequest.getSessionRules()).catch(() => []) ?? [];
  check('rules removed with the incognito window', left.length === 0, JSON.stringify(left));

  // The regular profile still works.
  await sw.evaluate(() => chrome.storage.local.set({ layout: { devices: [{ id: 'pixel-9' }], zoom: 'fit' } }));
  const reg = await ctx.newPage();
  await reg.goto(L.E(`preview.html?url=${encodeURIComponent(`${base}/probe.html`)}`));
  await reg.waitForFunction(() => window.mobilePreview?.instances.length && mobilePreview.instances.every(i => i.loaded), null, { timeout: 20000 });
  const rf = reg.frames().find(f => f.url().startsWith(`${base}/probe.html`));
  check('regular profile still previews', /Android/.test(await rf.evaluate(() => navigator.userAgent)));
} catch (e) {
  check('no exceptions', false, e.message);
} finally {
  await ctx.close(); server.close();
}
const failed = results.filter(r => !r.ok).length;
console.log(failed ? `\n${failed} check(s) failed` : '\nall incognito checks passed');
process.exitCode = failed ? 1 : 0;
