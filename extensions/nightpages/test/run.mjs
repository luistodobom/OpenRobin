// End-to-end tests: loads the extension exactly as shipped (its manifest already has host access
// and a document_start content script) into Playwright's Chromium, opens fixture pages and real
// websites, and measures what the reader would see:
//   • text contrast: every visible text node's colour against the background it sits on
//     (share of text at WCAG ≥ 4.5:1, and the worst ratios);
//   • surface separation: areas (cards, sidebars, stripes) whose background visibly differs from
//     the one behind them on the original page must still differ after recolouring;
//   • page darkness: mean luminance of a screenshot (works for the Filter engines too);
//   • the page state NightPages chose (transform / native / dark = left alone).
// Writes test/out/<case>.png and test/out/results.json.
//
//   node test/run.mjs                 # fixtures
//   node test/run.mjs --web           # also real websites (SPEC.md list)
//   node test/run.mjs --only=wiki     # filter by case name
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const ext = path.join(root, '..', 'extension');
const out = path.join(root, 'out');
const args = process.argv.slice(2);
const only = args.find(a => a.startsWith('--only='))?.slice(7);
const web = args.includes('--web');
const webOnly = args.includes('--web-only');
fs.mkdirSync(out, { recursive: true });

// Two fixture servers = two origins, so cross.css is a real cross-origin style sheet.
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.png': 'image/png' };
async function serve() {
  let other = '';
  const srv = http.createServer((req, res) => {
    const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
    if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    let body = fs.readFileSync(f, 'utf8');
    if (f.endsWith('.html')) body = body.replaceAll('CROSS', other);
    res.end(body);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}`, setOther: o => { other = o; } };
}
const A = await serve(), B = await serve();
A.setOther(B.base.replace('127.0.0.1', 'localhost'));

const FIX = [
  { name: 'light-dynamic', url: `${A.base}/light.html` },
  { name: 'greys', url: `${A.base}/greys.html`, minSurfaces: 100, bodyBg: 'rgb(24, 26, 27)' },
  { name: 'native-link', url: `${A.base}/native-link.html`, expectState: 'native', bodyBg: 'rgb(17, 34, 51)' },
  { name: 'light-filter', url: `${A.base}/light.html`, theme: { engine: 'filter' } },
  { name: 'light-filterplus', url: `${A.base}/light.html`, theme: { engine: 'filterPlus' } },
  { name: 'light-static', url: `${A.base}/light.html`, theme: { engine: 'static' } },
  { name: 'light-sepia', url: `${A.base}/light.html`, theme: { sepia: 40, brightness: 90 } },
  { name: 'dark-site', url: `${A.base}/dark.html`, expectState: 'dark' },
  { name: 'native-site', url: `${A.base}/native.html`, expectState: 'native' },
  { name: 'light-scheme-on-dark', url: `${A.base}/dark.html`, theme: { scheme: 'light' }, light: true },
];
const WEB = [
  { name: 'wiki', url: 'https://en.wikipedia.org/wiki/Moon' },
  { name: 'mdn', url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/color' },
  { name: 'pydocs', url: 'https://docs.python.org/3/tutorial/index.html' },
  { name: 'github', url: 'https://github.com/torvalds/linux' },
  { name: 'hn', url: 'https://news.ycombinator.com/' },
  { name: 'oldreddit', url: 'https://old.reddit.com/r/programming/' },
  { name: 'bbc', url: 'https://www.bbc.com/news' },
  { name: 'stackoverflow', url: 'https://stackoverflow.com/questions/tagged/css' },
  { name: 'craigslist', url: 'https://www.craigslist.org/about/sites' },
  { name: 'example', url: 'https://example.com/' },
  { name: 'gnu', url: 'https://www.gnu.org/philosophy/free-sw.html' },
  { name: 'npr', url: 'https://www.npr.org/sections/news/' },
  { name: 'python', url: 'https://www.python.org/' },
  { name: 'apple', url: 'https://www.apple.com/macbook-air/' },
];
let cases = webOnly ? WEB : web ? [...FIX, ...WEB] : FIX;
if (only) cases = cases.filter(c => c.name.includes(only));

// Fresh profile every run (Chrome caches service-worker code between runs).
const profile = path.join(root, '.profile');
fs.rmSync(profile, { recursive: true, force: true });
const ctx = await chromium.launchPersistentContext(profile, {
  channel: 'chromium', headless: !args.includes('--headed'), viewport: { width: 1280, height: 800 },
  colorScheme: 'light',
  userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const setSettings = p => sw.evaluate(p => chrome.storage.sync.set(p), p);
const DEF_THEME = await sw.evaluate(() => globalThis.NP.THEME_DEFAULTS);

// Runs in the page: contrast of every visible text node against its effective background.
function measure() {
  const parse = s => { const m = /rgba?\(([^)]+)\)/.exec(s); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const c = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const blend = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const canvas = /dark/.test(getComputedStyle(document.documentElement).colorScheme) ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  function bgOf(el) {
    const layers = [];
    while (el) {
      const cs = getComputedStyle(el);
      if (cs.backgroundImage !== 'none' && /url\(/.test(cs.backgroundImage)) return null; // over an image: can't judge
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
      el = el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
    }
    let bg = canvas;
    for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg);
    return bg;
  }
  const res = { texts: 0, ok: 0, worst: [] };
  const roots = [document];
  for (const el of document.querySelectorAll('*')) if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const r of roots) {
    const walk = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      if (!n.data.trim() || n.data.trim().length < 2) continue;
      const el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|TITLE|OPTION)$/.test(el.tagName)) continue;
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height || rect.bottom < 0 || rect.top > innerHeight * 3) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.opacity === '0' || cs.display === 'none') continue;
      if (parseFloat(cs.fontSize) < 6 || (cs.clip && cs.clip !== 'auto') || cs.clipPath !== 'none' && cs.clipPath) continue;
      const fg = parse(cs.color); const bg = bgOf(el);
      if (!fg || !bg || fg.a < 0.3) continue;
      const k = ratio(blend(fg, bg), bg);
      res.texts++;
      // Large text (≥ 24px, or ≥ 18.7px bold) needs 3:1.
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.6 && Number(cs.fontWeight) >= 700);
      if (k >= (large ? 3 : 4.5)) res.ok++;
      else res.worst.push({ k: Math.round(k * 100) / 100, text: n.data.trim().slice(0, 40), fg: cs.color, bg: `rgb(${Math.round(bg.r)}, ${Math.round(bg.g)}, ${Math.round(bg.b)})` });
    }
  }
  res.worst.sort((a, b) => a.k - b.k);
  res.worst = res.worst.slice(0, 6);
  res.state = document.documentElement.dataset.nightpagesState || null;
  res.engine = document.documentElement.dataset.nightpages || null;
  res.ourStyles = document.querySelectorAll('style.nightpages').length;
  return res;
}
// Runs in the page, first with NightPages on and then (same elements) with it off: how much each
// area's background differs from what is behind it.
function surfaces(first) {
  const parse = s => { const m = /rgba?\(([^)]+)\)/.exec(s); if (!m) return { r: 0, g: 0, b: 0, a: 0 }; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 }; };
  const lum = ({ r, g, b }) => { const c = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
  const blend = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
  const canvas = /dark/.test(getComputedStyle(document.documentElement).colorScheme) ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 };
  const eff = el => { const l = []; for (; el; el = el.parentElement) { const cs = getComputedStyle(el); if (cs.backgroundImage !== 'none') return null; const c = parse(cs.backgroundColor); if (c.a) l.push(c); if (c.a >= 0.99) break; } return l.reverse().reduce((b, t) => blend(t, b), canvas); };
  const ratio = el => { const a = eff(el), b = eff(el.parentElement); if (!a || !b) return null; const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  if (first) window.__npEls = [...document.body.querySelectorAll('*')].filter(el => { const r = el.getBoundingClientRect(); return r.width >= 40 && r.height >= 16 && r.top < innerHeight * 3 && getComputedStyle(el).visibility !== 'hidden'; });
  return window.__npEls.map(el => [el.isConnected ? ratio(el) : null, el.tagName.toLowerCase() + '.' + String(el.className?.baseVal ?? el.className).slice(0, 40)]);
}
// Mean luminance of a screenshot, decoded in a blank page.
const lumPage = await ctx.newPage();
async function shotLum(buf) {
  return lumPage.evaluate(async b64 => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = 320; c.height = 200;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 320, 200);
    const d = g.getImageData(0, 0, 320, 200).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
    return Math.round(s / (d.length / 4) * 1000) / 1000;
  }, buf.toString('base64'));
}

const results = {};
const page = await ctx.newPage();
for (const c of cases) {
  const t0 = Date.now();
  try {
    await setSettings({ enabled: true, theme: { ...DEF_THEME, ...(c.theme || {}) } });
    // Baseline without NightPages, for comparison.
    await setSettings({ enabled: false });
    await page.goto(c.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(c.url.startsWith('http://127') ? 600 : 3500);
    const before = await page.evaluate(measure);
    const beforeShot = await page.screenshot();
    const htmlOff = await page.evaluate(() => document.documentElement.outerHTML.length);
    await setSettings({ enabled: true });
    const tLoad = Date.now();
    await page.goto(c.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const dcl = Date.now() - tLoad;
    await page.waitForTimeout(c.url.startsWith('http://127') ? 1200 : 4000);
    const after = await page.evaluate(measure);
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const surfOn = await page.evaluate(surfaces, true);
    const shot = await page.screenshot({ path: path.join(out, `${c.name}.png`) });
    fs.writeFileSync(path.join(out, `${c.name}-off.png`), beforeShot);
    // Turning it off must put the page back.
    await setSettings({ enabled: false });
    await page.waitForTimeout(500);
    const surfOff = await page.evaluate(surfaces, false);
    const pairs = surfOff.map(([k, n], i) => ({ n, off: k, on: surfOn[i][0] })).filter(p => p.off >= 1.05 && p.on != null);
    const lost = pairs.filter(p => p.on < 1.05);
    const restored = await page.evaluate(() => ({ ours: document.querySelectorAll('.nightpages,[data-np-ic],[data-np-ibc]').length, attrs: document.documentElement.dataset.nightpages || null, npProps: [...document.querySelectorAll('[style]')].filter(e => /--np/.test(e.getAttribute('style'))).length }));
    const r = {
      url: c.url, ms: Date.now() - t0, dcl,
      lumOff: await shotLum(beforeShot), lumOn: await shotLum(shot),
      state: after.state, engine: after.engine,
      contrastOff: before.texts ? Math.round(before.ok / before.texts * 1000) / 10 : null,
      contrastOn: after.texts ? Math.round(after.ok / after.texts * 1000) / 10 : null,
      surfaces: pairs.length, surfacesKept: pairs.length ? Math.round((1 - lost.length / pairs.length) * 1000) / 10 : null,
      lost: lost.slice(0, 8), texts: after.texts, worst: after.worst, restored, htmlOff,
    };
    if (c.expectState && r.state !== c.expectState) r.fail = `expected state ${c.expectState}, got ${r.state}`;
    else if (!c.expectState && !r.state) r.fail = 'NightPages did not apply';
    else if (!c.expectState && !c.light && r.state === 'transform' && r.lumOn > 0.3 && r.lumOn > r.lumOff * 0.5) r.fail = `page still bright (${r.lumOn})`;
    else if (restored.ours || restored.attrs || restored.npProps) r.fail = 'not fully restored after turning off';
    else if (c.bodyBg && bodyBg !== c.bodyBg) r.fail = `page background is ${bodyBg}`;
    else if (c.minSurfaces && !(r.surfacesKept >= c.minSurfaces)) r.fail = `only ${r.surfacesKept}% of areas still distinct`;
    results[c.name] = r;
    console.log(`${r.fail ? '✗' : '✓'} ${c.name.padEnd(22)} state=${String(r.state).padEnd(9)} lum ${r.lumOff}→${r.lumOn}  contrast ${r.contrastOff}%→${r.contrastOn}% (${r.texts} texts)  areas kept ${r.surfacesKept ?? '–'}% of ${r.surfaces}  ${r.fail || ''}`);
    if (after.worst.length && r.contrastOn < 97) console.log('    worst:', JSON.stringify(after.worst.slice(0, 3)));
  } catch (e) {
    results[c.name] = { url: c.url, error: String(e.message || e).slice(0, 200) };
    console.log(`! ${c.name}: ${results[c.name].error}`);
  }
}
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
await ctx.close(); A.srv.close(); B.srv.close();
const failed = Object.values(results).filter(r => r.fail || r.error).length;
console.log(`${Object.keys(results).length - failed}/${Object.keys(results).length} passed`);
process.exit(failed ? 1 : 0);
