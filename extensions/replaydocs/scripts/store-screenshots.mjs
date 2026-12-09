// Store screenshots (1280×800, DPR 1) of the real extension pages, replaying simulated
// documents in Google's own revision format (test/fixtures/make.mjs: a student essay written
// over three days, an auto-typed text). Google documents are private, so there is no public
// page to show; the replay page is the product.
//
//   node scripts/store-screenshots.mjs   → marketing/screenshots/1-…png … 4-…png
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { launch, fakeDocs, fixture, replay, sleep } from '../test/lib.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'marketing', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
for (const f of fs.readdirSync(outDir)) if (f.endsWith('.png')) fs.rmSync(path.join(outDir, f));

const L = await launch({ name: 'store', viewport: { width: 1280, height: 800 } });
await fakeDocs(L.ctx, { STORY1: { fx: fixture('story') }, AUTO1: { fx: { ...fixture('auto'), title: 'History essay – draft 2' } } });
const D = id => `https://docs.google.com/document/d/${id}/edit`;
const save = (p, name) => p.screenshot({ path: path.join(outDir, name) });

// 1. The replay, part-way through the second session.
{
  const { doc, p } = await replay(L, D('STORY1'));
  await p.evaluate(() => { const s = rdState.a.sessions[1]; document.dispatchEvent(new Event('x')); window.__seek = s.from + Math.round((s.to - s.from) * 0.55); });
  await p.evaluate(() => { const t = document.getElementById('track'); const r = t.getBoundingClientRect(); const x = r.left + r.width * (window.__seek / rdState.log.n); t.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, pointerId: 1, bubbles: true })); t.dispatchEvent(new PointerEvent('pointerup', { clientX: x, pointerId: 1, bubbles: true })); });
  await sleep(300);
  await save(p, '1-replay.png');

  // 2. Text coloured by origin, the paste picked in the list.
  await p.click('[data-color="source"]');
  await p.click('#events .row-btn >> nth=0');
  await p.click('#endBtn');
  await p.evaluate(() => document.querySelector('#eventsSec').scrollIntoView({ block: 'center' }));
  await sleep(300);
  await save(p, '2-typed-or-pasted.png');
  await p.click('[data-color="none"]');
  await p.close(); await doc.close();
}

// 3. Writing patterns on an auto-typed draft.
{
  const { doc, p } = await replay(L, D('AUTO1'));
  await p.evaluate(() => { const n = rdState.log.n; const t = document.getElementById('track'); const r = t.getBoundingClientRect(); const x = r.left + r.width * 0.42; t.dispatchEvent(new PointerEvent('pointerdown', { clientX: x, pointerId: 1, bubbles: true })); t.dispatchEvent(new PointerEvent('pointerup', { clientX: x, pointerId: 1, bubbles: true })); void n; });
  await p.evaluate(() => document.querySelector('#flagsSec').scrollIntoView({ block: 'start' }));
  await sleep(300);
  await save(p, '3-writing-patterns.png');
  await p.close(); await doc.close();
}

// 4. Dark mode, coloured by author, with the contributors.
{
  const { doc, p } = await replay(L, D('STORY1'));
  await p.emulateMedia({ colorScheme: 'dark' });
  await p.click('[data-color="author"]');
  await p.click('#endBtn');
  await p.evaluate(() => { document.querySelector('#peopleSec').scrollIntoView({ block: 'end' }); document.getElementById('paperScroll').scrollTop = 1e6; });
  await sleep(400);
  await save(p, '4-authors-dark.png');
  await p.click('[data-color="none"]');
  await p.close(); await doc.close();
}

await L.ctx.close();
for (const f of fs.readdirSync(outDir)) console.log(`marketing/screenshots/${f}`);
