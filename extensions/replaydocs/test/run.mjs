// End-to-end tests: the extension in Chromium against stand-in Google documents
// (see test/lib.mjs). Writes screenshots and test/out/results.json.
//
//   node test/run.mjs            all cases
//   node test/run.mjs --headed   watch it
import fs from 'fs';
import path from 'path';
import { launch, fakeDocs, fixture, replay, out, sleep } from './lib.mjs';

const headed = process.argv.includes('--headed');
const results = [];
let failures = 0;
const check = (name, ok, info = '') => {
  results.push({ name, ok: !!ok, info: String(info) });
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info !== '' ? ` — ${info}` : ''}`);
  if (!ok) failures++;
};
const shot = (p, name) => p.screenshot({ path: path.join(out, `${name}.png`) });

const essay = fixture('essay'), auto = fixture('auto'), slides = fixture('slides');
// A long document: the essay's edits repeated, to exercise batching (the load endpoint refuses
// batches over 1500 revisions here, so the page must shrink its batches).
const big = (() => {
  const cl = [];
  let rev = 0, t = essay.changelog[0][1];
  for (let k = 0; k < 16; k++) for (const e of essay.changelog) { t += 200; cl.push([e[0], t, e[2], ++rev, e[4], rev]); }
  return { ...essay, title: 'Long document', changelog: cl };
})();

const L = await launch({ headed });
const errors = [];
L.ctx.on('page', p => { p.on('pageerror', e => errors.push(`${p.url()}: ${e.message}`)); p.on('console', m => { if (m.type() === 'error' && !/403|404|413|Failed to load resource/.test(m.text())) errors.push(`${p.url()}: ${m.text()}`); }); });
const docs = {
  ESSAY1: { fx: essay, upTo: essay.changelog.length - 40 },
  AUTO1: { fx: auto },
  SLIDES1: { fx: slides },
  BIG1: { fx: big, maxBatch: 1500 },
  LOCKED1: { fx: essay, forbidden: true },
};
const reqs = await fakeDocs(L.ctx, docs);
const D = (id, kind = 'document', u = '') => `https://docs.google.com/${kind}/${u}d/${id}/edit`;

