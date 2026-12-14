// End-to-end tests: loads the unpacked extension into Playwright's Chromium, finds images on
// the fixtures through the real agent, saves them through the real background (downloads,
// ZIP, conversion, area capture), and drives the image list and editor pages.
//
//   node test/run.mjs            # fixtures
//   node test/run.mjs --web      # also real websites (see SPEC.md); screenshots in test/out/web
//   node test/run.mjs --headed
import { chromium } from 'playwright';
import { execFileSync } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(root, '.build');
const out = path.join(root, 'out');
const args = process.argv.slice(2);
const web = args.includes('--web');
const headed = args.includes('--headed');
const results = { checks: {}, failures: [] };
const check = (name, ok, info) => {
  results.checks[name] = { ok: !!ok, info };
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== undefined ? ` — ${typeof info === 'string' ? info : JSON.stringify(info)}` : ''}`);
  if (!ok) results.failures.push(name);
};

// Extension copy with host access granted up front (normally activeTab from a click, and
// per-site prompts for converting). test/shipped.mjs covers the real permission flow.
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(path.join(root, '..', 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'ui'), { recursive: true });

// Fixture server. {{OTHER}} is the same server under another origin (cross-origin images).
const TYPES = { '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const type = TYPES[path.extname(f)] || 'image/jpeg';
  res.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=60' });
  if (f.endsWith('.html')) return res.end(fs.readFileSync(f, 'utf8').replaceAll('{{OTHER}}', `http://localhost:${server.address().port}`));
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const profile = path.join(root, '.profile');
fs.rmSync(profile, { recursive: true, force: true });
const dlDir = path.join(out, 'downloads');
fs.mkdirSync(dlDir, { recursive: true });
fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
fs.writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ download: { default_directory: dlDir, prompt_for_download: false, directory_upgrade: true }, savefile: { default_directory: dlDir } }));
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: !headed, viewport: { width: 1280, height: 800 }, acceptDownloads: true,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
// Downloads go through Chrome's own flow (so the extension's folder and file names apply)
// into the profile's download folder. Playwright's own handling would rename them by GUID.
{ const p0 = ctx.pages()[0] || await ctx.newPage(); const cdp = await ctx.newCDPSession(p0); await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' }); }
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;
const errors = [];
// Errors of the extension's own pages (not of the websites being tested).
ctx.on('weberror', e => { if (e.page()?.url().startsWith('chrome-extension:')) errors.push(String(e.error())); });

const tabIdOf = url => sw.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url?.startsWith(u))?.id, url);
async function downloadsSince(t0, n, ms = 15000) {
  const end = Date.now() + ms;
  for (;;) {
    const items = await sw.evaluate(t => chrome.downloads.search({ startedAfter: new Date(t).toISOString() }), t0);
    const done = items.filter(i => i.state === 'complete');
    if (done.length >= n || Date.now() > end) return done.sort((a, b) => a.id - b.id);
    await new Promise(r => setTimeout(r, 200));
  }
}
const bytesOf = f => fs.readFileSync(f);
const magic = b => b.subarray(0, 4).toString('hex') === '89504e47' ? 'png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'jpg' : b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : b.subarray(0, 3).toString() === 'GIF' ? 'gif' : b.subarray(0, 2).toString('hex') === '504b' ? 'zip' : b.subarray(0, 5).toString() === '<svg ' ? 'svg' : '?';
const py = (code, ...a) => execFileSync('python3', ['-I', '-c', code, ...a]).toString().trim();
const imgSize = f => py('import sys; from PIL import Image; im=Image.open(sys.argv[1]); print(im.size[0], im.size[1])', f).split(' ').map(Number);

