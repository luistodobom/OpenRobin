// Bilingual subtitles on a plain <video> with a French WebVTT track (Chrome + Nano):
//   node test/subtitles.mjs   →  test/out/subtitles.png, prints the cues ReWord added.
// (YouTube's own caption renderer is handled separately in content/subtitles.js.)
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launch } from './chrome.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, 'fixtures', 'video');
const types = { '.html': 'text/html; charset=utf-8', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8' };
const server = http.createServer((q, r) => {
  const f = path.join(dir, path.basename(q.url.split('?')[0]) || 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.setHeader('content-type', types[path.extname(f)] || 'application/octet-stream');
  r.setHeader('access-control-allow-origin', '*');
  r.setHeader('accept-ranges', 'bytes');
  const buf = fs.readFileSync(f);
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range || '');
  if (!m) return r.end(buf);
  const a = +m[1], b = m[2] ? +m[2] : buf.length - 1;
  r.writeHead(206, { 'content-range': `bytes ${a}-${b}/${buf.length}`, 'content-length': b - a + 1 });
  r.end(buf.subarray(a, b + 1));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const { ctx, sw, close } = await launch({ name: 'subs' });
let ok = false;
try {
  await sw.evaluate(() => chrome.storage.sync.set({ targetLang: 'en', subtitles: true }));
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 1100, height: 640 });
  await p.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await p.waitForTimeout(1500);
  await p.evaluate(() => { const v = document.getElementById('v'); v.loop = true; return v.play(); });
  let cues = [];
  for (let i = 0; i < 90 && cues.length < 2; i++) {
    await p.waitForTimeout(500);
    cues = await p.evaluate(() => {
      const t = [...document.getElementById('v').textTracks].find(x => x.label === 'ReWord');
      return t ? [...t.cues].map(c => `${c.startTime.toFixed(1)} ${c.text}`) : [];
    });
  }
  // pause on a line that has both
  await p.evaluate(() => new Promise(res => { const v = document.getElementById('v'); v.pause(); v.addEventListener('seeked', res, { once: true }); v.currentTime = 4.5; }));
  await p.mouse.move(5, 5);
  await p.waitForTimeout(3000); // controls fade out
  await p.screenshot({ path: path.join(here, 'out', 'subtitles.png') });
  console.log(JSON.stringify(cues, null, 1));
  ok = cues.length >= 2 && cues.every(c => /[a-z]/i.test(c) && !/Bonjour|Aujourd/.test(c));
} finally { await close(); server.close(); }
console.log(ok ? 'subtitles: passed' : 'subtitles: FAILED');
process.exit(ok ? 0 : 1);