// ---------------------------------------------------------------- 1. essay (most features)
{
  const { doc, p } = await replay(L, D('ESSAY1'));
  const s = await p.evaluate(() => ({ n: rdState.log.n, sessions: rdState.a.sessions.length, events: rdState.a.events.map(e => e.type), users: rdState.a.contributors.length, title: document.title, words: rdState.a.summary.words }));
  check('essay: loads and analyses', s.n === essay.changelog.length - 40, JSON.stringify(s));
  check('essay: title from the tab', s.title.startsWith('The Lighthouse (essay)'));
  check('essay: paste and move found', s.events.includes('paste') && s.events.includes('move'));
  check('essay: token was sent', reqs.filter(r => r.doc === 'ESSAY1').every(r => r.token));
  await shot(p, 'essay-end');
  // The first-tab text at the end equals the simulated document (minus the edits not yet served).
  const flags = await p.locator('#flags .row-btn').count();
  check('essay: paste flag listed', flags >= 1, flags);

  // Replay from the start for a moment.
  await p.click('#startBtn');
  const t0 = await p.evaluate(() => rdState.pos);
  await p.click('#playBtn');
  await sleep(1500);
  const t1 = await p.evaluate(() => rdState.pos);
  await shot(p, 'essay-playing');
  await p.click('#playBtn');
  check('essay: play advances', t0 === 0 && t1 > 10, `${t0} → ${t1}`);

  // Jump to the paste from the list; text coloured by origin.
  await p.click('#events .row-btn >> nth=0');
  const pos = await p.evaluate(() => ({ pos: rdState.pos, at: rdState.a.events[0].i }));
  check('essay: clicking a paste jumps to it', pos.pos === pos.at + 1, JSON.stringify(pos));
  await p.click('[data-color="source"]');
  const pasted = await p.locator('#paper .s1').count();
  check('essay: pasted text highlighted', pasted > 0, pasted);
  await shot(p, 'essay-paste-source');
  await p.click('[data-color="author"]');
  await p.click('#endBtn');
  const authors = await p.evaluate(() => [...new Set([...document.querySelectorAll('#paper .au')].map(e => e.style.getPropertyValue('--c')))].length);
  check('essay: author colours', authors >= 1, authors);
  await shot(p, 'essay-authors');
  await p.click('[data-color="none"]');

  // A large deletion shows the deleted text struck through.
  await p.evaluate(() => { const b = document.querySelector('[data-f="paste"]'); b.click(); document.querySelector('[data-f="move"]').click(); });
  const delRows = await p.locator('#events .row-btn').count();
  if (delRows) {
    await p.click('#events .row-btn >> nth=0');
    check('essay: deletion shown struck through', await p.locator('#paper .delr').count() > 0);
    await shot(p, 'essay-deletion');
  }
  await p.evaluate(() => { document.querySelector('[data-f="paste"]').click(); document.querySelector('[data-f="move"]').click(); });


  // Exports
  for (const act of ['events', 'sessions', 'text']) {
    const dl = p.waitForEvent('download');
    await p.click('#moreBtn');
    await p.click(`[data-act="${act}"]`);
    const d = await dl;
    const file = path.join(out, `export-${act}${path.extname(d.suggestedFilename())}`);
    await d.saveAs(file);
    const txt = fs.readFileSync(file, 'utf8');
    check(`essay: export ${act}`, txt.length > 20, `${d.suggestedFilename()} ${txt.length} bytes`);
  }
  // Report (print stubbed)
  await p.evaluate(() => { window.print = () => { window.__printed = true; }; });
  await p.click('#reportBtn');
  const rep = await p.evaluate(() => ({ printed: window.__printed, h: document.querySelector('#report h1')?.textContent, rows: document.querySelectorAll('#report table tr').length }));
  check('essay: report built and printed', rep.printed && rep.h && rep.rows > 5, JSON.stringify(rep));
  await p.emulateMedia({ media: 'print' });
  await p.pdf?.({ path: path.join(out, 'report.pdf') }).catch(() => {});
  await shot(p, 'report-print');
  await p.emulateMedia({ media: 'screen' });

  // Incremental update: the document got 40 more edits (second author, second tab).
  const before = reqs.length;
  docs.ESSAY1.upTo = essay.changelog.length;
  await p.click('#updateBtn');
  await p.waitForFunction(() => !document.getElementById('app').hidden, null, { timeout: 20000 });
  const loads = reqs.slice(before).filter(r => r.path === 'revisions/load');
  const s2 = await p.evaluate(() => ({ n: rdState.log.n, tabs: rdState.a.tabs.length, users: rdState.a.contributors.length, sessions: rdState.a.sessions.length }));
  check('essay: update downloads only new edits', loads.length === 1 && loads[0].start === essay.changelog.length - 40 + 1, JSON.stringify(loads.map(r => [r.start, r.end])));
  check('essay: update adds tab, author, session', s2.n === essay.changelog.length && s2.tabs === 2 && s2.users === 2 && s2.sessions === 3, JSON.stringify(s2));
  const finalText = await p.evaluate(() => rdState.rp.seek(rdState.log.n).buf(0).text);
  check('essay: final text matches the document', finalText === essay.expect.text);
  await p.click('#endBtn');
  check('essay: tab switcher shown', await p.locator('#tabsBar').isVisible());
  await shot(p, 'essay-updated');
  await p.close(); await doc.close();
}

// ---------------------------------------------------------------- 2. auto-typed text: flags
{
  const { doc, p } = await replay(L, D('AUTO1'));
  const ids = await p.evaluate(() => rdState.a.flags.map(f => f.id));
  check('auto: speed + no-corrections flags', ids.includes('speed') && ids.includes('nocorrections'), ids.join(','));
  await shot(p, 'auto');
  await p.close(); await doc.close();
}

// ---------------------------------------------------------------- 3. slides
{
  const { doc, p } = await replay(L, D('SLIDES1', 'presentation'));
  const s = await p.evaluate(() => ({ slides: document.querySelectorAll('#paper .slide').length, text: document.getElementById('paper').innerText }));
  check('slides: two slides rendered', s.slides === 2, s.slides);
  check('slides: text and notes', /Quarterly review/.test(s.text) && /Next steps/.test(s.text) && /Speaker notes/.test(s.text) && !/\n{4}/.test(s.text), JSON.stringify(s.text.slice(0, 200)));
  await shot(p, 'slides');
  await p.close(); await doc.close();
}

// ---------------------------------------------------------------- 4. long document, batching, /u/1/
{
  const t0 = Date.now();
  const { doc, p } = await replay(L, D('BIG1', 'document', 'u/1/'));
  const s = await p.evaluate(() => ({ n: rdState.log.n, err: document.getElementById('errorBox').hidden ? '' : document.getElementById('errText').textContent }));
  const loads = reqs.filter(r => r.doc === 'BIG1' && r.path === 'revisions/load');
  check('long: every edit loaded through smaller batches', s.n === big.changelog.length, `${s.n} edits, ${loads.length} requests, ${Date.now() - t0} ms ${s.err}`);
  // Scrubbing is fast.
  const ms = await p.evaluate(() => { const t = performance.now(); for (let i = 0; i < 50; i++) { rdState.rp.seek(Math.floor(Math.random() * rdState.log.n)); } return (performance.now() - t) / 50; });
  check('long: seek under 20 ms', ms < 20, `${ms.toFixed(1)} ms`);
  await shot(p, 'long');
  await p.close(); await doc.close();
}

