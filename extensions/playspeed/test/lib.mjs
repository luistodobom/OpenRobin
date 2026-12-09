// Shared test harness: a fixture server (with range requests, served on two origins so
// cross-origin cases can be tested) and a browser profile with the extension loaded as shipped
// plus a test-only bridge content script (test/bridge.js) for reading the agent's state.
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });

// 60 s test clip: a moving test pattern with a steady 440 Hz tone (stereo).
export function clip() {
  const f = path.join(out, 'clip.webm');
  if (!fs.existsSync(f)) {
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=60', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=60',
      '-ac', '2', '-c:v', 'libvpx-vp9', '-b:v', '200k', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus', '-b:a', '64k', f]);
  }
  return f;
}

export async function fixtureServer() {
  const media = clip();
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = decodeURIComponent(u.pathname);
    if (p === '/clip.webm') {
      const size = fs.statSync(media).size;
      const h = { 'content-type': 'video/webm', 'accept-ranges': 'bytes' };
      if (u.searchParams.has('cors')) h['access-control-allow-origin'] = '*';
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      if (m) {
        const start = Number(m[1]), end = m[2] ? Number(m[2]) : size - 1;
        res.writeHead(206, { ...h, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
        return fs.createReadStream(media, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...h, 'content-length': size });
      return fs.createReadStream(media).pipe(res);
    }
    const f = path.join(root, 'fixtures', p === '/' ? 'video.html' : p);
    if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    let body = fs.readFileSync(f, 'utf8');
    for (const [k, v] of u.searchParams) body = body.replaceAll(k, v);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(body);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  // Two origins for the same server: 127.0.0.1 and localhost.
  return { server, base: `http://127.0.0.1:${port}`, other: `http://localhost:${port}` };
}

// Copy of the extension as shipped, plus the test bridge appended to the content scripts.
export function buildExt(name = '.build') {
  const ext = path.join(root, name);
  fs.rmSync(ext, { recursive: true, force: true });
  fs.cpSync(path.join(root, '..', 'extension'), ext, { recursive: true });
  fs.copyFileSync(path.join(root, 'bridge.js'), path.join(ext, 'content', 'bridge.js'));
  const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
  mf.content_scripts[0].js.unshift('content/bridge.js');
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
  return ext;
}

export const DESKTOP_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
export async function launch(name, ext, { headless = true, scheme = 'light', viewport = { width: 1280, height: 800 }, userAgent, autoplay = true, dpr = 1 } = {}) {
  const dir = path.join(root, `.profile-${name}`);
  fs.rmSync(dir, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(dir, {
    channel: 'chromium', headless, viewport, deviceScaleFactor: dpr, colorScheme: scheme, ...(userAgent ? { userAgent } : {}),
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, ...(autoplay ? ['--autoplay-policy=no-user-gesture-required'] : [])],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  const errors = [];
  ctx.on('page', p => p.on('pageerror', e => { if (p.url().startsWith('chrome-extension://')) errors.push(`${p.url()}: ${e.message}`); }));
  const page = ctx.pages()[0] || await ctx.newPage();
  return { ctx, sw, extId, page, errors };
}

// Call a test hook of the agent in the page's top frame (or a given frame).
let seq = 0;
export async function agent(frame, fn, ...args) {
  return frame.evaluate(([fn, args, id]) => new Promise((resolve, reject) => {
    const on = e => {
      if (e.data?.psTestReply !== id) return;
      removeEventListener('message', on);
      if (e.data.err) reject(new Error(e.data.err)); else resolve(e.data.r);
    };
    addEventListener('message', on);
    postMessage({ psTest: id, fn, args }, '*');
    setTimeout(() => reject(new Error('no agent')), 9000);
  }), [fn, args, `t${++seq}`]);
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export async function until(fn, ms = 10000, step = 150) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) return null;
    await sleep(step);
  }
}
export function checker() {
  const results = [];
  const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); return ok; };
  return { results, check };
}
