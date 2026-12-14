// Store listing screenshots (1280×800, DPR 1) of the real extension, with real peers connected
// over the real relays, on an open movie's public player page (not one of the test pages).
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { buildExt, member, sleep, until, newRoom } from '../test/lib.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
fs.mkdirSync(out, { recursive: true });
fs.mkdirSync(path.join(tmp, 'cams'), { recursive: true });

// Blender Studio open movies on Wikimedia Commons' full-window player (CC BY).
const LLAMA = 'https://commons.wikimedia.org/wiki/File:Caminandes-_Llama_Drama_-_Short_Movie.ogv?embedplayer=yes';
const BUNNY = 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm?embedplayer=yes';
const W = 1280, H = 800;

// A placeholder "webcam" per person, so the call shows people without showing anyone real.
function cam(name, bg, fg) {
  const png = path.join(tmp, 'cams', `${name}.png`), y4m = path.join(tmp, 'cams', `${name}.y4m`);
  if (!fs.existsSync(y4m)) {
    execFileSync('python3', [path.join(root, 'scripts', 'fake-cam.py'), png, bg, fg]);
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-loop', '1', '-i', png, '-vf',
      "zoompan=z='1.02+0.02*sin(on/12)':d=1:s=640x480:fps=15", '-t', '3', '-pix_fmt', 'yuv420p', y4m]);
  }
  return [`--use-file-for-fake-video-capture=${y4m}`];
}