// ------------------------------------------------------------------ 1. finding images
const page = await ctx.newPage();
await page.goto(`${base}/gallery.html`);
await page.waitForLoadState('networkidle');
const tabId = await tabIdOf(`${base}/gallery.html`);
const scan = await sw.evaluate(id => globalThis.siScan(id), tabId);
const names = scan.items.map(i => (i.url.startsWith('data:') ? `data:${i.source}:${i.url.slice(5, 18)}` : i.url.replace(base, '').replace(/http:\/\/localhost:\d+/, 'OTHER')));
fs.writeFileSync(path.join(out, 'gallery-scan.json'), JSON.stringify(scan.items.map(i => ({ ...i, url: i.url.slice(0, 120) })), null, 2));
const expect = ['/img/hero-1600.jpg', '/img/hero-800.jpg', '/img/lazy-photo.jpg', '/img/picture.jpg', '/img/picture.webp', '/img/photo.webp', '/img/graphic.png', '/img/icon-32.png', '/img/pixel.gif', '/img/vector.svg', '/img/noext-image', 'OTHER/img/hero-400.jpg?cross=1', '/img/background.jpg', '/img/anim.gif', '/img/linked-full.jpg', '/img/linked-thumb.jpg', '/img/poster.jpg', '/img/in-shadow.png', '/img/in-frame.png', '/img/favicon.ico', '/img/wp-photo.jpg', '/img/wp-photo-300x200.jpg', '/img/Wiki_photo.jpg', '/img/220px-Wiki_photo.jpg'];
const missing = expect.filter(e => !names.includes(e));
check('scan: finds every kind of image', !missing.length, missing.length ? { missing, found: names } : `${names.length} images`);
check('scan: srcset gives the largest candidate, not the shown one', !names.includes('/img/hero-400.jpg'));
check('scan: inline SVG, canvas and blob images as data URLs', ['data:svg:image/svg+xml', 'data:other:image/png;bas', 'data:img:image/png;bas'].every(k => names.some(n => n.startsWith(k))), names.filter(n => n.startsWith('data:')));
check('scan: no CSS gradients', !names.some(n => n.includes('gradient')));
const bySrc = Object.fromEntries(scan.items.map(i => [i.url.replace(base, ''), i]));
check('scan: sources', bySrc['/img/background.jpg']?.source === 'background' && bySrc['/img/linked-full.jpg']?.source === 'link' && bySrc['/img/poster.jpg']?.source === 'other' && bySrc['/img/hero-800.jpg']?.source === 'img');
check('scan: sizes known for loaded images', bySrc['/img/graphic.png']?.w === 400 && bySrc['/img/graphic.png']?.h === 200 && bySrc['/img/hero-1600.jpg']?.w === 1600, { graphic: [bySrc['/img/graphic.png']?.w, bySrc['/img/graphic.png']?.h], hero: bySrc['/img/hero-1600.jpg']?.w });
check('scan: formats', bySrc['/img/photo.webp']?.format === 'webp' && bySrc['/img/vector.svg']?.format === 'svg' && bySrc['/img/favicon.ico']?.format === 'ico' && bySrc['/img/noext-image']?.format === null);
check('scan: page order', names.indexOf('/img/hero-1600.jpg') < names.indexOf('/img/lazy-photo.jpg') && names.indexOf('/img/lazy-photo.jpg') < names.indexOf('/img/in-frame.png'));
check('scan: leaves the page unchanged', await page.evaluate(() => !document.querySelector('[aria-hidden="true"][style*="2147483647"]') && scrollY === 0));

