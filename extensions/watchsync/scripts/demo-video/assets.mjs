// Captures the real extension states the demo video needs (step 1 of 2), at 1280×800 @2×, with
// real peers connected over the real relays on an open movie's public player page.
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { buildExt, member, sleep, until, newRoom } from '../../test/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const dir = path.join(work, 'assets');
const tmp = path.join(root, 'test', '.store-shots');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });
fs.mkdirSync(path.join(tmp, 'cams'), { recursive: true });

const LLAMA = 'https://commons.wikimedia.org/wiki/File:Caminandes-_Llama_Drama_-_Short_Movie.ogv?embedplayer=yes';
const DSF = 2;

function cam(name, bg, fg) {
  const png = path.join(tmp, 'cams', `${name}.png`), y4m = path.join(tmp, 'cams', `${name}.y4m`);
  if (!fs.existsSync(y4m)) {
    execFileSync('python3', [path.join(root, 'scripts', 'fake-cam.py'), png, bg, fg]);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-loop', '1', '-i', png, '-vf',
      "zoompan=z='1.02+0.02*sin(on/12)':d=1:s=640x480:fps=15", '-t', '3', '-pix_fmt', 'yuv420p', y4m]);
  }
  return [`--use-file-for-fake-video-capture=${y4m}`];
}
const ext = buildExt('.store-shots/ext-video');
const people = {
  ana: { name: 'Ana', avatar: '🦊', color: '#0b57d0', cam: ['#dfe9fb', '#7aa2e3'] },
  ben: { name: 'Ben', avatar: '🐼', color: '#146c2e', cam: ['#e3f1e4', '#77b37f'] },
  cleo: { name: 'Cleo', avatar: '🦉', color: '#8e24aa', cam: ['#f3e5f5', '#b07cc6'] },
};
async function join(key) {
  const p = people[key];
    // Real HiDPI instead of Playwright's emulated scale factor, which mis-sizes the sidebar's
  // out-of-process frame. The headless window keeps 87px for its (invisible) browser UI.
  const m = await member(`video-${key}`, ext, { viewport: 'none', args: [...cam(key, ...p.cam), `--force-device-scale-factor=${DSF}`, '--window-size=1280,887'] });
  const vh = await m.page.evaluate(() => [innerWidth, innerHeight]);
  if (vh[0] !== 1280 || vh[1] !== 800) throw new Error(`viewport is ${vh}, expected 1280,800`);
  await m.setProfile({ name: p.name, avatar: p.avatar, color: p.color });
  return m;
}
const ready = m => until(() => m.page.evaluate(() => document.querySelector('video')?.readyState >= 2), 25000);
const shot = (m, name) => m.page.screenshot({ path: path.join(dir, name) });
const say = (f, text) => f.evaluate(t => wsParty.sendChat({ text: t }), text).then(() => sleep(450));
const meta = {};

const [A, B, C] = [await join('ana'), await join('ben'), await join('cleo')];
await A.page.goto(LLAMA, { waitUntil: 'domcontentloaded', timeout: 45000 });
await ready(A);
await A.page.evaluate(() => { const v = document.querySelector('video'); v.muted = true; v.currentTime = 52; v.pause(); });
await sleep(1500);
await A.page.mouse.move(640, 790); await sleep(200); await A.page.mouse.move(1279, 2);
await sleep(3500); // let the player's controls fade
await shot(A, 'page.png');

