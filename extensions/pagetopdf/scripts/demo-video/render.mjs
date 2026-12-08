// Renders the demo video (step 2 of 2), frame by frame, from video.html and the assets.
// Usage: node scripts/demo-video/render.mjs [--frames t1,t2,...]  →  marketing/demo-video.mp4
//   --frames writes stills at those times to dist/demo-video/stills/ instead (for checking).
import { chromium } from 'playwright';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const FPS = 30;
fs.copyFileSync(path.join(here, 'video.html'), path.join(work, 'video.html'));

const browser = await chromium.launch({ channel: 'chromium' });
const pg = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
pg.on('pageerror', e => { console.error(e); process.exit(1); });
await pg.goto('file://' + path.join(work, 'video.html'));
const read = f => JSON.parse(fs.readFileSync(path.join(work, 'assets', f), 'utf8'));
await pg.evaluate(([m, p]) => window.setup(m, p), [read('meta.json'), read('pdf.json')]);
await pg.evaluate(() => Promise.all([...document.images].map(i => i.decode().catch(() => {}))));
const duration = await pg.evaluate(() => window.DURATION);

const fi = process.argv.indexOf('--frames');
if (fi > 0) {
  const dir = path.join(work, 'stills'); fs.mkdirSync(dir, { recursive: true });
  for (const t of process.argv[fi + 1].split(',').map(Number)) {
    await pg.evaluate(t => window.render(t), t);
    await pg.screenshot({ path: path.join(dir, `t${t.toFixed(2)}.png`) });
  }
  console.log('stills in', dir);
} else {
  const outFile = path.join(root, 'marketing', 'demo-video.mp4');
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile], { stdio: ['pipe', 'inherit', 'inherit'] });
  const n = Math.round(duration * FPS);
  for (let i = 0; i < n; i++) {
    await pg.evaluate(t => window.render(t), i / FPS);
    const buf = await pg.screenshot({ type: 'jpeg', quality: 95 });
    if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
    if (i % 150 === 0) console.log(`frame ${i}/${n}`);
  }
  ff.stdin.end();
  await new Promise(r => ff.on('close', r));
  console.log('wrote', outFile);
}
await browser.close();
