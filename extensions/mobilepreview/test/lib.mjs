// Shared test helpers: load the extension in Playwright's Chromium, a fixture server.
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });

/**
 * Launches Chromium with the extension. grant = true adds <all_urls> to host_permissions of a
 * copy of the extension (headless can't click the permission prompt); grant = false loads the
 * extension exactly as shipped.
 */
export async function launch({ grant = true, name = 'run', headed = false, viewport = { width: 1400, height: 900 }, scale = 1, args = [] } = {}) {
  const src = path.join(root, '..', 'extension');
  let ext = src;
  if (grant) {
    ext = path.join(root, `.build-${name}`);
    fs.rmSync(ext, { recursive: true, force: true });
    fs.cpSync(src, ext, { recursive: true });
    const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
    mf.host_permissions = ['<all_urls>'];
    fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
  }
  const profile = path.join(root, `.profile-${name}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: !headed, viewport, deviceScaleFactor: scale,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...args],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  return { ctx, sw, id, E: p => `chrome-extension://${id}/pages/${p}` };
}

export async function fixtureServer() {
  const dir = path.join(root, 'fixtures');
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/echo-ua') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end(req.headers['user-agent'] + '\n' + (req.headers['sec-ch-ua-mobile'] || '') + '\n' + (req.headers['sec-ch-ua-platform'] || '')); }
    const f = path.join(dir, decodeURIComponent(u.pathname));
    if (!f.startsWith(dir) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    const headers = { 'content-type': f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' };
    // Like many real sites: forbid being framed.
    if (u.searchParams.has('xfo')) { headers['x-frame-options'] = 'DENY'; headers['content-security-policy'] = "frame-ancestors 'none'"; }
    res.writeHead(200, headers);
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/** Opens the preview tab for url and waits until every device has loaded a page. */
export async function openPreview(L, url, { devices, wait = true } = {}) {
  if (devices) await L.sw.evaluate(d => chrome.storage.local.set({ layout: { devices: d, zoom: 'fit' } }), devices);
  const p = await L.ctx.newPage();
  await p.goto(L.E(`preview.html${url ? `?url=${encodeURIComponent(url)}` : ''}`));
  if (wait) await waitLoaded(p);
  return p;
}
export async function waitLoaded(p, ms = 20000) {
  await p.waitForFunction(() => window.mobilePreview?.instances.length && window.mobilePreview.instances.every(i => i.loaded || i.slot?.querySelector('.msg')), null, { timeout: ms });
  await p.waitForTimeout(500);
}
/** The device frames' Playwright Frame objects, in device order. */
export async function deviceFrames(p) {
  const n = await p.locator('.dev iframe').count();
  const out = [];
  for (let i = 0; i < n; i++) out.push(await (await p.locator('.dev iframe').nth(i).elementHandle()).contentFrame());
  return out;
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Page coordinates of an element inside a device (the device is zoomed with a CSS transform,
 * which Playwright's frame coordinates don't account for). */
export async function pointIn(p, index, selector, fx = 0.5, fy = 0.5) {
  const f = (await deviceFrames(p))[index];
  const r = await f.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }, selector);
  const box = await p.locator('.dev iframe').nth(index).boundingBox();
  const s = await p.evaluate(i => mobilePreview.instances[i].scale, index);
  return { x: box.x + (r.x + r.w * fx) * s, y: box.y + (r.y + r.h * fy) * s };
}
export async function tap(p, index, selector) {
  const { x, y } = await pointIn(p, index, selector);
  await p.mouse.click(x, y);
}
