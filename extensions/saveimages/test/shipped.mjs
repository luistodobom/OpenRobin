// The extension exactly as shipped (no host access granted up front): what works with only
// the toolbar-click grant, and that everything needing more asks instead of failing.
//   node test/shipped.mjs
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build } from '../scripts/build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = build('chrome');
const out = path.join(root, 'out');
fs.mkdirSync(path.join(out, 'ui'), { recursive: true });
let fails = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? ` — ${JSON.stringify(info)}` : ''}`); if (!ok) fails++; };

const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
check('manifest: description ≤ 132 characters', mf.description.length <= 132, mf.description.length);
check('manifest: no host permissions, only optional ones', !mf.host_permissions && mf.optional_host_permissions?.join() === '<all_urls>');

const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', req.url.split('?')[0]);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.png') ? 'image/png' : 'image/jpeg' });
  res.end(f.endsWith('.html') ? fs.readFileSync(f, 'utf8').replaceAll('{{OTHER}}', `http://localhost:${server.address().port}`) : fs.readFileSync(f));
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = path.join(root, '.profile-shipped');
const dlDir = path.join(out, 'downloads-shipped');
fs.rmSync(profile, { recursive: true, force: true }); fs.rmSync(dlDir, { recursive: true, force: true });
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true }); fs.mkdirSync(dlDir, { recursive: true });
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: dlDir, prompt_for_download: false } }));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: true, viewport: { width: 1280, height: 800 },
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
{ const p0 = ctx.pages()[0] || await ctx.newPage(); await (await ctx.newCDPSession(p0)).send('Browser.setDownloadBehavior', { behavior: 'default' }); }
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];

const page = await ctx.newPage();
await page.goto(`${base}/gallery.html`);
await page.waitForLoadState('networkidle');
const tabId = await sw.evaluate(async () => (await chrome.tabs.query({})).sort((a, b) => b.id - a.id)[0].id);

// Without the toolbar click there is no access: the scan must say so (not crash or hang).
const scan = await sw.evaluate(id => globalThis.siScan(id).then(() => 'scanned', e => `${e.name}:${e.host}`), tabId);
// (Without access the browser hides the tab's address, so only "all sites" can be asked for.)
check('no access: scan asks for access', scan === 'NeedsAccess:null', scan);
const ui = await ctx.newPage();
await ui.goto(`chrome-extension://${extId}/pages/images.html?tab=${tabId}`);
await ui.waitForSelector('#stateAllow:not([hidden])');
check('no access: the list offers to allow access', (await ui.textContent('#stateAllow')) === 'Allow on all sites', await ui.textContent('#stateAllow'));
await ui.screenshot({ path: `${out}/ui/shipped-no-access.png` });

// Saving originals needs only the downloads permission.
const t0 = Date.now() - 500;
const res = await sw.evaluate(([b]) => globalThis.siSave([{ url: `${b}/img/hero-800.jpg` }, { url: `${b.replace('127.0.0.1', 'localhost')}/img/graphic.png` }], { url: b, title: 'x' }, { convertTo: 'original', zip: false }), [base]);
await new Promise(r => setTimeout(r, 1500));
const dls = await sw.evaluate(t => chrome.downloads.search({ startedAfter: new Date(t).toISOString(), state: 'complete' }), t0);
check('no access: originals still download (any site)', res.saved === 2 && dls.length === 2, { res, files: dls.map(d => path.basename(d.filename)) });
// Converting or zipping reads bytes: it must report the sites to ask for.
const conv = await sw.evaluate(([b]) => globalThis.siSave([{ url: `${b}/img/hero-800.jpg` }, { url: `${b.replace('127.0.0.1', 'localhost')}/img/graphic.png` }], { url: b, title: 'x' }, { convertTo: 'png', zip: true }), [base]);
check('no access: converting / ZIP asks for exactly the images’ sites', JSON.stringify(conv.needsAccess) === JSON.stringify(['http://127.0.0.1/*', 'http://localhost/*']) && conv.saved === 0, conv);

await ctx.close(); server.close();
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
