// Real screenshots of ReWord in each state the store screenshots and the demo video need.
// Runs the built extension (dist/chrome) in Google Chrome with Gemini Nano (test/.profile-nano;
// run `node test/setup-nano.mjs` once). Used by store-screenshots.mjs and demo-video/assets.mjs.
//   captureAll({ out, dpr }) → writes PNGs to `out` and returns meta (positions in CSS px).
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { launch, ui } from '../test/chrome.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const sleep = ms => new Promise(r => setTimeout(r, ms));
export const W = 1280, H = 800;
export const TEXT = 'Hi Sam,\n\nThank you for the invite. Unfortunatly I cant make it to the workshop on thursday, their is a client meeting I has to attend. Could we meet next week instead.\n\nBest,\nAlex';
const WIKI = 'https://fr.wikipedia.org/wiki/Phare';

async function waitFor(fn, ms = 60000, step = 250) {
  const t0 = Date.now();
  for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout'); await sleep(step); }
}

export async function captureAll({ out, dpr = 1, only } = {}) {
  fs.mkdirSync(out, { recursive: true });
  execFileSync('node', [path.join(root, 'scripts', 'build.mjs'), 'chrome'], { stdio: 'ignore' });
  // the compose page, served over http so content scripts run on it
  const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(fs.readFileSync(path.join(here, 'demo-pages', 'compose.html'))); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const COMPOSE = `http://127.0.0.1:${server.address().port}/compose`;
  const { ctx, sw, url, close } = await launch({ name: 'shots' });
  const meta = { W, H, dpr };
  const newPage = async (scheme = 'light', w = W, h = H) => {
    const p = await ctx.newPage();
    const s = await p.context().newCDPSession(p);
    await s.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile: false });
    await p.emulateMedia({ colorScheme: scheme });
    return p;
  };
  const shot = (p, name, opts) => p.screenshot({ path: path.join(out, name), ...opts });
  const box = (p, fn, arg) => ui(p, fn, arg);
  const textRect = (p, word) => p.evaluate(w => {
    const el = document.getElementById('body');
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
    while ((n = tw.nextNode())) { const i = n.data.indexOf(w); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + w.length); const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; } }
    return null;
  }, word);

  try {
    // ---------------------------------------------------------------- writing
    for (const scheme of only === 'translate' ? [] : ['light', 'dark']) {
      const p = await newPage(scheme);
      await p.goto(COMPOSE);
      await sleep(800);
      await p.click('#body');
      await p.keyboard.type(TEXT, { delay: 4 });
      try {
        await waitFor(async () => (await ui(p, r => r?.querySelectorAll('.mark').length || 0)) >= 4, 90000);
      } catch (e) { await shot(p, 'debug-compose.png'); console.log('marks:', await ui(p, r => r?.querySelectorAll('.mark').length), await p.evaluate(() => document.getElementById('body').innerText)); throw e; }
      await sleep(4000); // the style pass
      await p.mouse.move(5, 5);
      await sleep(400);
      const k = scheme === 'light' ? '' : '-dark';
      if (scheme === 'light') {
        // plain text, without ReWord's layer, for the "before" frame
        await ui(p, r => { r.host.style.visibility = 'hidden'; });
        await shot(p, 'compose-plain.png');
        await ui(p, r => { r.host.style.visibility = ''; });
        await shot(p, 'compose-marks.png');
        meta.body = await p.evaluate(() => { const b = document.getElementById('body').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
        meta.word = await textRect(p, 'Unfortunatly');
      }
      // hover a mistake → card
      const wr = await textRect(p, 'Unfortunatly');
      await p.mouse.move(wr.x + wr.w / 2, wr.y + wr.h - 3);
      await waitFor(() => ui(p, r => !!r.querySelector('.card')), 5000);
      await sleep(400);
      await shot(p, `compose-card${k}.png`);
      if (scheme === 'light') {
        meta.card = await box(p, r => { const b = r.querySelector('.card').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
        meta.accept = await box(p, r => { const b = r.querySelector('.card .acts [data-a="accept"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
        await ui(p, r => r.querySelector('.card .acts [data-a="accept"]').click());
        await sleep(1500);
        await p.mouse.move(5, 5);
        await sleep(500);
        await shot(p, 'compose-accepted.png');
      }
      // corner button → panel
      await p.mouse.move(5, 5);
      await sleep(400);
      const fab = await box(p, r => { const b = r.querySelector('.fab').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
      await ui(p, r => r.querySelector('.fab').click());
      await waitFor(() => ui(p, r => !!r.querySelector('.panel [data-a="all"]')), 10000);
      await sleep(600);
      await shot(p, `compose-panel${k}.png`);
      if (scheme === 'light') {
        meta.fab = fab;
        meta.panel = await box(p, r => { const b = r.querySelector('.panel').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
        meta.all = await box(p, r => { const b = r.querySelector('.panel [data-a="all"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
        await ui(p, r => r.querySelector('.panel [data-a="all"]').click());
        let prev = '';
        for (let i = 0; i < 20; i++) { await sleep(400); const t = await p.evaluate(() => document.getElementById('body').innerText); if (t === prev) break; prev = t; }
        meta.fixed = prev;
        await sleep(600);
        await shot(p, 'compose-all.png');
        // rewrite: More formal
        meta.formal = await box(p, r => { const b = r.querySelector('.panel [data-style="formal"]').getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
        await ui(p, r => r.querySelector('.panel [data-style="formal"]').click());
        await waitFor(() => ui(p, r => { const a = r.querySelector('#result .acts'); return a && !a.hidden; }), 90000);
        await ui(p, r => r.querySelector('#result')?.scrollIntoView({ block: 'nearest' }));
        await sleep(500);
        await shot(p, 'compose-rewrite.png');
        meta.result = await box(p, r => { const b = r.querySelector('#result').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
      }
      await p.close();
    }

    // ---------------------------------------------------------------- page translation
    if (only !== 'writing') {
      const p = await newPage('light');
      await p.goto(WIKI, { waitUntil: 'domcontentloaded' });
      await sleep(3500);
      await shot(p, 'wiki.png');
      meta.wikiTitle = await p.title();
      // the popup, opened over this tab
      const tabId = await sw.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url === u)?.id, p.url());
      const pop = await newPage('light', 340, 600);
      await pop.addInitScript(tid => { chrome.tabs.query = async () => [await chrome.tabs.get(tid)]; }, tabId);
      await pop.goto(url('pages/popup.html'));
      await sleep(1200);
      const ph = await pop.evaluate(() => document.documentElement.scrollHeight);
      const s = await pop.context().newCDPSession(pop);
      await s.send('Emulation.setDeviceMetricsOverride', { width: 340, height: ph, deviceScaleFactor: dpr, mobile: false });
      await sleep(300);
      await shot(pop, 'popup.png');
      meta.popup = { w: 340, h: ph, translate: await pop.evaluate(() => { const b = document.getElementById('translate').getBoundingClientRect(); return { x: b.x + 120, y: b.y + b.height / 2 }; }) };
      await pop.close();
      await sw.evaluate(async id => chrome.tabs.sendMessage(id, { type: 'translatePage', to: 'en' }, { frameId: 0 }), tabId);
      await waitFor(() => p.evaluate(() => document.querySelectorAll('[data-reword-tr]').length >= 10), 120000);
      await sleep(6000);
      await shot(p, 'wiki-translated.png');
      meta.wikiPara = await p.evaluate(() => {
        const f = [...document.querySelectorAll('font.reword-tr')].find(e => { const b = e.getBoundingClientRect(); return b.top > 150 && b.bottom < 760 && b.width > 300; });
        const b = (f?.parentElement || document.body).getBoundingClientRect();
        return { x: b.x, y: b.y, w: b.width, h: b.height };
      });
      await p.close();

      // ---------------------------------------------------------------- documents
      const d = await newPage('light');
      await d.goto(url('pages/documents.html?open=1'));
      await d.waitForSelector('#choose');
      await d.selectOption('#to', 'es');
      await d.setInputFiles('#file', path.join(root, 'test', 'fixtures', 'docs', 'brochure.pdf'));
      await waitFor(async () => {
        const st = await d.evaluate(() => [...globalThis.rwDocs.jobs].at(-1)?.state);
        if (st === 'needs') await d.click('.job .actions .btn.primary');
        return st === 'done';
      }, 8 * 60000, 1000);
      await sleep(3500); // let the toast go
      await shot(d, 'documents.png');
      meta.job = await d.evaluate(() => { const b = document.querySelector('.job').getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
      // the original and the translation, page 1, rendered by pdf.js
      const href = await d.evaluate(() => document.querySelector('.job .actions a.btn').href);
      const pages = await d.evaluate(async ([href, orig]) => {
        const pdfjs = await import(new URL('../vendor/pdfjs/pdf.mjs', location.href).href);
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.mjs', location.href).href;
        const render = async data => {
          const pdf = await pdfjs.getDocument({ data }).promise;
          const pg = await pdf.getPage(1);
          const v = pg.getViewport({ scale: 2 });
          const c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
          await pg.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
          return c.toDataURL().split(',')[1];
        };
        const tr = new Uint8Array(await (await fetch(href)).arrayBuffer());
        return [await render(Uint8Array.from(atob(orig), c => c.charCodeAt(0))), await render(tr)];
      }, [href, fs.readFileSync(path.join(root, 'test', 'fixtures', 'docs', 'brochure.pdf')).toString('base64')]);
      fs.writeFileSync(path.join(out, 'brochure-en.png'), Buffer.from(pages[0], 'base64'));
      fs.writeFileSync(path.join(out, 'brochure-es.png'), Buffer.from(pages[1], 'base64'));
      await d.close();
    }
  } finally {
    await close();
    server.close();
  }
  fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta, null, 2));
  return meta;
}
