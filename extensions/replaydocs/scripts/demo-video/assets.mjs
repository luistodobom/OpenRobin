// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
//
// The documents are simulated revision logs in Google's own format (test/fixtures/make.mjs);
// every frame of the replay is a real screenshot of the extension's replay page.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launch, fakeDocs, fixture, replay, sleep } from '../../test/lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const W = 1280, H = 800;
const meta = { W, H };
const shot = (pg, name) => pg.screenshot({ path: path.join(out, name) });
const box = async (pg, sel) => { const b = await pg.locator(sel).first().boundingBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; };

const story = fixture('story');
const L = await launch({ name: 'video', viewport: { width: W, height: H }, scale: 2 });
await fakeDocs(L.ctx, { STORY1: { fx: story }, AUTO1: { fx: { ...fixture('auto'), title: 'History essay – draft 2' } } });
const D = id => `https://docs.google.com/document/d/${id}/edit`;

// The document tab: a plain page with the finished essay (a neutral stand-in, not Google's UI).
const finalText = story.expect.text.replace(/\n+$/, '');
await L.ctx.route(D('STORY1'), route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><title>${story.title}</title>
  <script>var _docs_flag_initialData = {"info_params":{"token":"AC4w5VtestTOKEN0123456789"}};</script>
  <style>body{margin:0;background:#f1f3f4;font:15px/1.65 Arial,sans-serif;color:#202124}.pg{width:760px;margin:28px auto;background:#fff;min-height:900px;padding:72px 84px;box-shadow:0 1px 3px rgba(0,0,0,.15);white-space:pre-wrap}</style></head>
  <body><div class="pg">${finalText.replace(/[<&]/g, c => (c === '<' ? '&lt;' : '&amp;'))}</div></body></html>` }));

const { doc, p } = await replay(L, D('STORY1'));
await shot(doc, 'doc.png');

// The replay, from the empty page to the finished essay (plain view, latest edit highlighted).
const N = 28;
const n = await p.evaluate(() => rdState.log.n);
const tb = await box(p, '#track');
const seekTo = pos => p.mouse.click(tb.x + tb.w * (pos / n) + 0.5, tb.y + 6);
for (let i = 0; i < N; i++) {
  await seekTo(Math.round(((i + 1) / N) * n * 0.985));
  await p.mouse.move(5, 5);
  await sleep(60);
  await shot(p, `play-${String(i).padStart(2, '0')}.png`);
}
meta.playFrames = N;
meta.paper = await box(p, '#paper');
meta.track = await box(p, '#track');
meta.playBtn = await box(p, '#playBtn');
await p.click('#endBtn');
await sleep(200);
await shot(p, 'end.png');
meta.summary = await box(p, '#summary');

// Typed / pasted, with the paste picked in the list.
await p.click('[data-color="source"]');
await p.click('#events .row-btn >> nth=0');
await sleep(250);
await shot(p, 'source.png');
meta.colorSeg = await box(p, '[data-color="source"]');
meta.pasted = await box(p, '#paper .s1');
meta.marker = await box(p, '.marker.paste');

// Authors.
await p.click('[data-color="author"]');
await p.click('#endBtn');
await p.evaluate(() => { document.querySelector('#peopleSec').scrollIntoView({ block: 'end' }); });
await sleep(250);
await shot(p, 'authors.png');
meta.people = await box(p, '#peopleSec');
await p.click('[data-color="none"]');
await p.close(); await doc.close();

// Writing patterns on an auto-typed draft.
{
  const r = await replay(L, D('AUTO1'));
  await r.p.evaluate(() => document.querySelector('#flagsSec').scrollIntoView({ block: 'start' }));
  await sleep(250);
  await shot(r.p, 'flags.png');
  meta.flags = await box(r.p, '#flagsSec');
  await r.p.close(); await r.doc.close();
}

await L.ctx.close();
fs.copyFileSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.copyFileSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 1));
console.log(`assets in ${out}`);
