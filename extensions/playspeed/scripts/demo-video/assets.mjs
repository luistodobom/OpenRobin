// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
//
// Uses the test build (the shipped extension plus test/bridge.js, which lets this script
// set up state) on Blender's open movie Sintel on Wikimedia Commons.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildExt, launch, agent, sleep, until, DESKTOP_UA } from '../../test/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const URL = 'https://commons.wikimedia.org/wiki/File:Sintel_movie_4K.webm';
const AT = 95; // the title card over the snow
const W = 1280, H = 800, DPR = 2;
const meta = { W, H, DPR };

const ext = buildExt('.build-demo-video');
const { ctx } = await launch('video', ext, { userAgent: DESKTOP_UA, dpr: DPR });
const pg = ctx.pages()[0];
const shot = name => pg.screenshot({ path: path.join(out, name) });
const V = `(() => [...document.querySelectorAll('video')].find(v => v.currentSrc))`;
const settled = () => until(() => pg.evaluate(f => { const v = eval(f)(); return v.readyState >= 3 && !v.seeking; }, V), 30000);

await pg.goto(URL, { waitUntil: 'domcontentloaded' });
await pg.locator('.mw-tmh-play, .vjs-big-play-button').first().click();
await until(async () => (await agent(pg, 'snapshot')).duration > 300, 60000);
await pg.evaluate(([f, t]) => { const v = eval(f)(); v.muted = true; v.currentTime = t; v.play(); }, [V, AT]);
await until(() => pg.evaluate(f => { const v = eval(f)(); return v.readyState >= 3 && v.currentTime > 0; }, V), 30000);
await sleep(800);
await pg.evaluate(f => eval(f)().pause(), V);
await pg.evaluate(f => { eval(f)().currentTime = 95.5; }, V);
await settled(); await sleep(800);
await pg.addStyleTag({ content: '.vjs-mw-endcard, .vjs-control-bar, .vjs-text-track-display { opacity: 0 !important; } .ps-hide { display: none !important; }' });
await pg.evaluate(f => { for (const t of eval(f)().textTracks) t.mode = 'disabled'; }, V); // no subtitles
// Commons' player shows its own speed badge; hide it so only PlaySpeed's readout shows.
await pg.evaluate(() => new MutationObserver(() => {
  for (const n of document.querySelectorAll('.video-js *')) if (!n.children.length && /^\s*[\d.]+\s*×\s*$/.test(n.textContent)) (n.closest('.vjs-control, .vjs-overlay, div') || n).classList.add('ps-hide');
}).observe(document.body, { subtree: true, childList: true, characterData: true }));
meta.title = await pg.title();
const fav = await pg.evaluate(async () => { const b = new Uint8Array(await (await fetch('/static/favicon/commons.ico')).arrayBuffer()); let s = ''; for (const c of b) s += String.fromCharCode(c); return btoa(s); });
fs.writeFileSync(path.join(out, 'favicon.ico'), Buffer.from(fav, 'base64'));

// Seed the practice data shown in the Loop scene.
for (const [t, name] of [[30, 'Intro'], [95, 'Chase'], [212, 'Snow'], [400, 'Dragon']]) {
  await agent(pg, 'act', 'seek', { t }); await agent(pg, 'act', 'marker');
  const m = (await agent(pg, 'snapshot')).markers.find(x => Math.abs(x.t - t) < 0.5);
  await agent(pg, 'act', 'markerRename', { id: m.id, name });
}
await agent(pg, 'act', 'setLoop', { a: 212, b: 236.5, on: false });
await agent(pg, 'patch', { speed: 0.8 });
await agent(pg, 'act', 'clipSave', { name: 'Snow scene, slow' });
await agent(pg, 'patch', { speed: 1 });
await agent(pg, 'act', 'seek', { t: 95.5 }); await settled(); await sleep(600);

