// End-to-end tests in the real Chrome with Gemini Nano, using the extension as built for
// Chrome (dist/chrome, the shipped manifest). Local fixtures by default; --web adds live sites.
//   node test/run.mjs [--only=name] [--web] [--headed]
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { launch, ui } from './chrome.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'out');
fs.mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
execFileSync('node', [path.join(here, '..', 'scripts', 'build.mjs'), 'chrome'], { stdio: 'ignore' });

const server = http.createServer((req, res) => {
  const f = path.join(here, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(here, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

const { ctx, sw, close } = await launch({ headless: !args.includes('--headed'), name: 'run' });
const results = {};
const errors = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 60000, step = 300) { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) return v; await sleep(step); } }
const marks = page => ui(page, root => root ? [...root.querySelectorAll('.mark')].length : -1);
const fabText = page => ui(page, root => root?.querySelector('.fab')?.textContent ?? null);

const cases = {
  async textarea(page) {
    await page.goto(`${base}/writing.html`);
    await page.click('#ta');
    await page.keyboard.type('Their going too the store tomorow, and he dont know why. I has went to the libary yesterday but it were closed.', { delay: 2 });
    const t0 = Date.now();
    const n = await waitFor(async () => (await marks(page)) >= 3 && (await fabText(page)));
    const ms = Date.now() - t0;
    const count = await fabText(page);
    await page.screenshot({ path: `${out}/textarea.png` });
    // hover the first mark → card → accept
    const first = await ui(page, root => { const r = root.querySelector('.mark').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top - 6 }; });
    await page.mouse.move(first.x, first.y);
    await waitFor(() => ui(page, root => !!root.querySelector('.card')), 3000, 100);
    await page.screenshot({ path: `${out}/textarea-card.png` });
    const cardText = await ui(page, root => root.querySelector('.card')?.innerText);
    const before = await page.inputValue('#ta');
    await ui(page, root => root.querySelector('.card [data-a="accept"].btn').click());
    await sleep(300);
    const after = await page.inputValue('#ta');
    // undo works
    await page.keyboard.press('Meta+z');
    await sleep(200);
    const undone = await page.inputValue('#ta');
    return { marks: n, count, ms, cardText, changed: before !== after, after, undoRestores: undone === before };
  },
  async contenteditable(page) {
    await page.goto(`${base}/writing.html`);
    await page.click('#ce');
    await page.keyboard.type('Me and him was planning a trip to paris, but we cant decide wich hotel to book.', { delay: 2 });
    await page.keyboard.press('Enter');
    await page.keyboard.type('This is alot of fun.', { delay: 2 });
    await waitFor(async () => (await marks(page)) >= 3 && (await fabText(page)));
    await page.screenshot({ path: `${out}/ce.png` });
    // open the panel and accept all
    await ui(page, root => root.querySelector('.fab').click());
    await waitFor(() => ui(page, root => !!root.querySelector('.panel .sug')), 5000, 100);
    await sleep(2500); // tone
    await page.screenshot({ path: `${out}/ce-panel.png` });
    const sugs = await ui(page, root => [...root.querySelectorAll('.panel .sug')].map(s => s.innerText.replace(/\s+/g, ' ')));
    await ui(page, root => root.querySelector('[data-a="all"]').click());
    await sleep(500);
    const text = await page.locator('#ce').innerText();
    const html = await page.locator('#ce').innerHTML();
    return { sugs, text, html };
  },
  async rewrite(page) {
    await page.goto(`${base}/writing.html`);
    await page.click('#ta');
    await page.keyboard.type('hey, can u send me the report by tmrw? thx', { delay: 2 });
    await waitFor(() => fabText(page) );
    await ui(page, root => root.querySelector('.fab').click());
    await waitFor(() => ui(page, root => !!root.querySelector('.panel')), 3000, 100);
    await ui(page, root => root.querySelector('[data-style="formal"]').click());
    const res = await waitFor(() => ui(page, root => { const a = root.querySelector('.result .acts'); return a && !a.hidden && root.querySelector('.result .out').textContent; }), 30000);
    await page.screenshot({ path: `${out}/rewrite.png` });
    await ui(page, root => root.querySelector('[data-r="replace"]').click());
    await sleep(300);
    // AI writing
    await page.fill('#ta', '');
    await page.click('#ta');
    await ui(page, root => { if (!root.querySelector('.panel')) root.querySelector('.fab')?.click(); });
    await waitFor(() => ui(page, root => !!root.querySelector('#ask')), 3000, 100);
    const ask = await ui(page, root => { const i = root.querySelector('#ask'); i.focus(); return !!i; });
    await page.keyboard.type('Write a two-sentence thank-you note to a colleague who helped me move.');
    await page.keyboard.press('Enter');
    const wrote = await waitFor(() => ui(page, root => { const a = root.querySelector('.result .acts'); return a && !a.hidden && root.querySelector('.result .out').textContent; }), 30000);
    await page.screenshot({ path: `${out}/write.png` });
    await ui(page, root => root.querySelector('[data-r="insert"]').click());
    return { formal: res, replacedTo: await page.inputValue('#ta').then(v => v || '(empty)'), ask, wrote };
  },
  async translatePage(page) {
    await page.goto(`${base}/article-fr.html`);
    const before = await page.evaluate(() => document.body.innerHTML);
    await sw.evaluate(async () => { const [t] = await chrome.tabs.query({ url: '*://127.0.0.1/*article-fr*' }); await chrome.tabs.sendMessage(t.id, { type: 'translatePage', to: 'en' }, { frameId: 0 }); });
    await waitFor(() => page.evaluate(() => document.querySelectorAll('[data-reword-tr]').length >= 6), 30000);
    await sleep(500);
    await page.screenshot({ path: `${out}/translate-page.png` });
    const tr = await page.evaluate(() => [...document.querySelectorAll('font[data-reword-tr]')].map(f => f.textContent));
    const codeUntouched = await page.evaluate(() => !document.querySelector('pre [data-reword-tr]'));
    await ui(page, root => root.querySelector('.bar [data-a="orig"]').click());
    await sleep(200);
    const after = await page.evaluate(() => document.body.innerHTML);
    // replace mode
    await sw.evaluate(() => chrome.storage.sync.set({ pageMode: 'replace' }));
    await sleep(200);
    await sw.evaluate(async () => { const [t] = await chrome.tabs.query({ url: '*://127.0.0.1/*article-fr*' }); await chrome.tabs.sendMessage(t.id, { type: 'translatePage', to: 'en' }, { frameId: 0 }); });
    await waitFor(() => page.evaluate(() => document.querySelectorAll('[data-reword-tr]').length >= 6), 30000);
    await sleep(500);
    await page.screenshot({ path: `${out}/translate-replace.png` });
    const linkKept = await page.evaluate(() => document.querySelector('a')?.textContent);
    await ui(page, root => root.querySelector('.bar [data-a="orig"]').click());
    await sleep(200);
    const after2 = await page.evaluate(() => document.body.innerHTML);
    await sw.evaluate(() => chrome.storage.sync.set({ pageMode: 'bilingual' }));
    return { translations: tr, codeUntouched, restoredBilingual: before === after, restoredReplace: before === after2, linkKept };
  },
  async selection(page) {
    await page.goto(`${base}/article-fr.html`);
    await sleep(800); // content scripts run at document_idle
    let step = 'select';
    const click = async sel => { step = sel; const ok = await ui(page, (root, s) => { const e = root?.querySelector(s); e?.click(); return !!e; }, sel); if (!ok) throw new Error(`missing ${sel}`); };
    const box = await page.locator('p').first().boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5); await page.mouse.down(); await page.mouse.move(box.x + box.width - 5, box.y + box.height - 5, { steps: 5 }); await page.mouse.up();
    await waitFor(() => ui(page, root => !!root?.querySelector('.bub')), 3000, 100);
    await click('.bub [data-a]');
    const t = await waitFor(() => ui(page, root => { const o = root.querySelector('.sheet .out'); return o && !o.classList.contains('muted') && o.textContent; }), 30000);
    await page.screenshot({ path: `${out}/selection.png` });
    await click('[data-t="explain"]');
    const ex = await waitFor(() => ui(page, root => root.querySelector('.sheet .acts') && root.querySelector('.sheet .out').textContent), 30000);
    await page.screenshot({ path: `${out}/explain.png` });
    // define a word: double-click selects it
    await page.keyboard.press('Escape');
    const w = await page.evaluate(() => { const n = document.querySelector('h1').firstChild; const i = n.data.indexOf('printemps'); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 9); const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; });
    await page.mouse.dblclick(w.x, w.y);
    await waitFor(() => ui(page, root => !!root?.querySelector('.bub')), 3000, 100);
    await click('.bub [data-a]');
    const got = await waitFor(() => ui(page, root => !!root.querySelector('[data-t="define"]')), 3000, 100);
    if (!got) return { translation: t, explain: ex, defineMissing: await page.evaluate(() => JSON.stringify(getSelection().toString())), tabs: await ui(page, root => root.querySelector('.sheet')?.innerText) };
    await click('[data-t="define"]');
    const def = await waitFor(() => ui(page, root => root.querySelector('.sheet .def')?.innerText), 30000);
    await page.screenshot({ path: `${out}/define.png` });
    return { translation: t, explain: ex, define: def };
  },
};

for (const [name, fn] of Object.entries(cases)) {
  if (only && !name.includes(only)) continue;
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  const t0 = Date.now();
  try { results[name] = { ...(await fn(page)), seconds: (Date.now() - t0) / 1000 }; }
  catch (e) { results[name] = { error: e.message.split('\n')[0] }; }
  console.log(name, JSON.stringify(results[name], null, 1));
  await page.close();
}
const swErrors = await sw.evaluate(() => globalThis.__errors || []).catch(() => []);
fs.writeFileSync(`${out}/results.json`, JSON.stringify({ results, errors, swErrors }, null, 2));
if (errors.length) console.log('page errors:', errors);
await close();
server.close();
