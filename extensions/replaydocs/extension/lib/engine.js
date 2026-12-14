// Rebuilds a document edit by edit and analyses how it was written.
//
// Input: a log from changelog.js. Output (`analyze`):
//   • per-op source of inserted text (typed / pasted from outside / moved within the document),
//   • keyframes so the replay can jump to any edit quickly,
//   • sessions, editing time, contributors, tabs, pastes and large deletions, writing flags.
// Everything is computed locally from the log; nothing here touches the network or the DOM.
import { K_INSERT, K_DELETE } from './changelog.js';

export const SRC_TYPED = 0, SRC_PASTE = 1, SRC_MOVED = 2;

export const DEFAULT_OPTIONS = {
  pasteChars: 20,          // an insertion of this many characters in one edit counts as a paste
  sessionGapMin: 20,       // a new session starts after this many idle minutes
  activeGapMin: 3,         // gaps up to this long count as editing time
  bigDeleteChars: 100,     // deletions this large are marked on the timeline
};

// ---------------------------------------------------------------- text buffer with attribution
// text: the characters; author / src: one byte per character (who wrote it, how it got there).
export class Buffer {
  constructor(text = '', author, src) {
    this.text = text;
    this.cap = Math.max(64, text.length * 2);
    this.author = new Uint8Array(this.cap);
    this.src = new Uint8Array(this.cap);
    if (author) this.author.set(author.subarray(0, text.length));
    if (src) this.src.set(src.subarray(0, text.length));
  }
  get length() { return this.text.length; }
  clone() { return new Buffer(this.text, this.author, this.src); }
  insert(at, s, author, src) {
    const n = this.text.length;
    if (at > n) at = n;
    const L = s.length;
    if (n + L > this.cap) {
      const cap = Math.max(this.cap * 2, n + L + 64);
      const a = new Uint8Array(cap); a.set(this.author.subarray(0, n)); this.author = a;
      const b = new Uint8Array(cap); b.set(this.src.subarray(0, n)); this.src = b;
      this.cap = cap;
    }
    this.author.copyWithin(at + L, at, n);
    this.src.copyWithin(at + L, at, n);
    this.author.fill(author, at, at + L);
    this.src.fill(src, at, at + L);
    this.text = this.text.slice(0, at) + s + this.text.slice(at);
  }
  delete(at, len) {
    const n = this.text.length;
    if (at >= n) return '';
    const end = Math.min(n, at + len);
    const removed = this.text.slice(at, end);
    this.author.copyWithin(at, end, n);
    this.src.copyWithin(at, end, n);
    this.text = this.text.slice(0, at) + this.text.slice(end);
    return removed;
  }
  snapshot() {
    const n = this.text.length;
    return { text: this.text, author: this.author.slice(0, n), src: this.src.slice(0, n) };
  }
  static from(snap) { return new Buffer(snap.text, snap.author, snap.src); }
}

// ---------------------------------------------------------------- display helpers
// Google Docs stores structure as control characters inside the text.
const CTRL = { '\u000b': '\n', '\u0010': '\n', '\u0011': '\n', '\u0012': '\n', '\u001c': '\t', '\u0003': '', '\u0004': '', '\u0005': '', '\u0008': '', '\u001d': '', '\u001e': '', '\u001f': '' };
export function displayText(s) {
  return s.replace(/[\u0000-\u0008\u000b\u000e-\u001f]/g, c => CTRL[c] ?? '');
}
export function countWords(s) {
  const m = displayText(s).match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
  return m ? m.length : 0;
}
export function countChars(s) {
  return displayText(s).replace(/\s/g, '').length;
}

// ---------------------------------------------------------------- replay state
// A replay state is one Buffer per tab, after applying ops [0, pos).
export function applyOp(log, bufs, i, srcOf, deleted) {
  const k = log.k[i];
  const tb = log.tab[i];
  let b = bufs[tb];
  if (!b) b = bufs[tb] = new Buffer();
  if (k === K_INSERT) b.insert(log.at[i], log.s[i], Math.min(255, log.u[i]), srcOf ? srcOf[i] : 0);
  else if (k === K_DELETE) {
    const r = b.delete(log.at[i], log.len[i]);
    if (deleted) deleted[i] = r;
  }
}

export class Replayer {
  constructor(log, analysis) {
    this.log = log;
    this.a = analysis;
    this.pos = 0;
    this.bufs = [];
  }
  // Moves to the state after `pos` ops (0 = empty document).
  seek(pos) {
    pos = Math.max(0, Math.min(this.log.n, pos));
    if (pos < this.pos || pos - this.pos > this.a.keyEvery) {
      const kf = this.a.keyframes[Math.floor(pos / this.a.keyEvery)];
      this.bufs = kf.bufs.map(s => s && Buffer.from(s));
      this.pos = kf.pos;
    }
    while (this.pos < pos) applyOp(this.log, this.bufs, this.pos++, this.a.src);
    return this;
  }
  buf(tab) { return this.bufs[tab] || new Buffer(); }
}