// ------------------------------------------------------------------ 2. saving
const pageInfo = { url: `${base}/gallery.html`, title: 'Gallery fixture' };
const item = u => scan.items.find(i => i.url.endsWith(u));
let t0 = Date.now() - 1000;
let res = await sw.evaluate(([items, p]) => globalThis.siSave(items, p, { convertTo: 'original', zip: false, folder: 'si-test/{domain}' }), [[item('/img/hero-1600.jpg'), item('/img/photo.webp'), item('/img/noext-image'), item('/img/vector.svg')], pageInfo]);
let dls = await downloadsSince(t0, 4);
const dlNames = dls.map(d => d.filename.split(/[\\/]/).slice(-3).join('/'));
check('save: original files, sub-folder, names (extension from the file type when the URL has none)', res.saved === 4 && ['si-test/127.0.0.1/hero-1600.jpg', 'si-test/127.0.0.1/photo.webp', 'si-test/127.0.0.1/noext-image.jpg', 'si-test/127.0.0.1/vector.svg'].every(n => dlNames.includes(n)), { res, dlNames });
check('save: bytes are the originals', dls.length === 4 && bytesOf(dls.find(d => d.filename.endsWith('hero-1600.jpg')).filename).equals(fs.readFileSync(path.join(root, 'fixtures/img/hero-1600.jpg'))));

t0 = Date.now();
res = await sw.evaluate(([items, p]) => globalThis.siSave(items, p, { convertTo: 'original', zip: false, naming: 'pattern', pattern: '{domain}-{n}' }), [[item('/img/graphic.png'), item('/img/anim.gif')], pageInfo]);
dls = await downloadsSince(t0, 2);
check('save: file name pattern', dls.map(d => path.basename(d.filename)).join() === '127.0.0.1-01.png,127.0.0.1-02.gif', dls.map(d => path.basename(d.filename)));

t0 = Date.now();
res = await sw.evaluate(([items, p]) => globalThis.siSave(items, p, { convertTo: 'jpg', zip: false }), [[item('/img/photo.webp'), item('/img/graphic.png'), item('/img/vector.svg')], pageInfo]);
dls = await downloadsSince(t0, 3);
const conv = dls.map(d => [path.basename(d.filename), magic(bytesOf(d.filename)), imgSize(d.filename).join('x')]);
check('convert: WebP/PNG/SVG → JPG', res.saved === 3 && conv.every(c => c[1] === 'jpg' && c[0].endsWith('.jpg')) && conv.find(c => c[0] === 'graphic.jpg')?.[2] === '400x200' && conv.find(c => c[0] === 'vector.jpg')?.[2] === '240x160', conv);
const corner = py('import sys; from PIL import Image; print(Image.open(sys.argv[1]).convert("RGB").getpixel((1,1)))', dls.find(d => d.filename.endsWith('graphic.jpg')).filename);
check('convert: transparent areas become white in JPG', /\(25[0-5], 25[0-5], 25[0-5]\)/.test(corner), corner);

t0 = Date.now();
res = await sw.evaluate(([items, p]) => globalThis.siSave(items, p, { convertTo: 'webp', zip: false }), [[item('/img/hero-800.jpg')], pageInfo]);
dls = await downloadsSince(t0, 1);
check('convert: JPG → WebP', dls[0] && magic(bytesOf(dls[0].filename)) === 'webp' && dls[0].filename.endsWith('hero-800.webp'), dls[0]?.filename);
t0 = Date.now();
res = await sw.evaluate(([items, p]) => globalThis.siSave(items, p, { convertTo: 'png', zip: false }), [[item('/img/photo.webp')], pageInfo]);
dls = await downloadsSince(t0, 1);
check('convert: WebP → PNG', dls[0] && magic(bytesOf(dls[0].filename)) === 'png', dls[0]?.filename);

t0 = Date.now();
const zipItems = scan.items.filter(i => i.source !== 'other' || i.url.startsWith('data:'));
res = await sw.evaluate(([items, p]) => globalThis.siSave(items, p, { convertTo: 'original', zip: true }), [zipItems, pageInfo]);
dls = await downloadsSince(t0, 1);
let zipInfo = null;
if (dls[0]) zipInfo = JSON.parse(py('import sys,zipfile,json,io; from PIL import Image; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None\nok=0\nfor n in z.namelist():\n  b=z.read(n)\n  try:\n    Image.open(io.BytesIO(b)).load(); ok+=1\n  except Exception: ok+=n.endswith(".svg")\nprint(json.dumps({"n":len(z.namelist()),"ok":ok,"names":z.namelist()}))', dls[0].filename));
check('zip: one valid ZIP named after the page, every entry an image', dls.length === 1 && path.basename(dls[0].filename) === 'Gallery fixture images.zip' && zipInfo?.n === res.saved && zipInfo.ok === zipInfo.n && res.failed === 0, { res, zipInfo, file: dls[0] && path.basename(dls[0].filename) });
check('zip: cross-origin image included', zipInfo?.names.includes('hero-400.jpg'), zipInfo?.names);