const ext = buildExt('.store-shots/ext');
const people = {
  ana: { name: 'Ana', avatar: '🦊', color: '#0b57d0', cam: ['#dfe9fb', '#7aa2e3'] },
  ben: { name: 'Ben', avatar: '🐼', color: '#146c2e', cam: ['#e3f1e4', '#77b37f'] },
  cleo: { name: 'Cleo', avatar: '🦉', color: '#8e24aa', cam: ['#f3e5f5', '#b07cc6'] },
};
async function join(key, scheme) {
  const p = people[key];
  const m = await member(`shots-${key}-${scheme}`, ext, { scheme, args: cam(key, ...p.cam) });
  await m.setProfile({ name: p.name, avatar: p.avatar, color: p.color });
  return m;
}
async function openVideo(m, url, at) {
  await m.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await until(() => m.page.evaluate(() => document.querySelector('video')?.readyState >= 1), 20000);
  await m.page.evaluate(t => { const v = document.querySelector('video'); v.muted = true; v.currentTime = t; v.pause(); }, at);
  await sleep(1500);
}
async function party(host, guests, url) {
  await host.enter({ room: newRoom() });
  const fh = await host.frame();
  const invite = await fh.evaluate(() => wsParty.inviteUrl());
  const frames = [fh];
  for (const g of guests) {
    await g.page.goto(invite, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await until(() => g.page.evaluate(() => document.querySelector('video')?.readyState >= 1), 20000);
    await g.page.evaluate(() => { document.querySelector('video').muted = true; });
    await g.enter({ invite });
    frames.push(await g.frame());
  }
  if (!await until(async () => (await fh.evaluate(() => wsParty.mesh.connected.length)) === guests.length, 40000)) throw new Error('peers did not connect');
  await sleep(1200);
  return frames;
}
const say = (f, text) => f.evaluate(t => wsParty.sendChat({ text: t }), text).then(() => sleep(450));

// ---------------------------------------------------------------- light: start, chat, call
{
  const [A, B, C] = [await join('ana', 'light'), await join('ben', 'light'), await join('cleo', 'light')];
  await openVideo(A, LLAMA, 52);

  // 1. The popup over the video page, before the party starts.
  const pageShot = await A.page.screenshot();
  const pop = await A.ctx.newPage();
  const tabId = await A.tabId();
  await pop.addInitScript(([id, url]) => {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async o => (o?.active ? [{ id, url, title: 'Caminandes: Llama Drama', incognito: false }] : q(o));
  }, [tabId, LLAMA]);
  await pop.setViewportSize({ width: 340, height: 600 });
  await pop.goto(`chrome-extension://${A.extId}/pages/popup.html`);
  await sleep(800);
  const popH = await pop.evaluate(() => Math.max(...[...document.body.querySelectorAll('*')].filter(e => e.offsetParent || e === document.body.firstElementChild).map(e => e.getBoundingClientRect().bottom)) + 8);
  await pop.setViewportSize({ width: 340, height: Math.ceil(popH) + 8 });
  const popShot = await pop.screenshot();
  await pop.close();
  const comp = await A.ctx.newPage();
  await comp.setViewportSize({ width: W, height: H });
  await comp.setContent(`<body style="margin:0;width:${W}px;height:${H}px;overflow:hidden;position:relative">
    <img src="data:image/png;base64,${pageShot.toString('base64')}" style="position:absolute;inset:0;filter:brightness(.94)">
    <img src="data:image/png;base64,${popShot.toString('base64')}" style="position:absolute;top:10px;right:24px;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.3),0 0 0 1px rgba(0,0,0,.08)">
  </body>`);
  await sleep(300);
  await comp.screenshot({ path: path.join(out, '1-start.png') });
  await comp.close();

  // 2. Three people in sync, chatting, with a reaction over the video.
  const [fa, fb, fc] = await party(A, [B, C], LLAMA);
  await A.page.evaluate(() => document.querySelector('video').play());
  await sleep(2500);
  await say(fb, 'Ok it’s starting 🍿');
  await say(fc, 'The llama shows up at 0:58, watch for it');
  await say(fa, '*No spoilers!* 😄');
  await say(fb, 'Haha _too late_');
  await A.page.evaluate(() => document.querySelector('video').pause());
  await sleep(800);
  await fc.evaluate(() => document.querySelectorAll('#reacts button')[0].click());
  await sleep(250);
  await fb.evaluate(() => document.querySelectorAll('#reacts button')[2].click());
  await sleep(900);
  await A.page.screenshot({ path: path.join(out, '2-chat.png') });

  // 3. Video call with everyone, in the sidebar next to the movie.
  for (const f of [fa, fb, fc]) await f.evaluate(() => wsParty.startCall());
  await sleep(5000);
  await A.page.screenshot({ path: path.join(out, '3-call.png') });
  for (const m of [A, B, C]) await m.ctx.close();
}

// ---------------------------------------------------------------- dark: Up next queue
{
  const [A, B] = [await join('ana', 'dark'), await join('ben', 'dark')];
  await openVideo(A, BUNNY, 95);
  const [fa, fb] = await party(A, [B], BUNNY);
  await fb.evaluate(([u, t]) => wsParty.queueAdd(u, t), ['https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm', 'Sintel']);
  await sleep(300);
  await fa.evaluate(([u, t]) => wsParty.queueAdd(u, t), ['https://commons.wikimedia.org/wiki/File:Caminandes-_Llama_Drama_-_Short_Movie.ogv', 'Caminandes: Llama Drama']);
  await sleep(300);
  await fb.evaluate(([u, t]) => wsParty.queueAdd(u, t), ['https://commons.wikimedia.org/wiki/File:Elephants_Dream_(2006).webm', 'Elephants Dream']);
  await say(fb, 'Sintel next? 🐉');
  await fa.evaluate(() => document.querySelector('.tabs [data-tab="queue"]').click());
  await sleep(1200);
  await until(() => fa.evaluate(() => ![...document.querySelectorAll('.toast, [class*=toast]')].some(t => t.offsetParent && getComputedStyle(t).opacity !== '0')), 8000);
  await sleep(400);
  await A.page.screenshot({ path: path.join(out, '4-dark.png') });
  for (const m of [A, B]) await m.ctx.close();
}

fs.rmSync(path.join(tmp, 'ext'), { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).join(', '));
process.exit(0);
