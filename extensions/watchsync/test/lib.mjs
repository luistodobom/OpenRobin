// Shared test harness: a fixture server with range requests, and a helper that starts an
// independent browser profile with the extension loaded (one profile = one party member).
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });

export function clip() {
  const f = path.join(out, 'clip.webm');
  if (!fs.existsSync(f)) {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=480x270:rate=24:duration=180', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=180',
      '-c:v', 'libvpx-vp9', '-b:v', '150k', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '32k', f]);
  }
  return f;
}

export async function fixtureServer() {
  const media = clip();
  const server = http.createServer((req, res) => {
    const p = decodeURIComponent(req.url.split('?')[0]);
    if (p === '/clip.webm' || p === '/clip2.webm') {
      const size = fs.statSync(media).size;
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (m) {
        const start = Number(m[1]), end = m[2] ? Number(m[2]) : size - 1;
        res.writeHead(206, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
        return fs.createReadStream(media, { start, end }).pipe(res);
      }
      res.writeHead(200, { 'content-type': 'video/webm', 'accept-ranges': 'bytes', 'content-length': size });
      return fs.createReadStream(media).pipe(res);
    }
    const f = path.join(root, 'fixtures', p === '/' ? 'video.html' : p);
    if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

// Copy of the extension for headless runs. `grantHosts` adds <all_urls> (a headless browser
// can't click the toolbar for activeTab or answer the site-permission prompt).
export function buildExt(name = '.build', { grantHosts = true } = {}) {
  const ext = path.join(root, name);
  fs.rmSync(ext, { recursive: true, force: true });
  fs.cpSync(path.join(root, '..', 'extension'), ext, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
  if (grantHosts) mf.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
  return ext;
}

// A normal desktop Chrome user agent: some media servers refuse "HeadlessChrome".
export const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
export async function member(name, ext, { headless = true, scheme = 'light', viewport = { width: 1280, height: 800 }, userAgent, args = [], deviceScaleFactor } = {}) {
  const dir = path.join(root, `.profile-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless, viewport: viewport === 'none' ? null : viewport, colorScheme: scheme, ...(deviceScaleFactor ? { deviceScaleFactor } : {}), ...(userAgent ? { userAgent } : {}),
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required',
      '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', ...args],
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  const errors = [];
  const m = {
    name, ctx, sw, extId, errors,
    page: ctx.pages()[0] || await ctx.newPage(),
    // Wait for the first-run defaults the background writes, then set ours.
    async setProfile(p) { await sleep(800); await sw.evaluate(p => chrome.storage.sync.set(p), p); },
    async tabId(page = m.page) {
      const url = page.url();
      return sw.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url === u)?.id, url);
    },
    async enter(opts, page = m.page) {
      const tabId = await m.tabId(page);
      return sw.evaluate(([id, o]) => globalThis.wsEnter(id, o), [tabId, opts]);
    },
    async frame(page = m.page, ms = 15000) {
      const t0 = Date.now();
      for (;;) {
        const f = page.frames().find(f => f.url().includes('/pages/party.html'));
        if (f) {
          const ok = await f.evaluate(() => !!globalThis.wsParty).catch(() => false);
          if (ok) return f;
        }
        if (Date.now() - t0 > ms) throw new Error(`${name}: no party frame`);
        await new Promise(r => setTimeout(r, 200));
      }
    },
    async video(page = m.page) {
      return page.evaluate(() => { const v = document.querySelector('video'); return v ? { time: v.currentTime, paused: v.paused, rate: v.playbackRate, ready: v.readyState } : null; });
    },
  };
  m.page.on('pageerror', e => errors.push(`${name} page: ${e.message}`));
  ctx.on('page', p => p.on('pageerror', e => errors.push(`${name}: ${e.message}`)));
  m.page.on('console', msg => { if (msg.type() === 'error' && /party|watchsync|agent/i.test(msg.location()?.url || '')) errors.push(`${name} console: ${msg.text()}`); });
  return m;
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, ms = 15000, step = 200) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
export function newRoom() {
  const b64 = u8 => Buffer.from(u8).toString('base64url');
  return { key: b64(crypto.getRandomValues(new Uint8Array(32))), host: b64(crypto.getRandomValues(new Uint8Array(6))), creator: true };
}