// ------------------------------------------------------------------ 3. area capture
t0 = Date.now();
const area = sw.evaluate(id => chrome.tabs.get(id).then(t => globalThis.siCaptureArea(t)), tabId);
await page.waitForSelector('[role="dialog"][aria-label^="Drag"]');
await page.mouse.move(100, 120); await page.mouse.down(); await page.mouse.move(300, 220, { steps: 5 }); await page.mouse.move(420, 360, { steps: 5 }); await page.mouse.up();
res = await area;
dls = await downloadsSince(t0, 1);
const areaSize = dls[0] ? imgSize(dls[0].filename) : null;
check('area capture: PNG of the dragged rectangle, overlay gone', res.saved === 1 && areaSize?.[0] === 320 && areaSize?.[1] === 240 && magic(bytesOf(dls[0].filename)) === 'png' && !(await page.$('[role="dialog"][aria-label^="Drag"]')), { res, areaSize });
// The page background left of the hero image is white: grey would mean the overlay was captured.
const areaPix = dls[0] && py('import sys; from PIL import Image; print(Image.open(sys.argv[1]).convert("RGB").getpixel((5,120)))', dls[0].filename);
check('area capture: selection overlay not in the image', areaPix === '(255, 255, 255)', areaPix);
const esc = sw.evaluate(id => chrome.tabs.get(id).then(t => globalThis.siCaptureArea(t)), tabId);
await page.waitForSelector('[role="dialog"][aria-label^="Drag"]');
await page.keyboard.press('Escape');
check('area capture: Escape cancels', (await esc).cancelled === true && !(await page.$('[role="dialog"][aria-label^="Drag"]')));

// ------------------------------------------------------------------ 3b. right-click menu
t0 = Date.now();
await sw.evaluate(([id, src, pageUrl]) => chrome.tabs.get(id).then(t => globalThis.siMenu({ menuItemId: 'save-jpg', srcUrl: src, pageUrl }, t)), [tabId, `${base}/img/photo.webp`, `${base}/gallery.html`]);
dls = await downloadsSince(t0, 1);
check('right-click: Save image as JPG', dls[0] && /^photo( \(\d+\))?\.jpg$/.test(path.basename(dls[0].filename)) && magic(bytesOf(dls[0].filename)) === 'jpg', dls[0]?.filename);
const tabsBefore = ctx.pages().length;
await sw.evaluate(id => chrome.tabs.get(id).then(t => globalThis.siMenu({ menuItemId: 'all' }, t)), tabId);
await sw.evaluate(([id, src]) => chrome.tabs.get(id).then(t => globalThis.siMenu({ menuItemId: 'edit', srcUrl: src }, t)), [tabId, `${base}/img/graphic.png`]);
await new Promise(r => setTimeout(r, 1500));
const opened = ctx.pages().slice(tabsBefore).map(p => p.url().replace(/^chrome-extension:\/\/\w+/, ''));
check('right-click: Show all images / Edit image open their pages', opened.some(u => u.startsWith(`/pages/images.html?tab=${tabId}`)) && opened.some(u => u.startsWith('/pages/studio.html?src=')), opened);
for (const p of ctx.pages().slice(tabsBefore)) await p.close();

