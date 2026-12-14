// Shared test helpers: launch Chromium with the extension exactly as shipped, serve fixtures,
// "click" the toolbar button (CDP Extensions.triggerAction, which grants activeTab like a real
// click), and probe output files with ffprobe.
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });

export async function serve() {
  const server = http.createServer((req, res) => {
    const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

/**
 * fakeDevices: use Chrome's fake camera/microphone and auto-pick "Entire screen" in the share
 * picker. Chrome's tab capture doesn't work with fake devices on, so tab tests run without.
 */
export async function launch({ fakeDevices = false, unmute = false, headless = true, dpr = 1, flags = [], viewport = { width: 1280, height: 800 }, ext = path.join(root, '..', 'extension'), profile, downloads } = {}) {
  const prof = profile || path.join(root, `.profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  if (!profile) fs.rmSync(prof, { recursive: true, force: true });
  const dl = downloads || path.join(out, 'downloads');
  fs.mkdirSync(dl, { recursive: true });
  const args = [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--autoplay-policy=no-user-gesture-required', '--window-size=1280,800', ...flags];
  if (fakeDevices) args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen');
  const ctx = await chromium.launchPersistentContext(prof, { channel: 'chromium', headless, viewport, ...(viewport ? { deviceScaleFactor: dpr } : {}), args, acceptDownloads: true, ...(unmute ? { ignoreDefaultArgs: ['--mute-audio'] } : {}), downloadsPath: dl });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  const cdp = await ctx.browser().newBrowserCDPSession();
  // Downloads made with chrome.downloads go to this folder.
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dl, eventsEnabled: true }).catch(() => {});
  const errors = [];
  sw.on('console', m => { if (m.type() === 'error') errors.push(`sw: ${m.text()}`); });
  return {
    ctx, sw, extId, cdp, errors, profile: prof, downloads: dl,
    url: p => `chrome-extension://${extId}/pages/${p}`,
    /** Click the toolbar button on the given page (grants activeTab, opens the popup). */
    async clickAction(page) {
      const targets = (await cdp.send('Target.getTargets', { filter: [{}] })).targetInfos;
      const t = targets.find(x => x.type === 'tab' && x.url === page.url());
      await cdp.send('Extensions.triggerAction', { id: extId, targetId: t.targetId });
      await page.waitForTimeout(300);
    },
    /** The popup, opened as a page in its own window pointing at the given tab. */
    async popup(page) {
      const tabId = await sw.evaluate(async u => (await chrome.tabs.query({ url: u }))[0]?.id, page.url());
      const pp = ctx.waitForEvent('page');
      await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/pages/popup.html?tab=${tabId}`, newWindow: true, width: 340, height: 600 });
      const p = await pp; await p.waitForLoadState(); await p.waitForSelector('body[data-ready]', { timeout: 10000 });
      p.on('pageerror', e => errors.push(`popup: ${e.message}`));
      return p;
    },
    session: () => sw.evaluate(() => globalThis.rsSession()),
    async waitState(pred, ms = 15000) {
      const t0 = Date.now();
      for (;;) {
        const s = await sw.evaluate(() => globalThis.rsSession());
        if (pred(s)) return s;
        if (Date.now() - t0 > ms) throw new Error(`timeout waiting for state; last ${JSON.stringify(s)}`);
        await new Promise(r => setTimeout(r, 150));
      }
    },
    recordings: () => sw.evaluate(() => new Promise(r => {
      const q = indexedDB.open('recordscreen');
      q.onsuccess = () => { const t = q.result.transaction('recordings').objectStore('recordings').getAll(); t.onsuccess = () => r(t.result.map(x => ({ ...x, thumb: !!x.thumb }))); };
    })),
    async waitPage(pred, ms = 10000) {
      const t0 = Date.now();
      for (;;) {
        const p = ctx.pages().find(x => pred(x.url()));
        if (p) { await p.waitForLoadState(); return p; }
        if (Date.now() - t0 > ms) throw new Error('timeout waiting for page');
        await new Promise(r => setTimeout(r, 150));
      }
    },
    /** Saves the recording's file (as stored) to test/out and returns its path. */
    async saveMedia(page, id, name) {
      const b64 = await page.evaluate(async id => {
        const { getMedia } = await import('../lib/db.js');
        const b = await getMedia(id);
        const buf = new Uint8Array(await b.arrayBuffer()); let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(s);
      }, id);
      const f = path.join(out, name); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return f;
    },
  };
}

export function probe(file) {
  const j = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file]).toString());
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  // Decode fully to get the real duration (MediaRecorder headers can be incomplete).
  const dec = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'null', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let decoded = null;
  try {
    const s = execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).toString().trim();
    decoded = Number(s);
  } catch { /* audio only */ }
  return {
    format: j.format.format_name, duration: Number(j.format.duration), size: Number(j.format.size),
    video: v && { codec: v.codec_name, w: v.width, h: v.height }, audio: a && { codec: a.codec_name, rate: Number(a.sample_rate) },
    frames: decoded, decodeErrors: dec.toString().trim(),
  };
}

/** Mean loudness of the audio track in dB (very negative = silence). */
export function meanVolume(file) {
  const r = require_spawn('ffmpeg', ['-hide_banner', '-i', file, '-af', 'volumedetect', '-vn', '-f', 'null', '-']);
  const m = /mean_volume: (-?[\d.]+) dB/.exec(r);
  return m ? Number(m[1]) : null;
}
function require_spawn(cmd, args) { const r = spawnSync(cmd, args, { encoding: 'utf8' }); return (r.stdout || '') + (r.stderr || ''); }

/** Extract one frame as PNG for looking at. */
export function frame(file, t, png) {
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(t), '-i', file, '-frames:v', '1', png]);
  return png;
}
export const sleep = ms => new Promise(r => setTimeout(r, ms));