// ---------------------------------------------------------------- analysis
export function analyze(log, opts = {}) {
  const o = { ...DEFAULT_OPTIONS, ...opts };
  const n = log.n;
  const src = new Uint8Array(n);
  const deleted = new Array(n);
  const bufs = [];
  // Keep about 120 MB of keyframes at most, and at least every 2000 ops.
  let totalChars = 0;
  for (let i = 0; i < n; i++) if (log.k[i] === K_INSERT) totalChars += log.len[i];
  const keyEvery = Math.max(250, Math.min(2000, Math.ceil(n / Math.max(1, 40e6 / Math.max(1, totalChars)))));
  const keyframes = [];

  // Recently deleted text (for cut → paste = a move inside the document).
  const recentDeletes = [];
  const events = []; // pastes and large deletions
  const perUser = log.users.map(() => ({ typed: 0, pasted: 0, moved: 0, deleted: 0, edits: 0, ops: [] }));

  for (let i = 0; i < n; i++) {
    if (i % keyEvery === 0) keyframes.push({ pos: i, bufs: bufs.map(b => b && b.snapshot()) });
    const k = log.k[i], u = log.u[i], tb = log.tab[i];
    const pu = perUser[u] || (perUser[u] = { typed: 0, pasted: 0, moved: 0, deleted: 0, edits: 0, ops: [] });
    pu.edits++;
    if (k === K_INSERT) {
      const s = log.s[i];
      if (s.length >= o.pasteChars && /\S/.test(s)) {
        const b = bufs[tb];
        const probe = s.length > 400 ? s.slice(0, 400) : s;
        const pt = probe.trim();
        const inside = (b && b.text.includes(pt)) || bufs.some(x => x && x !== b && x.text.includes(pt))
          || recentDeletes.some(d => { const dt = d.trim(); return dt.length >= o.pasteChars && (dt.includes(pt) || pt.includes(dt.slice(0, 200))); });
        src[i] = inside ? SRC_MOVED : SRC_PASTE;
        events.push({ type: inside ? 'move' : 'paste', i, t: log.t[i], u, tab: tb, at: log.at[i], len: s.length, text: s });
      }
      if (src[i] === SRC_PASTE) pu.pasted += s.length; else if (src[i] === SRC_MOVED) pu.moved += s.length; else pu.typed += s.length;
    }
    applyOp(log, bufs, i, src, deleted);
    if (k === K_DELETE) {
      const r = deleted[i] || '';
      pu.deleted += r.length;
      if (r.length >= o.pasteChars) { recentDeletes.push(r); if (recentDeletes.length > 30) recentDeletes.shift(); }
      if (r.length >= o.bigDeleteChars) events.push({ type: 'delete', i, t: log.t[i], u, tab: tb, at: log.at[i], len: r.length, text: r });
    }
  }
  keyframes.push({ pos: n, bufs: bufs.map(b => b && b.snapshot()) });

  // ---- sessions and editing time
  const sessions = [];
  const gapS = o.sessionGapMin * 60e3, gapA = o.activeGapMin * 60e3;
  let cur = null, active = 0;
  for (let i = 0; i < n; i++) {
    const t = log.t[i];
    if (!cur || t - cur.end > gapS) {
      cur = { start: t, end: t, from: i, to: i + 1, active: 0, typed: 0, pasted: 0, deleted: 0, users: new Set() };
      sessions.push(cur);
    } else {
      const g = t - cur.end;
      if (g <= gapA) { cur.active += g; active += g; }
      cur.end = t;
      cur.to = i + 1;
    }
    cur.users.add(log.u[i]);
    if (log.k[i] === K_INSERT) { if (src[i] === SRC_TYPED) cur.typed += log.len[i]; else cur.pasted += log.len[i]; }
    else if (log.k[i] === K_DELETE) cur.deleted += (deleted[i] || '').length;
  }
  for (const s of sessions) {
    // A session of a few seconds still took some time; count at least 10 seconds per session.
    if (s.active < 10e3) { active += 10e3 - s.active; s.active = 10e3; }
    s.users = [...s.users];
  }
  const days = new Set(sessions.flatMap(s => [dayKey(s.start), dayKey(s.end)])).size;

  // Per-user editing time.
  const lastT = new Float64Array(log.users.length).fill(-Infinity);
  const userActive = new Float64Array(log.users.length);
  for (let i = 0; i < n; i++) {
    const u = log.u[i], g = log.t[i] - lastT[u];
    if (g <= gapA) userActive[u] += g;
    lastT[u] = log.t[i];
  }

  // ---- final document, per tab (Slides: per text box on a slide or its speaker notes)
  const slideIds = new Set((log.pages || []).filter(p => p.type === 0).map(p => p.id));
  const visible = ti => !log.tabs[ti].shape || slideIds.has(log.tabs[ti].page) || slideIds.has((log.tabs[ti].page || '').replace(/:notes$/, ''));
  const tabs = log.tabs.map((tab, ti) => {
    const b = bufs[ti] || new Buffer();
    const text = b.text;
    const byAuthor = {}, bySrc = [0, 0, 0];
    for (let c = 0; c < text.length; c++) {
      if (/\s/.test(text[c]) || text.charCodeAt(c) < 32) continue;
      byAuthor[b.author[c]] = (byAuthor[b.author[c]] || 0) + 1;
      bySrc[b.src[c]]++;
    }
    let ops = 0, typed = 0, pasted = 0;
    for (let i = 0; i < n; i++) if (log.tab[i] === ti) { ops++; if (log.k[i] === K_INSERT) { if (src[i] === SRC_TYPED) typed += log.len[i]; else pasted += log.len[i]; } }
    return { id: tab.id, name: tab.name, words: countWords(text), chars: countChars(text), byAuthor, bySrc, ops, typed, pasted };
  }).filter((t, i) => visible(i) && (log.kind === 'presentation' ? t.ops > 0 && i > 0 : i === 0 || t.ops > 0));

  const finalChars = tabs.reduce((a, t) => a + t.chars, 0);
  const finalWords = tabs.reduce((a, t) => a + t.words, 0);
  const bySrc = [0, 0, 0];
  const byAuthor = {};
  for (const t of tabs) {
    for (let j = 0; j < 3; j++) bySrc[j] += t.bySrc[j];
    for (const [a, c] of Object.entries(t.byAuthor)) byAuthor[a] = (byAuthor[a] || 0) + c;
  }

  let typed = 0, pasted = 0, moved = 0, deletedChars = 0, inserts = 0, deletes = 0, formats = 0;
  for (let i = 0; i < n; i++) {
    const k = log.k[i];
    if (k === K_INSERT) { inserts++; if (src[i] === SRC_PASTE) pasted += log.len[i]; else if (src[i] === SRC_MOVED) moved += log.len[i]; else typed += log.len[i]; }
    else if (k === K_DELETE) { deletes++; deletedChars += (deleted[i] || '').length; }
    else formats++;
  }

  const contributors = log.users.map((user, u) => ({
    u, name: user.name || 'Unknown', color: user.color, anonymous: user.anonymous,
    typed: perUser[u]?.typed || 0, pasted: perUser[u]?.pasted || 0, moved: perUser[u]?.moved || 0,
    deleted: perUser[u]?.deleted || 0, edits: perUser[u]?.edits || 0, active: userActive[u],
    share: finalChars ? (byAuthor[u] || 0) / finalChars : 0,
  })).filter(c => c.edits > 0).sort((a, b) => b.edits - a.edits);

  const summary = {
    edits: n, inserts, deletes, formats, typed, pasted, moved, deleted: deletedChars,
    words: finalWords, chars: finalChars,
    active, sessions: sessions.length, days,
    start: n ? log.t[0] : 0, end: n ? log.t[n - 1] : 0,
    // Share of the final text by how it got there (typed / pasted / moved).
    finalBySrc: bySrc,
    pastes: events.filter(e => e.type === 'paste').length,
  };

  const flags = writingFlags(log, { src, deleted, sessions, summary, events, o });
  const activity = activityBuckets(log, src, deleted, 240);

  return { options: o, src, deleted, keyEvery, keyframes, sessions, events, contributors, tabs, summary, flags, activity };
}

