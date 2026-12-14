// Shared test helpers: the extension in Playwright's Chromium, and a stand-in for Google Docs.
//
// Google Docs content is private, so automated runs serve docs.google.com from fixtures in
// Google's own format (test/fixtures/make.mjs): a document page carrying the session token,
// …/revisions/tiles and …/revisions/load (which check that token). Real documents are tested by
// hand in a signed-in browser (see README → Testing).
import { chromium } from 'playwright';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';

export const root = path.dirname(fileURLToPath(import.meta.url));
export const out = path.join(root, 'out');
fs.mkdirSync(out, { recursive: true });
export const TOKEN = 'AC4w5VtestTOKEN0123456789';
export const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * grant = true adds host access to docs.google.com to a copy of the extension (a real user
 * gets the same from activeTab when they click the toolbar button, which headless can't do);
 * grant = false loads the extension exactly as shipped.
 */
export async function launch({ grant = true, name = 'run', headed = false, viewport = { width: 1400, height: 900 }, scale = 1, colorScheme = 'light' } = {}) {
  const src = path.join(root, '..', 'extension');
  let ext = src;
  if (grant) {
    ext = path.join(root, `.build-${name}`);
    fs.rmSync(ext, { recursive: true, force: true });
    fs.cpSync(src, ext, { recursive: true });
    const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
    mf.host_permissions = ['https://docs.google.com/*'];
    fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
  }
  const profile = path.join(root, `.profile-${name}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: !headed, viewport, deviceScaleFactor: scale, colorScheme,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const id = sw.url().split('/')[2];
  return { ctx, sw, id, E: p => `chrome-extension://${id}/pages/${p}` };
}

export function fixture(name) {
  return JSON.parse(fs.readFileSync(path.join(root, 'fixtures', `${name}.json`), 'utf8'));
}

/**
 * Answers one request for a fake Google document. docs: { [docId]: { fx, upTo?, forbidden?,
 * maxBatch?, tabs? } }. `requests` collects the revision requests made (for checking batching
 * and incremental updates). Used by Chromium (request routing) and Firefox (a local server).
 */
export function docResponse(docs, url, requests = []) {
  const u = new URL(url);
  const m = u.pathname.match(/^\/(document|presentation)(?:\/u\/(\d+))?\/d\/([\w-]+)\/(edit|revisions\/tiles|revisions\/load)$/);
  const doc = m && docs[m[3]];
  if (!doc) return { status: 404, body: 'Not found' };
  const kindName = m[1] === 'presentation' ? 'Slides' : 'Docs';
  if (m[4] === 'edit') {
    return { status: 200, contentType: 'text/html; charset=utf-8', body: `<!doctype html><html><head><title>${doc.fx.title} - Google ${kindName}</title>
      <script>var _docs_flag_initialData = {"docs-xyz":1,"info_params":{"token":"${TOKEN}"}};</script></head>
      <body style="font:16px Arial;margin:40px"><h1>${doc.fx.title}</h1><p>(test stand-in for the Google ${kindName} editor)</p>
      ${(doc.tabs || []).map(t => `<div data-tab-id="${t.id}" aria-label="${t.name}">${t.name}</div>`).join('')}</body></html>` };
  }
  requests.push({ doc: m[3], path: m[4], start: +u.searchParams.get('start'), end: +u.searchParams.get('end'), token: u.searchParams.get('token') });
  if (u.searchParams.get('token') !== TOKEN || doc.forbidden) return { status: 403, body: 'Forbidden' };
  const cl = doc.fx.changelog.slice(0, doc.upTo ?? doc.fx.changelog.length);
  if (m[4] === 'revisions/tiles') {
    const tiles = [];
    for (let i = 0; i < cl.length; i += 50) { const s = cl.slice(i, i + 50); tiles.push({ start: s[0][3], end: s.at(-1)[3], endMillis: s.at(-1)[1], users: [...new Set(s.map(e => e[2]))] }); }
    return { status: 200, contentType: 'application/json', body: `)]}'\n${JSON.stringify({ tileInfo: tiles, userMap: doc.fx.tiles.userMap, firstRev: 1 })}` };
  }
  const start = +u.searchParams.get('start'), end = +u.searchParams.get('end');
  if (doc.maxBatch && end - start + 1 > doc.maxBatch) return { status: 413, body: 'Too large' };
  const part = cl.filter(e => e[3] >= start && e[3] <= end);
  return { status: 200, contentType: 'application/json', body: `)]}'\n${JSON.stringify({ changelog: part, chunkedSnapshot: [] })}` };
}

/** Serves fake documents at https://docs.google.com in a Playwright context. */
export async function fakeDocs(ctx, docs) {
  const requests = [];
  await ctx.route('https://docs.google.com/**', route => route.fulfill(docResponse(docs, route.request().url(), requests)));
  return requests;
}

/** The same, on a local HTTP server (for Firefox). */
export async function fakeDocsServer(docs) {
  const requests = [];
  const server = http.createServer((req, res) => {
    const r = docResponse(docs, `http://x${req.url}`, requests);
    res.writeHead(r.status, { 'content-type': r.contentType || 'text/plain' });
    res.end(r.body);
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { server, base: `http://127.0.0.1:${server.address().port}`, requests };
}

/** Opens the document tab and "clicks" the toolbar button; returns the replay page once loaded. */
export async function replay(L, url, { wait = true } = {}) {
  const doc = await L.ctx.newPage();
  await doc.goto(url);
  const pagePromise = L.ctx.waitForEvent('page');
  await L.sw.evaluate(async u => { const [t] = await chrome.tabs.query({ url: u.split('#')[0] }); return globalThis.rdOpen(t); }, url);
  const p = await pagePromise;
  await p.waitForLoadState();
  if (wait) await p.waitForFunction(() => !document.getElementById('app').hidden || !document.getElementById('errorBox').hidden, null, { timeout: 30000 });
  return { doc, p };
}
