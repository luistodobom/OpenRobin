// Unit tests of the analysis engine on the simulated revision logs (test/fixtures/make.mjs).
//   node test/engine.mjs
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLog, appendChangelog, addUsers, packLog, unpackLog } from '../extension/lib/changelog.js';
import { analyze, Replayer, displayText } from '../extension/lib/engine.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
let failures = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? ` — ${info}` : ''}`); if (!ok) failures++; };

for (const name of ['essay', 'auto', 'slides']) {
  const fx = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));
  const log = createLog();
  addUsers(log, fx.tiles.userMap);
  // Feed it in two batches with an overlap, like the paged download.
  const half = Math.floor(fx.changelog.length / 2);
  appendChangelog(log, { changelog: fx.changelog.slice(0, half + 5) });
  appendChangelog(log, { changelog: fx.changelog.slice(half) });
  // Round-trip through the library format.
  const L = unpackLog(structuredClone(packLog(log)));
  const t0 = performance.now();
  const a = analyze(L);
  const ms = performance.now() - t0;
  const e = fx.expect;
  console.log(`\n# ${name}: ${L.n} ops, analysed in ${ms.toFixed(0)} ms`);
  const rp = new Replayer(L, a).seek(L.n);
  if (e.text != null) check(`${name}: final text`, rp.buf(0).text === e.text, JSON.stringify(displayText(rp.buf(0).text).slice(0, 60)));
  if (e.notes != null) {
    const ti = L.tabs.findIndex(t => t.id === 't.notes1');
    check(`${name}: second tab text`, ti > 0 && rp.buf(ti).text === e.notes);
  }
  if (e.sessions != null) check(`${name}: sessions`, a.sessions.length === e.sessions, `${a.sessions.length}`);
  if (e.pastes != null) check(`${name}: pastes`, a.events.filter(x => x.type === 'paste').length === e.pastes, JSON.stringify(a.events.map(x => [x.type, x.len])));
  if (e.moves != null) check(`${name}: moves`, a.events.filter(x => x.type === 'move').length === e.moves);
  if (e.bigDeletes != null) check(`${name}: large deletions`, a.events.filter(x => x.type === 'delete').length === e.bigDeletes);
  if (e.users != null) check(`${name}: contributors`, a.contributors.length === e.users, a.contributors.map(c => `${c.name} ${Math.round(c.share * 100)}%`).join(', '));
  if (e.tabs != null) check(`${name}: tabs`, a.tabs.length === e.tabs);
  for (const [shape, want] of Object.entries(e.shapes || {})) {
    const ti = L.tabs.findIndex(t => t.shape === shape);
    check(`${name}: shape ${shape} text`, ti >= 0 && rp.buf(ti).text === want, ti >= 0 ? JSON.stringify(rp.buf(ti).text) : 'missing');
  }
  if (e.shapes) check(`${name}: slides found`, (L.pages || []).filter(p => p.type === 0).length === 2 && L.kind === 'presentation');
  if (e.edits != null) check(`${name}: edits`, a.summary.edits === e.edits);
  for (const f of e.flags || []) check(`${name}: flag ${f}`, a.flags.some(x => x.id === f));
  for (const f of e.noFlags || []) check(`${name}: no flag ${f}`, !a.flags.some(x => x.id === f), a.flags.map(x => x.title).join(' | '));
  // Seeking backwards and forwards gives the same text as a straight replay.
  const straight = new Replayer(L, a);
  let same = true;
  for (const p of [0, 1, Math.floor(L.n / 3), L.n - 1, Math.floor(L.n / 2), 5, L.n]) {
    const want = new Replayer(L, a).seek(p).buf(0).text;
    if (straight.seek(p).buf(0).text !== want) same = false;
  }
  check(`${name}: seeking is consistent`, same);
  console.log(`  summary: ${JSON.stringify({ ...a.summary, finalBySrc: a.summary.finalBySrc })}`);
  console.log(`  flags: ${a.flags.map(f => f.title).join(' | ') || 'none'}`);
}

// Performance: a long document (≈60k edits).
{
  const log = createLog();
  const cl = [];
  let t = Date.UTC(2026, 0, 1), rev = 0, len = 1;
  cl.push([{ ty: 'is', ibi: 1, s: '\n' }, t, 'u', ++rev]);
  const words = 'the quick brown fox jumps over a lazy dog and keeps running far away '.split('');
  for (let i = 0; i < 60000; i++) {
    t += 180;
    if (i % 37 === 36) { cl.push([{ ty: 'ds', si: len - 1, ei: len - 1 }, t, 'u', ++rev]); len--; continue; }
    cl.push([{ ty: 'is', ibi: len, s: words[i % words.length] }, t, 'u', ++rev]); len++;
  }
  appendChangelog(log, { changelog: cl });
  const t0 = performance.now();
  const a = analyze(log);
  const ms = performance.now() - t0;
  const rp = new Replayer(log, a);
  const t1 = performance.now();
  for (let k = 0; k < 200; k++) rp.seek(Math.floor(Math.random() * log.n));
  const seekMs = (performance.now() - t1) / 200;
  check('perf: 60k edits analysed under 3 s', ms < 3000, `${ms.toFixed(0)} ms`);
  check('perf: random seek under 15 ms', seekMs < 15, `${seekMs.toFixed(2)} ms`);
}

console.log(failures ? `\n${failures} failure(s)` : '\nall engine checks passed');
process.exit(failures ? 1 : 0);