// The idle popup as it opens over the page.
const pop = await A.ctx.newPage();
const tabId = await A.tabId();
await pop.addInitScript(([id, url]) => {
  const q = chrome.tabs.query.bind(chrome.tabs);
  chrome.tabs.query = async o => (o?.active ? [{ id, url, title: 'Caminandes: Llama Drama', incognito: false }] : q(o));
}, [tabId, LLAMA]);
await pop.setViewportSize({ width: 340, height: 600 });
await pop.goto(`chrome-extension://${A.extId}/pages/popup.html`);
await sleep(800);
meta.popup = await pop.evaluate(() => {
  const vis = [...document.body.querySelectorAll('*')].filter(e => e.offsetParent);
  const start = [...document.querySelectorAll('button, a, [role=button]')].find(b => /Start a watch party/.test(b.textContent) && b.offsetParent);
  const r = start.getBoundingClientRect();
  return { h: Math.ceil(Math.max(...vis.map(e => e.getBoundingClientRect().bottom)) + 8), start: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
});
await pop.setViewportSize({ width: 340, height: meta.popup.h });
await pop.screenshot({ path: path.join(dir, 'popup-idle.png') });
await pop.close();

// Party started: Ana alone with the sidebar.
await A.enter({ room: newRoom() });
const fa = await A.frame();
await sleep(1500);
await shot(A, 'start.png');

// Ben and Cleo join with the link.
const invite = await fa.evaluate(() => wsParty.inviteUrl());
const frames = { ana: fa };
for (const [k, m] of [['ben', B], ['cleo', C]]) {
  await m.page.goto(invite, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await ready(m);
  await m.page.evaluate(() => { document.querySelector('video').muted = true; });
  await m.enter({ invite });
  frames[k] = await m.frame();
}
if (!await until(async () => (await fa.evaluate(() => wsParty.mesh.connected.length)) === 2, 40000)) throw new Error('peers did not connect');
await sleep(1500);
await A.page.evaluate(() => document.querySelector('video').play());
await sleep(3000);
// Ana pauses; both windows show the same frame and time (player controls visible while paused).
await A.page.evaluate(() => document.querySelector('video').pause());
await sleep(2500);
for (const m of [A, B]) await m.page.mouse.move(400, 500);
await sleep(400);
await shot(A, 'sync-a.png'); await shot(B, 'sync-b.png');
meta.times = await Promise.all([A, B].map(m => m.page.evaluate(() => document.querySelector('video').currentTime)));

// Chat with reactions.
await say(frames.ben, 'Ok it’s starting 🍿');
await say(frames.cleo, 'The llama shows up at 0:58, watch for it');
await say(fa, '*No spoilers!* 😄');
await say(frames.ben, 'Haha _too late_');
await A.page.mouse.move(1100, 600);
await sleep(3500);
await frames.cleo.evaluate(() => document.querySelectorAll('#reacts button')[0].click());
await sleep(250);
await frames.ben.evaluate(() => document.querySelectorAll('#reacts button')[2].click());
await sleep(900);
await shot(A, 'chat.png');
meta.msgs = await fa.evaluate(() => { const r = document.getElementById('msgs').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });

// Video call.
for (const f of Object.values(frames)) await f.evaluate(() => wsParty.startCall());
await sleep(5000);
await shot(A, 'call.png');
meta.tiles = await fa.evaluate(() => { const r = document.getElementById('tiles').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
for (const f of Object.values(frames)) await f.evaluate(() => wsParty.stopCall());
await sleep(1000);

// Up next queue.
await frames.ben.evaluate(([u, t]) => wsParty.queueAdd(u, t), ['https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm', 'Sintel']);
await sleep(300);
await frames.cleo.evaluate(([u, t]) => wsParty.queueAdd(u, t), ['https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm', 'Big Buck Bunny']);
await sleep(300);
await fa.evaluate(() => document.querySelector('.tabs [data-tab="queue"]').click());
await until(() => fa.evaluate(() => ![...document.querySelectorAll('[class*=toast]')].some(t => t.offsetParent && getComputedStyle(t).opacity !== '0')), 8000);
await sleep(500);
await shot(A, 'queue.png');

for (const m of [A, B, C]) await m.ctx.close();
fs.copyFileSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(dir, 'icon.svg'));
fs.copyFileSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(dir, 'toolbar.png'));
fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify(meta, null, 2));
fs.rmSync(path.join(tmp, 'ext-video'), { recursive: true, force: true });
console.log('assets in', dir, JSON.stringify(meta));
process.exit(0);
