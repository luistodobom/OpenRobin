// End-to-end: the "Translate documents" page of the built Chrome extension (dist/chrome), in
// the installed Google Chrome with the real on-device translator (Gemini Nano profile clone,
// see test/chrome.mjs). Translates real documents en → es through the page's own file input
// and Save link, and screenshots the page in light and dark.
//
//   node test/docs-e2e.mjs [--headed] [--files=report.docx,brochure.pdf] [--to=es]
//
// Outputs: test/out/docs/e2e/ (translated files, page screenshots, PDF page renders).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build } from '../scripts/build.mjs';
import { launch } from './chrome.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const files = (args.find(a => a.startsWith('--files='))?.slice(8) || 'report.docx,brochure.pdf').split(',');
const to = args.find(a => a.startsWith('--to='))?.slice(5) || 'es';
const out = path.join(here, 'out', 'docs', 'e2e');
fs.mkdirSync(out, { recursive: true });
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s]`, ...a);

const ext = build('chrome');
const { ctx, url, close } = await launch({ ext, headless: !args.includes('--headed'), name: 'docs' });
const results = [];
try {
  const page = await ctx.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  page.on('pageerror', e => log('page error:', e.message));
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') log('console:', m.text().slice(0, 300)); });
  await page.goto(url('pages/documents.html?open=1'));
  await page.waitForSelector('#choose');
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(out, 'page-light-open.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(out, 'page-dark-empty.png') });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForTimeout(500);
  await page.selectOption('#to', to);

  for (const f of files) {
    log('translating', f);
    const started = Date.now();
    await page.setInputFiles('#file', path.join(here, 'fixtures', 'docs', f));
    // wait for done/error; click "Download and translate" if a language pack is needed
    let state;
    for (;;) {
      await page.waitForTimeout(1000);
      state = await page.evaluate(name => {
        const j = [...globalThis.rwDocs.jobs].reverse().find(x => x.file.name === name);
        return j && { state: j.state, progress: j.progress, error: j.error, from: j.from, stats: j.stats, name: j.result?.name };
      }, f);
      if (state?.state === 'needs') {
        log('  needs a download → clicking the button');
        await page.screenshot({ path: path.join(out, 'page-needs-download.png') });
        await page.click('.job .actions .btn.primary');
      }
      if (['done', 'error', 'cancelled'].includes(state?.state)) break;
      if (Date.now() - started > 8 * 60_000) { state = { state: 'timeout' }; break; }
      if ((Date.now() - started) % 10_000 < 1000) log(`  ${state?.state} ${Math.round((state?.progress || 0) * 100)}%`);
    }
    log('  →', JSON.stringify(state), `${((Date.now() - started) / 1000).toFixed(1)}s`);
    const rec = { file: f, ...state, seconds: (Date.now() - started) / 1000 };
    if (state.state === 'done') {
      // save through the real Save link
      const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }).catch(() => null), page.click(`.job:first-child .actions a.btn`)]);
      const target = path.join(out, state.name);
      if (dl) { await dl.saveAs(target); rec.savedVia = 'download link'; }
      else {
        const b64 = await page.evaluate(async () => {
          const href = document.querySelector('.job:first-child .actions a.btn').href;
          const bytes = new Uint8Array(await (await fetch(href)).arrayBuffer());
          let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          return btoa(s);
        });
        fs.writeFileSync(target, Buffer.from(b64, 'base64')); rec.savedVia = 'blob fetch';
      }
      rec.out = target;
      if (f.endsWith('.pdf')) {
        const b64 = fs.readFileSync(target).toString('base64');
        const pages = await page.evaluate(async b64 => {
          const pdfjs = await import(new URL('../vendor/pdfjs/pdf.mjs', location.href).href);
          pdfjs.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.mjs', location.href).href;
          const pdf = await pdfjs.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise;
          const res = [];
          for (let i = 1; i <= pdf.numPages; i++) {
            const p = await pdf.getPage(i);
            const v = p.getViewport({ scale: 1.3 });
            const c = document.createElement('canvas'); c.width = v.width; c.height = v.height;
            await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
            res.push({ png: c.toDataURL().split(',')[1], text: (await p.getTextContent()).items.map(t => t.str).join(' ') });
          }
          return res;
        }, b64);
        pages.forEach((p, i) => fs.writeFileSync(target.replace(/\.pdf$/, `.p${i + 1}.png`), Buffer.from(p.png, 'base64')));
        rec.text = pages.map(p => p.text).join('\n').slice(0, 400);
      }
    }
    results.push(rec);
  }
  await page.screenshot({ path: path.join(out, 'page-light-done.png') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(out, 'page-dark-done.png') });
} finally {
  await close();
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