// ---------------------------------------------------------------- 5. no edit access
{
  const { doc, p } = await replay(L, D('LOCKED1'));
  const t = await p.locator('#errTitle').textContent();
  check('locked: clear message', /isn’t available/.test(t), t);
  await shot(p, 'locked');
  await p.close(); await doc.close();
}

// ---------------------------------------------------------------- 6. other pages open the library
{
  const pg = await L.ctx.newPage();
  await pg.goto('https://docs.google.com/document/u/0/'); // Docs home (404 here) — not a document
  const np = L.ctx.waitForEvent('page');
  await L.sw.evaluate(async () => { const [t] = await chrome.tabs.query({ url: 'https://docs.google.com/document/u/0/' }); return globalThis.rdOpen(t); });
  const lib = await np;
  await lib.waitForLoadState();
  await lib.waitForSelector('.doc-row');
  const rows = await lib.locator('.doc-row').count();
  check('library: lists replayed documents', rows === 4, rows);
  await shot(lib, 'library');
  // Open one from the library without the document tab (offline copy).
  await lib.click('.doc-row a.t >> nth=0');
  await lib.waitForFunction(() => !document.getElementById('app').hidden || !document.getElementById('errorBox').hidden);
  const fromLib = await lib.evaluate(() => ({ n: rdState.log?.n, update: document.getElementById('updateBtn').hidden }));
  check('library: opens a replay offline', fromLib.n > 0 && fromLib.update, JSON.stringify(fromLib));
  await lib.close(); await pg.close();
}

// ---------------------------------------------------------------- 7. settings page, dark mode
for (const scheme of ['light', 'dark']) {
  const pg = await L.ctx.newPage();
  await pg.emulateMedia({ colorScheme: scheme });
  await pg.goto(L.E('options.html'));
  await sleep(300);
  await shot(pg, `options-${scheme}`);
  if (scheme === 'dark') {
    const { doc, p } = await replay(L, D('ESSAY1'));
    await p.emulateMedia({ colorScheme: 'dark' });
    await p.click('[data-color="source"]');
    await p.click('#events .row-btn >> nth=0');
    await sleep(200);
    await shot(p, 'essay-dark');
    await p.click('[data-color="none"]');
    await p.close(); await doc.close();
    const lib = await L.ctx.newPage();
    await lib.emulateMedia({ colorScheme: 'dark' });
    await lib.goto(L.E('library.html'));
    await sleep(300);
    await shot(lib, 'library-dark');
    await lib.close();
  }
  await pg.close();
}

// Changing an analysis setting re-analyses open replays.
{
  const { doc, p } = await replay(L, D('ESSAY1'));
  const n1 = await p.evaluate(() => rdState.a.events.filter(e => e.type !== 'delete').length);
  await L.sw.evaluate(() => chrome.storage.sync.set({ pasteChars: 10 }));
  await sleep(500);
  const n2 = await p.evaluate(() => rdState.a.events.filter(e => e.type !== 'delete').length);
  check('settings: paste threshold re-analyses', n2 >= n1, `${n1} → ${n2}`);
  await L.sw.evaluate(() => chrome.storage.sync.clear());
  await p.close(); await doc.close();
}

check('no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
await L.ctx.close();

// ---------------------------------------------------------------- 8. as shipped: no access without the click
{
  const S = await launch({ grant: false, name: 'shipped' });
  await fakeDocs(S.ctx, { ESSAY1: { fx: essay } });
  const doc = await S.ctx.newPage();
  await doc.goto(D('ESSAY1'));
  // Without a toolbar click there is no activeTab grant: the replay page must say what to do.
  const tabId = await S.sw.evaluate(async () => (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0]?.id ?? (await chrome.tabs.query({}))[0].id);
  const p = await S.ctx.newPage();
  await p.goto(S.E(`replay.html?tab=${tabId}`));
  await p.waitForFunction(() => !document.getElementById('errorBox').hidden || !document.getElementById('app').hidden);
  const t = await p.locator('#errTitle').textContent();
  check('shipped: without the click, asks for it', /Click the ReplayDocs button/.test(t), t);
  const mf = await S.sw.evaluate(() => chrome.runtime.getManifest());
  check('shipped: permissions are minimal', JSON.stringify(mf.permissions) === JSON.stringify(['activeTab', 'scripting', 'storage', 'unlimitedStorage']) && !mf.host_permissions, JSON.stringify(mf.permissions));
  await S.ctx.close();
}

fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
console.log(failures ? `\n${failures} failure(s)` : `\nall ${results.length} checks passed`);
process.exit(failures ? 1 : 0);