// ------------------------------------------------------------------ 4. load more (lazy feeds)
const feed = await ctx.newPage();
await feed.goto(`${base}/infinite.html`);
await feed.waitForTimeout(300);
const feedTab = await tabIdOf(`${base}/infinite.html`);
const before = (await sw.evaluate(id => globalThis.siScan(id), feedTab)).items.length;
await feed.evaluate(() => scrollTo(0, 500));
const startY = await feed.evaluate(() => scrollY);
await sw.evaluate(async id => { await chrome.scripting.executeScript({ target: { tabId: id }, files: ['agent.js'] }); return (await chrome.scripting.executeScript({ target: { tabId: id }, func: () => globalThis.__saveImages.loadMore() }))[0].result; }, feedTab);
const after = (await sw.evaluate(id => globalThis.siScan(id), feedTab)).items.length;
check('load more: lazy feed images found after scrolling, scroll position restored', after === 12 && before < 12 && (await feed.evaluate(() => scrollY)) === startY, { before, after, y: await feed.evaluate(() => scrollY) });

// ------------------------------------------------------------------ 5. image list page (as a tab, and as the popup)
for (const scheme of ['light', 'dark']) {
  const ui = await ctx.newPage();
  ui.on('pageerror', e => errors.push(`images (${scheme}): ${e.message}`));
  await ui.emulateMedia({ colorScheme: scheme });
  await ui.setViewportSize({ width: 1100, height: 760 });
  await ui.goto(E(`images.html?tab=${tabId}`));
  await ui.waitForFunction(() => globalThis.siState?.().all.length > 0);
  await ui.waitForTimeout(800);
  await ui.screenshot({ path: `${out}/ui/list-${scheme}.png` });
  if (scheme === 'light') {
    const st = await ui.evaluate(() => { const s = siState(); return { all: s.all.length, visible: s.visible.map(v => v.url.split('/').pop()) }; });
    check('list: hides tiny images and smaller copies by default', !st.visible.includes('pixel.gif') && !st.visible.includes('wp-photo-300x200.jpg') && st.visible.includes('wp-photo.jpg') && !st.visible.includes('220px-Wiki_photo.jpg') && st.visible.includes('Wiki_photo.jpg'), st);
    check('list: broken/hidden counts in footer', /images? · \d+ hidden by filters/.test(await ui.textContent('#count')), await ui.textContent('#count'));
    // selection
    const tilesN = await ui.locator('.tile').count();
    await ui.locator('.tile').nth(0).click();
    await ui.locator('.tile').nth(3).click({ modifiers: ['Shift'] });
    check('list: click + shift-click selects a range', (await ui.evaluate(() => siState().selected.length)) === 4 && (await ui.textContent('#dlLabel')) === 'Download 4', await ui.textContent('#dlLabel'));
    await ui.screenshot({ path: `${out}/ui/list-selected.png` });
    await ui.click('#selAll');
    check('list: select all', (await ui.evaluate(() => siState().selected.length)) === tilesN);
    await ui.click('#selAll');
    // filters
    await ui.click('#sizeChip'); await ui.waitForTimeout(150);
    await ui.screenshot({ path: `${out}/ui/menu-size.png` });
    await ui.click('.presets [data-min="800"]'); await ui.waitForTimeout(200);
    const big = await ui.evaluate(() => siState().visible.map(v => v.w));
    check('filter: size 800 px +', big.length > 0 && big.every(w => w >= 800) && (await ui.textContent('#sizeChip')).includes('800'), big);
    await ui.keyboard.press('Escape');
    await ui.click('#typeChip'); await ui.waitForTimeout(150);
    await ui.screenshot({ path: `${out}/ui/menu-type.png` });
    await ui.keyboard.press('Escape');
    await ui.click('#clearFilters');
    await ui.click('#kindChip'); await ui.waitForTimeout(150);
    await ui.screenshot({ path: `${out}/ui/menu-kind.png` });
    await ui.locator('#kindChecks input[value="graphic"]').uncheck();
    await ui.locator('#kindChecks input[value="icon"]').uncheck();
    const photos = await ui.evaluate(() => siState().visible.map(v => v.url.split('/').pop()));
    check('filter: smart filter (photos only)', photos.includes('hero-1600.jpg') && !photos.includes('graphic.png') && !photos.includes('icon-32.png'), photos);
    await ui.keyboard.press('Escape');
    await ui.click('#clearFilters');
    await ui.fill('#q', 'wiki'); await ui.waitForTimeout(300);
    check('filter: URL text', (await ui.evaluate(() => siState().visible.map(v => v.url.split('/').pop()))).join() === 'Wiki_photo.jpg');
    await ui.fill('#q', ''); await ui.waitForTimeout(300);
    await ui.selectOption('#sort', 'size'); await ui.waitForTimeout(200);
    const sizes = await ui.evaluate(() => siState().visible.map(v => v.w * v.h));
    check('sort: largest first', sizes.every((v, i) => !i || sizes[i - 1] >= v));
    await ui.selectOption('#sort', 'position');
    await ui.click('#layout [data-v="list"]'); await ui.waitForTimeout(300);
    await ui.screenshot({ path: `${out}/ui/list-details.png` });
    await ui.click('#layout [data-v="s"]'); await ui.waitForTimeout(300);
    await ui.screenshot({ path: `${out}/ui/list-small.png` });
    await ui.click('#layout [data-v="m"]');
    // per-image menu
    await ui.locator('.tile').nth(0).hover();
    await ui.locator('.tile .more').nth(0).click(); await ui.waitForTimeout(150);
    await ui.screenshot({ path: `${out}/ui/menu-item.png` });
    await ui.click('#itemMenu [data-act="locate"]'); await ui.waitForTimeout(300);
    check('show on page: outline drawn over the image, then removed', await page.evaluate(() => [...document.querySelectorAll('div[aria-hidden="true"]')].some(d => d.style.zIndex === '2147483647')));
    await page.waitForTimeout(2000);
    check('show on page: outline removed', await page.evaluate(() => ![...document.querySelectorAll('div[aria-hidden="true"]')].some(d => d.style.zIndex === '2147483647')));
    // download from the UI: two selected images as a ZIP
    await ui.bringToFront();
    await ui.locator('.tile').nth(1).click(); await ui.locator('.tile').nth(2).click();
    await ui.check('#zip');
    t0 = Date.now();
    await ui.click('#download');
    dls = await downloadsSince(t0, 1);
    await ui.waitForTimeout(300);
    check('list: Download (2 selected, ZIP) from the page', dls.length === 1 && dls[0].filename.endsWith('.zip') && /Saved ZIP with 2 images/.test(await ui.textContent('.toast-wrap')), { file: dls[0]?.filename, toast: await ui.textContent('.toast-wrap') });
    await ui.screenshot({ path: `${out}/ui/list-saved.png` });
    await ui.uncheck('#zip');
    await ui.evaluate(() => chrome.storage.sync.clear());
  }
  await ui.close();

  // Popup (opened as a page; Chrome sizes the real one to the body)
  const pop = await ctx.newPage();
  pop.on('pageerror', e => errors.push(`popup (${scheme}): ${e.message}`));
  await pop.emulateMedia({ colorScheme: scheme });
  await pop.setViewportSize({ width: 780, height: 580 });
  await page.bringToFront();
  await pop.addInitScript(id => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async o => (o?.active ? [await chrome.tabs.get(id)] : q(o)); }, tabId);
  await pop.goto(E('images.html'));
  await pop.waitForFunction(() => globalThis.siState?.().visible.length > 0);
  await pop.waitForTimeout(800);
  await pop.screenshot({ path: `${out}/ui/popup-${scheme}.png` });
  await pop.close();

  // Side panel layout (narrow)
  const panel = await ctx.newPage();
  await panel.emulateMedia({ colorScheme: scheme });
  await panel.setViewportSize({ width: 380, height: 760 });
  await panel.addInitScript(id => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async o => (o?.active ? [await chrome.tabs.get(id)] : q(o)); }, tabId);
  await panel.goto(E('images.html?panel=1'));
  await panel.waitForFunction(() => globalThis.siState?.().visible.length > 0);
  await panel.waitForTimeout(800);
  await panel.screenshot({ path: `${out}/ui/panel-${scheme}.png` });
  await panel.close();

  // Settings
  const opt = await ctx.newPage();
  opt.on('pageerror', e => errors.push(`options (${scheme}): ${e.message}`));
  await opt.emulateMedia({ colorScheme: scheme });
  await opt.setViewportSize({ width: 1100, height: 1000 });
  await opt.goto(E('options.html')); await opt.waitForTimeout(400);
  await opt.screenshot({ path: `${out}/ui/options-${scheme}.png` });
  if (scheme === 'light') {
    check('options: pattern row only when naming = pattern', await opt.isHidden('[data-row="pattern"]'));
    await opt.selectOption('[data-k="naming"]', 'pattern'); await opt.waitForTimeout(150);
    check('options: pattern row shown after choosing a pattern', await opt.isVisible('[data-row="pattern"]') && (await sw.evaluate(() => chrome.storage.sync.get('naming'))).naming === 'pattern');
    await opt.fill('#q', 'sub-folder'); await opt.waitForTimeout(150);
    check('options: search', (await opt.locator('.row:visible').count()) === 1);
    await opt.evaluate(() => chrome.storage.sync.clear());
  }
  await opt.close();

  // Editor: rotate, crop, resize, save
  const st = await ctx.newPage();
  st.on('pageerror', e => errors.push(`studio (${scheme}): ${e.message}`));
  await st.emulateMedia({ colorScheme: scheme });
  await st.setViewportSize({ width: 1280, height: 800 });
  await st.goto(E(`studio.html?src=${encodeURIComponent(`${base}/img/hero-800.jpg`)}&to=png`));
  await st.waitForFunction(() => globalThis.siStudio?.get().w > 0);
  await st.screenshot({ path: `${out}/ui/studio-${scheme}.png` });
  if (scheme === 'light') {
    await st.click('#rotR');
    await st.click('#crop');
    const vb = await st.locator('#view').boundingBox();
    await st.mouse.move(vb.x + vb.width * 0.1, vb.y + vb.height * 0.1); await st.mouse.down();
    await st.mouse.move(vb.x + vb.width * 0.6, vb.y + vb.height * 0.5, { steps: 6 }); await st.mouse.up();
    await st.click('.scales [data-s="0.5"]');
    const ed = await st.evaluate(() => siStudio.get());
    await st.screenshot({ path: `${out}/ui/studio-cropped.png` });
    t0 = Date.now();
    await st.click('#save');
    dls = await downloadsSince(t0, 1);
    const sz = dls[0] && imgSize(dls[0].filename);
    check('editor: rotate + crop + 50% → saved PNG of that size', dls[0] && magic(bytesOf(dls[0].filename)) === 'png' && sz[0] === ed.outW && sz[1] === ed.outH && Math.abs(ed.outW - ed.crop.w / 2) <= 1 && ed.rot === 90, { ed, sz });
    await st.selectOption('#format', 'jpg'); await st.click('#reset');
    t0 = Date.now(); await st.click('#save'); dls = await downloadsSince(t0, 1);
    check('editor: reset + JPG keeps full size', dls[0] && magic(bytesOf(dls[0].filename)) === 'jpg' && imgSize(dls[0].filename).join() === '800,534', dls[0] && imgSize(dls[0].filename));
  }
  await st.close();
}