// 1. The page, then the overlay on hover, then each speed step.
await pg.mouse.move(1270, 790); await sleep(3000);
await shot('page.png');
const vr = await agent(pg, 'videoRect');
meta.video = vr;
const hover = [vr.x + vr.width * 0.62, vr.y + vr.height * 0.58];
await pg.mouse.move(...hover); await sleep(400);
const ov = (await agent(pg, 'overlays')).find(o => o.shown);
meta.overlay = Object.fromEntries(ov.parts.map(p => [p.cls, { x: p.x, y: p.y, w: p.width, h: p.height }]));
await shot('ov-100.png');
for (const s of [1.25, 1.5, 1.75, 2]) {
  await agent(pg, 'patch', { speed: s }); await pg.mouse.move(hover[0] + 1, hover[1]); await sleep(300);
  await shot(`ov-${Math.round(s * 100)}.png`);
}
await agent(pg, 'patch', { speed: 1.25 }); await sleep(300);

// 2. Click the readout: the panel opens under the overlay. (Headless Chromium lays out
// cross-origin iframes at half width when deviceScaleFactor is 2, so the panel is shot
// as its own page at the same place and render.mjs puts it back over the page.)
await pg.mouse.click(meta.overlay.val.x + meta.overlay.val.w / 2, meta.overlay.val.y + meta.overlay.val.h / 2);
const pf = await until(async () => pg.frames().find(f => f.url().includes('/pages/panel.html')));
await pf.waitForSelector('#main:not([hidden])');
const fb = await (await pf.frameElement()).boundingBox();
meta.panel = { x: fb.x, y: fb.y, w: 360 };
const panelUrl = pf.url();
await agent(pg, 'act', 'closePanel');
const pp = await ctx.newPage();
await pp.setViewportSize({ width: 360, height: 700 });
await pp.goto(panelUrl);
await pp.waitForSelector('#main:not([hidden])');
await sleep(500);
const inPanel = async sel => { const b = await pp.locator(sel).first().boundingBox(); return { x: b.x + meta.panel.x, y: b.y + meta.panel.y, w: b.width, h: b.height }; };
const both = async name => {
  await pg.mouse.move(hover[0] + Math.random() * 4, hover[1]); await sleep(350);
  await pg.screenshot({ path: path.join(out, `${name}.png`) });
  const h = await pp.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
  await pp.screenshot({ path: path.join(out, `${name}-panel.png`), clip: { x: 0, y: 0, width: 360, height: Math.min(h, 700) } });
  meta.panelH = { ...meta.panelH, [name]: Math.min(h, 700) };
};
meta.tabs = { loop: await inPanel('[data-tab="loop"]'), sound: await inPanel('[data-tab="sound"]') };
meta.semis = { ...(await inPanel('#semis')), steps: [] };
for (const v of [0, -1, -2, -3]) {
  await agent(pg, 'patch', { semis: v }); await sleep(300);
  await both(`pitch-${-v}`);
  meta.semis.steps.push(await pp.evaluate(() => { const i = document.getElementById('semis'); return (i.value - i.min) / (i.max - i.min); }));
}

// 3. Loop tab with A–B, the practice ramp, a saved loop and markers.
await agent(pg, 'act', 'setLoop', { a: 212, b: 236.5, on: true });
await agent(pg, 'patch', { ramp: { on: true, start: 0.7, step: 0.05, target: 1 } });
await agent(pg, 'act', 'seek', { t: 213 }); await settled(); await sleep(800);
await pp.evaluate(() => globalThis.psPanel.selectTab('loop')); await sleep(400);
await both('loop');

// 4. Sound tab: the equalizer, step by step.
await pp.evaluate(() => globalThis.psPanel.selectTab('sound')); await sleep(400);
meta.eqLow = await inPanel('#eqLow');
const eq = [{ low: 0, mid: 0, high: 0 }, { low: 2, mid: -1, high: 1 }, { low: 4, mid: -2, high: 3 }];
for (const [i, e] of eq.entries()) {
  await agent(pg, 'patch', { eq: e, vocal: i * 0.3, volume: 1 + i * 0.25 }); await sleep(300);
  await both(`sound-${i}`);
}
await pp.close();

fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
await ctx.close();
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
