// Live-site tests in the real Chrome with Gemini Nano (extension as built: dist/chrome).
//   node test/web.mjs [--only=name] [--set=editors|translate]
// Writes screenshots to test/out/web/ and results to test/out/web/results.json.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { launch, ui } from './chrome.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'out', 'web');
fs.mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
const set = args.find(a => a.startsWith('--set='))?.slice(6);
execFileSync('node', [path.join(here, '..', 'scripts', 'build.mjs'), 'chrome'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function waitFor(fn, ms = 60000, step = 400) { const t0 = Date.now(); for (;;) { const v = await fn().catch(() => null); if (v) return v; if (Date.now() - t0 > ms) return v; await sleep(step); } }

const TEXT = 'Their going too the store tomorow and he dont know why. I has went to the libary yesterday but it were closed.';

// Editors: [name, url, selector of the editable element]
const EDITORS = [
  ['prosemirror', 'https://prosemirror.net/examples/basic/', '.ProseMirror'],
  ['lexical', 'https://playground.lexical.dev/', '[contenteditable="true"]'],
  ['quill', 'https://quilljs.com/playground/snow', '.ql-editor'],
  ['slate', 'https://www.slatejs.org/examples/richtext', '[data-slate-editor="true"]'],
  ['tiptap', 'https://tiptap.dev/docs/examples/basics/default-text-editor', '.ProseMirror[contenteditable="true"]'],
  ['ckeditor', 'https://ckeditor.com/ckeditor-5/demo/feature-rich/', '.ck-editor__editable'],
  ['httpbin-textarea', 'https://httpbin.org/forms/post', 'textarea[name=comments]'],
];
// Pages to translate: [name, url, target]
const PAGES = [
  ['wikipedia-fr', 'https://fr.wikipedia.org/wiki/Tour_Eiffel', 'en'],
  ['mdn-es', 'https://developer.mozilla.org/es/docs/Web/JavaScript/Guide/Introduction', 'en'],
  ['bbc-mundo', 'https://www.bbc.com/mundo', 'en'],
  ['hn', 'https://news.ycombinator.com/', 'es'],
  ['python-docs', 'https://docs.python.org/3/tutorial/introduction.html', 'de'],
  ['service-public-fr', 'https://www.service-public.fr/particuliers/vosdroits/N19811', 'en'],
  ['github-dark', 'https://github.com/microsoft/vscode', 'pt'],
  ['wikipedia-ar', 'https://en.wikipedia.org/wiki/Lighthouse', 'ar'],
];

const { ctx, sw, close } = await launch({ name: 'web' });
const results = {};
const marks = page => ui(page, root => root ? root.querySelectorAll('.mark').length : 0);

async function editor(page, [name, url, sel]) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(3500);
  // the editor may live in an iframe (Quill's playground)
  let el = null, fr = page;
  for (let i = 0; i < 30 && !el; i++) {
    for (const f of page.frames()) { const l = f.locator(sel).locator('visible=true').first(); if (await l.count().catch(() => 0)) { el = l; fr = f; break; } }
    if (!el) await sleep(500);
  }
  if (!el) throw new Error(`no editor ${sel}`);
  await page.keyboard.press('Escape'); // welcome dialogs (VisualEditor)
  await sleep(300);
  await el.scrollIntoViewIfNeeded();
  await el.click({ timeout: 5000 }).catch(() => el.focus());
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Backspace');
  await page.keyboard.type(TEXT, { delay: 3 });
  const t0 = Date.now();
  const n = await waitFor(async () => { const m = await marks(fr); return m >= 3 && m; }, 60000);
  const ms = Date.now() - t0;
  await sleep(500);
  await page.screenshot({ path: `${out}/${name}.png` });
  // accept all from the panel
  await ui(fr, root => root.querySelector('.fab')?.click());
  await waitFor(() => ui(fr, root => !!root.querySelector('.panel [data-a="all"]')), 5000);
  await page.screenshot({ path: `${out}/${name}-panel.png` });
  await ui(fr, root => root.querySelector('.panel [data-a="all"]')?.click());
  let prev = '';
  for (let i = 0; i < 20; i++) { await sleep(400); const t = await el.evaluate(e => e.value ?? e.innerText); if (t === prev) break; prev = t; }
  const text = await el.evaluate(e => (e.value ?? e.innerText).trim());
  // type more after the fixes: the editor must still work normally
  await page.keyboard.press('Escape');
  await el.click({ timeout: 5000 }).catch(() => el.focus());
  await page.keyboard.press('Meta+ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.type(' Done.', { delay: 5 });
  await sleep(300);
  const text2 = await el.evaluate(e => (e.value ?? e.innerText).trim());
  if (!text2.endsWith('Done.')) console.log('  after typing:', JSON.stringify(text2.slice(-80)));
  return { marks: n, firstUnderlinesMs: ms, after: text, stillEditable: text2.endsWith('Done.') };
}

async function translate(page, [name, url, to]) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await sleep(3000);
  const tabUrl = page.url();
  const t0 = Date.now();
  await sw.evaluate(async ([u, to]) => { const tabs = await chrome.tabs.query({}); const t = tabs.find(x => x.url === u); await chrome.tabs.sendMessage(t.id, { type: 'translatePage', to }, { frameId: 0 }); }, [tabUrl, to]);
  const n = await waitFor(async () => { const k = await page.evaluate(() => document.querySelectorAll('[data-reword-tr]').length); return k >= 8 && k; }, 90000);
  const ms = Date.now() - t0;
  await sleep(4000);
  const count = await page.evaluate(() => document.querySelectorAll('[data-reword-tr]').length);
  const bar = await ui(page, root => root?.querySelector('.bar .msg')?.textContent);
  await page.screenshot({ path: `${out}/${name}.png` });
  const sample = await page.evaluate(() => [...document.querySelectorAll('font[data-reword-tr]')].slice(0, 4).map(f => f.textContent.slice(0, 100)));
  // scroll down: more gets translated
  await page.mouse.wheel(0, 3000); await sleep(5000);
  const afterScroll = await page.evaluate(() => document.querySelectorAll('[data-reword-tr]').length);
  await page.screenshot({ path: `${out}/${name}-scrolled.png` });
  await ui(page, root => root.querySelector('.bar [data-a="orig"]')?.click());
  await sleep(300);
  const left = await page.evaluate(() => document.querySelectorAll('[data-reword-tr], font.reword-tr').length);
  return { firstBatch: n, firstMs: ms, count, afterScroll, bar, sample, leftoversAfterRestore: left };
}

const todo = [...(set !== 'translate' ? EDITORS.map(e => ['editor', e]) : []), ...(set !== 'editors' ? PAGES.map(p => ['translate', p]) : [])];
for (const [kind, c] of todo) {
  if (only && !c[0].includes(only)) continue;
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  const errs = [];
  page.on('console', m => { if (m.text().startsWith('[rw]')) console.log('  ', m.text()); });
  page.on('pageerror', e => { if (/reword|RW\./i.test(e.stack || '')) errs.push(e.message); });
  try { results[c[0]] = await (kind === 'editor' ? editor : translate)(page, c); }
  catch (e) { results[c[0]] = { error: e.message.split('\n')[0] }; await page.screenshot({ path: `${out}/${c[0]}-error.png` }).catch(() => {}); }
  if (errs.length) results[c[0]].errors = errs;
  console.log(c[0], JSON.stringify(results[c[0]]));
  await page.close();
}
fs.writeFileSync(`${out}/results.json`, JSON.stringify(results, null, 2));
await close();