function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

// Chars added / removed per bucket of ops (x axis = edit number, like the scrubber).
function activityBuckets(log, src, deleted, count) {
  const n = log.n;
  const size = Math.max(1, Math.ceil(n / count));
  const out = [];
  for (let b = 0; b * size < n; b++) {
    let add = 0, paste = 0, del = 0;
    for (let i = b * size; i < Math.min(n, (b + 1) * size); i++) {
      if (log.k[i] === K_INSERT) { if (src[i] === SRC_TYPED) add += log.len[i]; else paste += log.len[i]; }
      else if (log.k[i] === K_DELETE) del += (deleted[i] || '').length;
    }
    out.push({ from: b * size, to: Math.min(n, (b + 1) * size), add, paste, del });
  }
  return { size, buckets: out };
}

// ---------------------------------------------------------------- writing flags
// Patterns worth a closer look. None of them proves anything on its own: people paste their own
// notes, dictate, or type fast. The report says so next to the list.
function writingFlags(log, { src, deleted, sessions, summary, events, o }) {
  const flags = [];
  const n = log.n;
  const totalIn = summary.typed + summary.pasted + summary.moved;

  // 1. Large pastes from outside the document.
  const bigPastes = events.filter(e => e.type === 'paste' && (e.len >= 200 || (totalIn && e.len / totalIn >= 0.1)));
  for (const e of bigPastes.slice(0, 20)) {
    flags.push({ id: 'paste', level: 'warn', i: e.i, t: e.t,
      title: `Pasted ${e.len.toLocaleString()} characters`,
      detail: `${Math.round(100 * e.len / Math.max(1, totalIn))}% of all text added to the document arrived in this single paste from outside it.` });
  }

  // 2. Typed faster than people type, sustained for a minute (typed characters only).
  {
    const W = 60e3;
    let j = 0, chars = 0, worst = null;
    for (let i = 0; i < n; i++) {
      if (log.k[i] !== K_INSERT || src[i] !== SRC_TYPED) continue;
      chars += log.len[i];
      while (log.t[i] - log.t[j] > W) { if (log.k[j] === K_INSERT && src[j] === SRC_TYPED) chars -= log.len[j]; j++; }
      const span = Math.max(log.t[i] - log.t[j], 1);
      if (span >= 20e3) {
        const cpm = chars / (span / 60e3);
        if (cpm >= 650 && (!worst || cpm > worst.cpm)) worst = { cpm, i, t: log.t[i], j };
      }
    }
    if (worst) flags.push({ id: 'speed', level: 'warn', i: worst.j, t: log.t[worst.j],
      title: `Typed at about ${Math.round(worst.cpm / 5)} words per minute`,
      detail: 'Text was typed faster than most people can type, for at least 20 seconds. Auto-typing tools and dictation can produce this.' });
  }

  // 3. Long stretches typed with no corrections at all.
  {
    let run = 0, start = -1, best = { run: 0 };
    for (let i = 0; i < n; i++) {
      const k = log.k[i];
      if (k === K_INSERT && src[i] === SRC_TYPED) {
        if (run === 0) start = i;
        run += log.len[i];
      } else if (k === K_DELETE || k === K_INSERT) {
        if (run > best.run) best = { run, start };
        run = 0;
      }
    }
    if (run > best.run) best = { run, start };
    if (best.run >= 1200) flags.push({ id: 'nocorrections', level: 'warn', i: best.start, t: log.t[best.start],
      title: `${best.run.toLocaleString()} characters typed without a single correction`,
      detail: 'People usually fix a typo or rephrase every few sentences. Copying text by retyping it, or auto-typing tools, give long runs with no deletions.' });
  }

  // 4. Most of the document written very quickly.
  if (summary.words >= 400) {
    const shareFirst = sessions.length ? Math.max(...sessions.map(s => s.typed + s.pasted)) / Math.max(1, totalIn) : 0;
    const big = sessions.reduce((a, s) => (s.typed + s.pasted > a.typed + a.pasted ? s : a), sessions[0]);
    if (shareFirst >= 0.8 && big.active < 20 * 60e3) flags.push({ id: 'fast', level: 'info', i: big.from, t: big.start,
      title: `${Math.round(shareFirst * 100)}% of the text was added in ${fmtMinutes(big.active)}`,
      detail: 'Almost the whole document was written in one short session.' });
  }

  // 5. Very few corrections overall.
  if (summary.words >= 300 && summary.typed > 0) {
    const ratio = summary.deleted / (summary.typed + summary.pasted);
    if (ratio < 0.03) flags.push({ id: 'lowrevision', level: 'info', i: 0, t: summary.start,
      title: `Very little revision (${(ratio * 100).toFixed(1)}% deleted)`,
      detail: 'Writers typically delete 10–30% of what they type while drafting. Text written elsewhere and entered in one go shows almost no deletions.' });
  }

  // 6. A session typed much faster than the others.
  const speeds = sessions.filter(s => s.typed >= 300 && s.active >= 60e3).map(s => ({ s, cpm: s.typed / (s.active / 60e3) }));
  if (speeds.length >= 3) {
    const sorted = speeds.map(x => x.cpm).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    const top = speeds.reduce((a, b) => (b.cpm > a.cpm ? b : a));
    if (top.cpm >= 3 * median && top.cpm >= 200) flags.push({ id: 'uneven', level: 'info', i: top.s.from, t: top.s.start,
      title: 'One session was typed much faster than the others',
      detail: `About ${Math.round(top.cpm / 5)} words per minute, against ${Math.round(median / 5)} in a typical session of this document.` });
  }

  return flags.sort((a, b) => a.i - b.i);
}

export function fmtMinutes(ms) {
  const m = Math.round(ms / 60e3);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return `${h} h ${m % 60} min`;
}
