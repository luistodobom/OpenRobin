// Document translation tests (lib/docs/*), run in Playwright Chromium with a fake translator
// (wraps every text in «…» and upper-cases it) so they are fast and deterministic.
//
//   node test/docs.mjs            unit tests: every fixture × replace/bilingual (+ an RTL target)
//   node test/docs.mjs --only=pdf only fixtures whose name contains "pdf"
//
// Outputs go to test/out/docs/: the translated files, PNG renders of PDF pages, Quick Look
// thumbnails of Office files (qlmanage) and results.json. The checks: XML parts parse, images
// and formatting runs are kept, numbers/formulas/code/timings are untouched, textutil opens
// the DOCX, PDFs have a searchable text layer of the translation. Look at the PNGs too.
//
// The PDF fixtures (brochure.pdf, scanned.pdf) are printed here with page.pdf(); the others
// come from test/make-doc-fixtures.py.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { chromium } from 'playwright';

const root = path.dirname(fileURLToPath(import.meta.url));
const extDir = path.join(root, '..', 'extension');
const fixtures = path.join(root, 'fixtures', 'docs');
const out = path.join(root, 'out', 'docs');
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
fs.mkdirSync(out, { recursive: true });

// ---------------------------------------------------------------- static server
const TYPES = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.wasm': 'application/wasm', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = u.startsWith('/fixtures/') ? path.join(fixtures, u.slice(10)) : u === '/' ? null : path.join(extDir, u);
  if (!file) { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><meta charset="utf-8"><title>docs test</title><body></body>'); }
  if (!file.startsWith(extDir) && !file.startsWith(fixtures)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', e => console.log('  page error:', e.message));
page.on('console', m => { if (m.type() === 'error') console.log('  console:', m.text()); });

// ---------------------------------------------------------------- PDF fixtures
const brochure = `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 18mm; }
  body { font-family: Georgia, serif; font-size: 11pt; color: #222; line-height: 1.4; }
  h1 { font-family: Helvetica, Arial, sans-serif; color: #1a4d8f; font-size: 24pt; margin: 0 0 6pt; }
  h2 { font-family: Helvetica, Arial, sans-serif; font-size: 15pt; margin: 18pt 0 6pt; }
  .box { background: #1a4d8f; color: white; padding: 10pt 14pt; border-radius: 6pt; font-family: Helvetica, Arial, sans-serif; }
  table { border-collapse: collapse; width: 100%; font-family: Helvetica, Arial, sans-serif; font-size: 10pt; }
  td, th { border: 1px solid #999; padding: 4pt 6pt; text-align: left; } th { background: #f0e6c8; }
  .cols { columns: 2; column-gap: 18pt; }
  .page2 { page-break-before: always; }
  img { width: 160px; height: 107px; float: right; margin: 0 0 8pt 12pt; }
</style></head><body>
<h1>The Riverside Garden Shop</h1>
<p><i>A small shop with a big heart, open every day since 1998.</i></p>
<img src="data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="107"><rect width="160" height="107" fill="#7fb069"/><circle cx="50" cy="55" r="30" fill="#f4d35e"/><rect x="95" y="30" width="45" height="60" fill="#ee964b"/></svg>')}">
<p>Our shop sells plants, seeds, tools and everything you need to make your garden beautiful. We grow most of our flowers ourselves, in the greenhouse behind the shop, and we are always happy to give advice to new gardeners.</p>
<p>This spring we are adding a <b>coffee corner</b> where you can rest, read a gardening magazine and meet other people from the neighbourhood.</p>
<div class="box">Special offer: bring this leaflet and get ten percent off your first order.</div>
<h2>Prices</h2>
<table><tr><th>Product</th><th>Size</th><th>Price</th></tr>
<tr><td>Tomato plants</td><td>Small pot</td><td>2.50</td></tr>
<tr><td>Garden gloves</td><td>Medium</td><td>7.90</td></tr>
<tr><td>Flower seeds</td><td>Packet</td><td>1.20</td></tr></table>
<div class="page2"><h2>Opening hours and events</h2>
<div class="cols"><p>From Monday to Friday the shop opens at nine in the morning and closes at six in the evening. On Saturdays we open one hour earlier, because many customers like to come before breakfast.</p>
<p>Every first Sunday of the month we organise a free workshop for children. They learn how to plant seeds, how to water plants and why bees are so important for our gardens.</p>
<p>In autumn we hold a big market with local farmers, music and hot soup. Everyone is welcome, and entry is free.</p></div>
<p style="text-align:center;font-family:Helvetica;font-size:9pt;color:#777">Riverside Garden Shop, 12 Mill Lane. Thank you for supporting local businesses.</p></div>
</body></html>`;
if (!fs.existsSync(path.join(fixtures, 'brochure.pdf'))) {
  await page.setContent(brochure, { waitUntil: 'load' });
  await page.pdf({ path: path.join(fixtures, 'brochure.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
}
if (!fs.existsSync(path.join(fixtures, 'scanned.pdf'))) {
  // a "scan": the same page as a picture, no text layer
  await page.setViewportSize({ width: 800, height: 1000 });
  await page.setContent(brochure);
  const png = await page.screenshot();
  await page.setContent(`<img src="data:image/png;base64,${png.toString('base64')}" style="width:100%">`);
  await page.pdf({ path: path.join(fixtures, 'scanned.pdf'), format: 'A4' });
  await page.setViewportSize({ width: 1200, height: 900 });
}

await page.goto(base + '/');

// ---------------------------------------------------------------- cases
const files = fs.readdirSync(fixtures).filter(f => !f.startsWith('.') && !f.startsWith('_') && (!only || f.includes(only)));
const cases = [];
for (const f of files) for (const mode of ['replace', 'bilingual']) cases.push({ file: f, mode, to: 'es' });
for (const f of ['report.docx', 'brochure.pdf', 'slides.pptx']) if (files.includes(f)) cases.push({ file: f, mode: 'replace', to: 'ar' });

const results = [];
for (const c of cases) {
  const t0 = Date.now();
  const r = await page.evaluate(async ({ file, mode, to }) => {
    const { translateDocument } = await import('/lib/docs/index.js');
    const buf = await (await fetch('/fixtures/' + file)).arrayBuffer();
    const arabic = ['مرحبا', 'بالعالم', 'الحديقة', 'جميلة', 'اليوم', 'شكرا'];
    let calls = 0, maxBatch = 0, maxChars = 0;
    const translate = async texts => {
      calls++; maxBatch = Math.max(maxBatch, texts.length); maxChars = Math.max(maxChars, texts.join('').length);
      return to === 'ar'
        ? texts.map(t => t.split(/\s+/).map((w, i) => arabic[i % arabic.length]).join(' '))
        : texts.map(t => '«' + t.toUpperCase() + '»');
    };
    const progress = [];
    try {
      const res = await translateDocument(new File([buf], file), { translate, mode, to, onProgress: p => progress.push(p) });
      const bytes = new Uint8Array(await res.blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { ok: true, name: res.name, stats: res.stats, b64: btoa(bin), calls, maxBatch, maxChars, lastProgress: progress.at(-1), monotonic: progress.every((p, i) => !i || p >= progress[i - 1] - 1e-9) };
    } catch (e) { return { ok: false, error: e.message }; }
  }, c);
  const ms = Date.now() - t0;
  const rec = { ...c, ms, ok: r.ok, error: r.error, stats: r.stats, calls: r.calls, maxBatch: r.maxBatch, maxChars: r.maxChars, progressEnd: r.lastProgress, monotonic: r.monotonic };
  if (r.ok) {
    const ext = path.extname(c.file);
    const outFile = path.join(out, `${path.basename(c.file, ext)}.${c.mode}.${c.to}${ext}`);
    fs.writeFileSync(outFile, Buffer.from(r.b64, 'base64'));
    rec.out = outFile;
  }
  results.push(rec);
  console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${c.file.padEnd(14)} ${c.mode.padEnd(9)} ${c.to}  ${ms}ms  ${r.ok ? JSON.stringify(r.stats) + ` calls=${r.calls} maxBatch=${r.maxBatch}` : r.error}`);
}

// Cancel: abort during the first translate() call; the handler must stop with an AbortError.
for (const file of ['brochure.pdf', 'report.docx']) {
  const r = await page.evaluate(async file => {
    const { translateDocument } = await import('/lib/docs/index.js');
    const buf = await (await fetch('/fixtures/' + file)).arrayBuffer();
    const ctl = new AbortController();
    let calls = 0;
    const translate = async texts => { calls++; ctl.abort(); await new Promise(r => setTimeout(r, 50)); return texts; };
    try { await translateDocument(new File([buf], file), { translate, to: 'es', signal: ctl.signal }); return { name: 'finished', calls }; }
    catch (e) { return { name: e.name, calls }; }
  }, file);
  results.push({ file, mode: 'cancel', to: 'es', cancelOk: r.name === 'AbortError' && r.calls === 1, error: JSON.stringify(r) });
}

// ---------------------------------------------------------------- checks
const checks = [];
const check = (name, cond, detail = '') => { checks.push({ name, pass: !!cond, detail }); console.log(`${cond ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`); };
const py = (code, ...args) => execFileSync('python3', ['-I', '-c', code, ...args], { encoding: 'utf8' });
const PY_ZIP = `
import sys, zipfile, json, xml.dom.minidom as m
z = zipfile.ZipFile(sys.argv[1]); bad = []; texts = {}
for n in z.namelist():
    if n.endswith('.xml') or n.endswith('.rels') or n.endswith('.xhtml') or n.endswith('.opf') or n.endswith('.ncx'):
        d = z.read(n)
        try: m.parseString(d)
        except Exception as e: bad.append(n + ': ' + str(e))
        texts[n] = d.decode('utf8', 'replace')
print(json.dumps({'bad': bad, 'names': z.namelist(), 'first': z.infolist()[0].filename, 'firstStored': z.infolist()[0].compress_type == 0, 'texts': texts}))`;
const unzip = f => JSON.parse(py(PY_ZIP, f));
const get = (file, mode, to = 'es') => results.find(r => r.file === file && r.mode === mode && r.to === to);

for (const r of results.filter(r => r.mode === 'cancel')) check(`${r.file}: Cancel stops after the current batch`, r.cancelOk, r.error);
for (const r of results.filter(r => r.mode !== 'cancel')) check(`${r.file} ${r.mode} ${r.to} translated`, r.ok || (r.file === 'scanned.pdf' && /scanned/.test(r.error || '')), r.error || '');
for (const r of results.filter(r => r.ok && r.mode !== 'cancel')) check(`${r.file} ${r.mode}: batches ≤ 20 texts`, r.maxBatch <= 20 && r.progressEnd > 0.99 && r.monotonic, `max ${r.maxBatch} texts, ${r.maxChars} chars, progress end ${r.progressEnd}`);

for (const r of results.filter(r => r.ok && /\.(docx|pptx|xlsx|odt|epub)$/.test(r.file))) {
  const z = unzip(r.out);
  const orig = unzip(path.join(fixtures, r.file));
  check(`${path.basename(r.out)}: all XML parts parse`, !z.bad.length, z.bad.join('; '));
  check(`${path.basename(r.out)}: same parts as the original`, JSON.stringify(z.names) === JSON.stringify(orig.names));
  const all = Object.values(z.texts).join('\n');
  if (r.to === 'es') check(`${path.basename(r.out)}: contains translations`, /«/.test(all));
  if (r.mode === 'bilingual' && r.to === 'es') check(`${path.basename(r.out)}: keeps the original text too`, /Garden|garden|shop|Sales|Product|river|neighbours|meeting|spring/i.test(all.replace(/«[^»]*»/g, '')));
  if (r.file === 'report.docx') {
    const d = z.texts['word/document.xml'];
    check(`${path.basename(r.out)}: image kept`, z.names.includes('word/media/image1.png') && /r:embed="rIdImg"/.test(d));
    check(`${path.basename(r.out)}: bold/italic runs kept`, (d.match(/<w:b\/>/g) || []).length >= (orig.texts['word/document.xml'].match(/<w:b\/>/g) || []).length && /<w:i\/>/.test(d));
    check(`${path.basename(r.out)}: header translated`, r.to !== 'es' || /«GARDEN SHOP/.test(z.texts['word/header1.xml']));
    check(`${path.basename(r.out)}: numbers untouched`, />2\.50</.test(d) && />3\.75</.test(d));
    check(`${path.basename(r.out)}: table kept`, (d.match(/<w:tc>/g) || []).length === 9);
    check(`${path.basename(r.out)}: one sectPr`, (d.match(/<w:sectPr/g) || []).length === 1);
    if (r.to === 'ar') check(`${path.basename(r.out)}: RTL paragraphs`, /<w:bidi\/>/.test(d) && /<w:rtl\/>/.test(d) && /w:bidi="ar-/.test(d));
    else if (r.mode === 'replace') check(`${path.basename(r.out)}: language set`, /w:val="es-ES"/.test(z.texts['word/styles.xml']));
    const txt = execFileSync('textutil', ['-convert', 'txt', '-stdout', r.out], { encoding: 'utf8' });
    check(`${path.basename(r.out)}: textutil opens it`, txt.length > 100 && (r.to === 'ar' ? /مرحبا/.test(txt) : /«THIS REPORT/.test(txt)), txt.slice(0, 80).replace(/\n/g, ' | '));
  }
  if (r.file === 'sales.xlsx') {
    const sheet = z.texts['xl/worksheets/sheet1.xml'];
    const osheet = orig.texts['xl/worksheets/sheet1.xml'];
    const vals = x => JSON.stringify([...x.matchAll(/<(f|v)>([^<]*)<\/\1>|<v\/>|<v \/>/g)].map(m => m[2] || ''));
    check(`${path.basename(r.out)}: formulas and numbers untouched`, vals(sheet) === vals(osheet) && vals(sheet).includes('B2*C2'), vals(sheet).slice(0, 60));
    check(`${path.basename(r.out)}: dates/IDs not translated`, />2024-05-01</.test(sheet) && />ID-4471</.test(sheet));
  }
  if (r.file === 'slides.pptx') {
    const s = z.texts['ppt/slides/slide1.xml'];
    check(`${path.basename(r.out)}: picture kept`, /r:embed="rId2"/.test(s) && z.names.includes('ppt/media/image1.png'));
    check(`${path.basename(r.out)}: bold run kept`, /b="1"/.test(s));
    if (r.to === 'ar') check(`${path.basename(r.out)}: rtl paragraphs`, /rtl="1"/.test(s));
  }
  if (r.file === 'book.epub') {
    check(`${path.basename(r.out)}: mimetype first and stored`, z.first === 'mimetype' && z.firstStored);
    const ch = z.texts['OEBPS/ch1.xhtml'];
    check(`${path.basename(r.out)}: code untouched, inline tags kept`, /print\("do not translate"\)/.test(ch) && /<em>/.test(ch) && /<strong>/.test(ch) && /href="#n1"/.test(ch));
  }
  if (r.file === 'letter.odt') {
    const c = z.texts['content.xml'];
    check(`${path.basename(r.out)}: times untouched, bold spans kept`, />10:00</.test(c) && /text:span/.test(c));
  }
}

for (const r of results.filter(r => r.ok && /\.(md|srt|vtt|csv|txt|html)$/.test(r.file))) {
  const t = fs.readFileSync(r.out, 'utf8');
  const name = path.basename(r.out);
  if (r.file === 'readme.md') check(`${name}: code, URLs and front matter kept`, /const message = "do not translate this";/.test(t) && /\(https:\/\/example\.com\/tips\)/.test(t) && /`npm install`/.test(t) && /^---\ntitle: Garden guide\n---/.test(t) && /\*\*«?EVERY|\*\*.*\*\*/.test(t) && /\|-------\|-------\|/.test(t));
  if (r.file === 'movie.srt') check(`${name}: timings kept`, (t.match(/-->/g) || []).length === 3 && /00:00:01,000 --> 00:00:03,500/.test(t) && /<i>.*<\/i>/.test(t) && /^- /m.test(t));
  if (r.file === 'talk.vtt') check(`${name}: header, note, settings kept`, /^WEBVTT/.test(t) && /NOTE This note stays as it is\./.test(t) && /align:center/.test(t) && /<v Anna>/.test(t));
  if (r.file === 'prices.csv') check(`${name}: numbers/links kept, quoting valid`, /,2\.50,/.test(t) && /https:\/\/example\.com\/a/.test(t) && py('import csv,sys,json;print(json.dumps([len(r) for r in csv.reader(open(sys.argv[1]))]))', r.out).trim() === '[4, 4, 4]');
  if (r.file === 'page.html') check(`${name}: script untouched, lang set`, /var x = "do not translate";/.test(t) && /href="\/map"/.test(t) && (r.mode === 'bilingual' || /<html lang="es"/.test(t)));
  if (r.file === 'notes.txt') check(`${name}: list lines kept separate`, /^- «BUY MORE FLOWER POTS»$/m.test(t));
}

// PDFs: render pages with pdf.js to PNG, and read the text layer back
for (const r of results.filter(r => r.ok && r.file.endsWith('.pdf'))) {
  const b64 = fs.readFileSync(r.out).toString('base64');
  const info = await page.evaluate(async b64 => {
    const pdfjs = await import('/vendor/pdfjs/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.mjs';
    const data = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const pdf = await pdfjs.getDocument({ data }).promise;
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i);
      const v = p.getViewport({ scale: 1.2 });
      const c = document.createElement('canvas');
      c.width = v.width; c.height = v.height;
      await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise;
      const text = (await p.getTextContent()).items.map(t => t.str).join(' ');
      pages.push({ png: c.toDataURL('image/png').split(',')[1], text, w: v.width / 1.2, h: v.height / 1.2 });
    }
    return pages;
  }, b64);
  info.forEach((p, i) => fs.writeFileSync(r.out.replace(/\.pdf$/, `.p${i + 1}.png`), Buffer.from(p.png, 'base64')));
  const text = info.map(p => p.text).join(' ');
  check(`${path.basename(r.out)}: ${info.length} pages, searchable translation`, info.length === 2 && (r.to === 'ar' ? /مرحبا/.test(text) : /«THE RIVERSIDE GARDEN SHOP»/.test(text.replace(/\s+/g, ' ')) || /«OUR SHOP SELLS/.test(text)), text.slice(0, 100));
  if (r.mode === 'bilingual') check(`${path.basename(r.out)}: side by side`, Math.abs(info[0].w - 2 * 595.3) < 3, `${info[0].w}×${info[0].h}`);
}

// Quick Look thumbnails of the Office outputs (to look at)
for (const r of results.filter(r => r.ok && /\.(docx|pptx|xlsx|odt)$/.test(r.file))) {
  try { execFileSync('qlmanage', ['-t', '-s', '900', '-o', out, r.out], { stdio: 'ignore', timeout: 30000 }); } catch { /* optional */ }
}

fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify({ results: results.map(({ out: o, ...r }) => ({ ...r, out: o && path.relative(root, o) })), checks }, null, 2));
const failed = checks.filter(c => !c.pass);
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed. Outputs in ${path.relative(process.cwd(), out)}`);
await browser.close();
server.close();
process.exit(failed.length ? 1 : 0);