// ------------------------------------------------------------------ 6. toolbar icon setting
const iconNow = () => sw.evaluate(async () => { await new Promise(r => setTimeout(r, 400)); return globalThis.ptpToolbarIcon; });
const def = await iconNow();
await sw.evaluate(() => chrome.storage.sync.set({ toolbarIcon: 'white' }));
const white = await iconNow();
await sw.evaluate(() => chrome.storage.sync.remove('toolbarIcon'));
check('toolbar icon: black by default, white when chosen', def === 'black' && white === 'white' && (await iconNow()) === 'black', [def, white]);

// ------------------------------------------------------------------ 7. real websites
if (web) {
  const SITES = JSON.parse(fs.readFileSync(path.join(root, 'sites.json'), 'utf8'));
  const only = args.find(a => a.startsWith('--only='))?.slice(7);
  fs.mkdirSync(path.join(out, 'web'), { recursive: true });
  results.web = {};
  for (const site of SITES.filter(s => !only || s.name.includes(only))) {
    const p = await ctx.newPage();
    const r = { url: site.url };
    try {
      await p.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await p.waitForTimeout(3500);
      const id = await sw.evaluate(async () => (await chrome.tabs.query({})).sort((a, b) => b.id - a.id)[0].id);
      const t = Date.now();
      const sc = await sw.evaluate(i => globalThis.siScan(i), id);
      r.scanMs = Date.now() - t;
      r.found = sc.items.length;
      r.bySource = sc.items.reduce((m, i) => ({ ...m, [i.source]: (m[i.source] || 0) + 1 }), {});
      await p.screenshot({ path: path.join(out, 'web', `${site.name}-page.png`) });
      const ui = await ctx.newPage();
      await ui.setViewportSize({ width: 1100, height: 760 });
      await ui.goto(E(`images.html?tab=${id}`));
      await ui.waitForFunction(() => globalThis.siState && document.getElementById('state').dataset.kind !== 'loading', null, { timeout: 30000 });
      await ui.waitForTimeout(3000);
      const st = await ui.evaluate(() => { const s = siState(); return { shown: s.visible.length, broken: s.all.filter(i => i.broken).length, unknownSize: s.visible.filter(i => !i.w).length }; });
      Object.assign(r, st);
      await ui.screenshot({ path: path.join(out, 'web', `${site.name}-list.png`) });
      // Save the first three shown images as they are, and as one ZIP.
      const first = await ui.evaluate(() => siState().visible.slice(0, 3).map(i => ({ url: i.url, w: i.w, h: i.h, format: i.format, alt: i.alt })));
      if (first.length) {
        let t1 = Date.now();
        const sv = await sw.evaluate(([items, pg]) => globalThis.siSave(items, pg, { convertTo: 'original', zip: false, folder: '' }), [first, sc.page]);
        const d = await downloadsSince(t1, first.length, 20000);
        r.saved = sv.saved; r.files = d.map(x => [path.basename(x.filename), magic(bytesOf(x.filename)), x.fileSize]);
        t1 = Date.now();
        const zv = await sw.evaluate(([items, pg]) => globalThis.siSave(items, pg, { convertTo: 'jpg', zip: true }), [first, sc.page]);
        const z = await downloadsSince(t1, 1, 30000);
        r.zip = { ...zv, file: z[0] && path.basename(z[0].filename), entries: z[0] ? Number(py('import sys,zipfile; print(len(zipfile.ZipFile(sys.argv[1]).namelist()))', z[0].filename)) : 0 };
      }
      await ui.close();
      r.ok = r.found > 0 && r.shown > 0 && (!first.length || (r.saved === first.length && r.files.every(f => f[1] !== '?' || f[0].endsWith('.svg')) && r.zip.entries === r.zip.saved));
    } catch (e) { r.error = String(e.message || e).split('\n')[0]; r.ok = false; }
    await p.close();
    results.web[site.name] = r;
    check(`web: ${site.name}`, r.ok, r);
  }
}

check('no page errors', !errors.length, errors);
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
await ctx.close(); server.close();
console.log(`\n${Object.keys(results.checks).length - results.failures.length}/${Object.keys(results.checks).length} passed${results.failures.length ? `; failed: ${results.failures.join(', ')}` : ''}`);
process.exit(results.failures.length ? 1 : 0);
