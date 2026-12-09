// Shared helpers for the document translators: batching texts to the translator, splitting a
// translated paragraph back over the original formatting runs, and XML parse/serialise.

export const hasLetters = s => /\p{L}/u.test(s);
// codes, IDs, URLs and e-mail addresses: one "word" with digits (ID-4471, A12, v2.3), links
export const isCode = s => (!/\s/.test(s) && /\d/.test(s)) || /^(https?:\/\/|www\.)\S+$/i.test(s) || /^\S+@\S+\.\w+$/.test(s);
export const RTL_LANGS = new Set(['ar', 'he', 'fa', 'ur', 'ps', 'yi', 'iw']);
export const isRtl = lang => RTL_LANGS.has(String(lang || '').split('-')[0]);

export function checkAbort(signal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

// Collects every text of a document, translates each distinct text once, in batches of at most
// `maxTexts` texts / `maxChars` characters, and reports progress (0..1) by characters done.
// Leading/trailing whitespace is kept from the original; texts without letters (numbers, dates,
// punctuation) are never sent.
export class Batcher {
  constructor({ translate, signal, onProgress, maxTexts = 20, maxChars = 2000 }) {
    Object.assign(this, { translate, signal, onProgress, maxTexts, maxChars });
    this.map = new Map(); // core text → translation (null until done)
  }

  static core(s) {
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    return [m[1], m[2], m[3]];
  }

  add(s) {
    const [, core] = Batcher.core(s ?? '');
    if (core && hasLetters(core) && !isCode(core) && !this.map.has(core)) this.map.set(core, null);
  }

  get size() { return this.map.size; }
  get chars() { let n = 0; for (const k of this.map.keys()) n += k.length; return n; }

  // translation of s (or s itself when it was not sent)
  get(s) {
    const [a, core, b] = Batcher.core(s ?? '');
    const t = this.map.get(core);
    return t == null ? s : a + t + b;
  }
  has(s) { return this.map.get(Batcher.core(s ?? '')[1]) != null; }

  async run() {
    const todo = [...this.map.keys()].filter(k => this.map.get(k) == null);
    const total = todo.reduce((n, k) => n + k.length, 0) || 1;
    let done = 0;
    // Very long texts are split into sentences so each request stays small.
    const pieces = [];
    for (const k of todo) {
      if (k.length <= this.maxChars) { pieces.push({ key: k, parts: [k] }); continue; }
      const sent = k.match(/[^.!?。！？\n]+(?:[.!?。！？]+["'”’)\]]*\s*|\n+|$)/gu) || [k];
      const parts = [];
      let cur = '';
      for (const s of sent) {
        if (cur && cur.length + s.length > this.maxChars) { parts.push(cur); cur = ''; }
        cur += s;
      }
      if (cur) parts.push(cur);
      pieces.push({ key: k, parts });
    }
    const flat = pieces.flatMap(p => p.parts.map(t => ({ p, t })));
    const results = new Map();
    let batch = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      checkAbort(this.signal);
      const texts = batch.map(b => b.t.trim());
      const out = await this.translate(texts);
      checkAbort(this.signal);
      batch.forEach((b, i) => {
        const lead = /^\s*/.exec(b.t)[0], trail = /\s*$/.exec(b.t)[0];
        const tr = typeof out?.[i] === 'string' && out[i].trim() ? out[i].trim() : b.t.trim();
        results.set(b, lead + tr + trail);
        done += b.t.length;
      });
      this.onProgress?.(Math.min(1, done / total));
      batch = []; size = 0;
    };
    for (const item of flat) {
      if (batch.length && (batch.length >= this.maxTexts || size + item.t.length > this.maxChars)) await flush();
      batch.push(item); size += item.t.length;
    }
    await flush();
    for (const p of pieces) {
      const items = flat.filter(f => f.p === p);
      this.map.set(p.key, items.map(i => results.get(i)).join('').trim());
    }
  }
}

// Splits `text` into weights.length parts with lengths proportional to the weights, cutting at
// word boundaries (or anywhere for scripts written without spaces). Parts for zero weights are
// empty. Used to put a translated paragraph back into the original formatting runs.
export function distribute(text, weights) {
  const n = weights.length;
  if (n <= 1) return [text];
  const total = weights.reduce((a, b) => a + b, 0);
  const out = [];
  if (!total) return [text, ...Array(n - 1).fill('')];
  const spaced = /\s/.test(text.trim());
  let pos = 0, acc = 0;
  const lastNonZero = weights.reduce((k, w, i) => (w > 0 ? i : k), 0);
  for (let i = 0; i < n - 1; i++) {
    acc += weights[i];
    if (!weights[i]) { out.push(''); continue; }
    if (i >= lastNonZero) { out.push(text.slice(pos)); pos = text.length; continue; }
    const target = Math.round((text.length * acc) / total);
    let cut;
    if (!spaced) cut = Math.max(pos, Math.min(text.length, target));
    else {
      cut = text.length;
      let best = Infinity;
      for (let b = pos + 1; b < text.length; b++) {
        if (/\s/.test(text[b - 1]) && !/\s/.test(text[b])) {
          const d = Math.abs(b - target);
          if (d < best) { best = d; cut = b; } else if (b > target) break;
        }
      }
      if (best === Infinity) cut = text.length;
    }
    out.push(text.slice(pos, cut));
    pos = cut;
  }
  out.push(text.slice(pos));
  return out;
}

// ------------------------------------------------------------------------------------- XML
export function parseXml(str, type = 'application/xml') {
  const doc = new DOMParser().parseFromString(str, type);
  const err = doc.getElementsByTagName('parsererror')[0];
  if (err && type !== 'text/html') throw new Error('This document has a damaged part and can’t be read.');
  return doc;
}

export function serializeXml(doc, original = '') {
  let s = new XMLSerializer().serializeToString(doc);
  const decl = /^\s*<\?xml[^>]*\?>/.exec(original)?.[0];
  if (s.startsWith('<?xml')) s = s.replace(/^<\?xml[^>]*\?>/, '');
  return (decl ? decl.trim() + (original.startsWith(decl.trim() + '\r\n') ? '\r\n' : '\n') : '') + s;
}

// Insert `child` into `parent` keeping the schema order given by `order` (local names).
export function insertOrdered(parent, child, order) {
  const idx = order.indexOf(child.localName);
  for (const c of parent.children) {
    const j = order.indexOf(c.localName);
    if (j > idx) { parent.insertBefore(child, c); return child; }
  }
  parent.appendChild(child);
  return child;
}

export function baseName(name) { return String(name || 'document').replace(/\.[^.]+$/, ''); }
export function extOf(name) { return (/\.([^.]+)$/.exec(name || '')?.[1] || '').toLowerCase(); }
export function outName(name, to, ext = extOf(name)) {
  return `${baseName(name)} (${to}).${ext}`;
}

export async function toArrayBuffer(input) {
  if (input instanceof ArrayBuffer) return input;
  if (ArrayBuffer.isView(input)) return input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength);
  return input.arrayBuffer();
}
export async function toText(input) {
  return new TextDecoder().decode(await toArrayBuffer(input)).replace(/^﻿/, '');
}

// ------------------------------------------------------------------ paragraph segments
// A paragraph is split into segments at tabs and line breaks; each segment is a list of text
// "slots" (text nodes or elements like <w:t>) whose joined text is translated as one string,
// then distributed back over the slots in proportion to their original lengths, so bold,
// italic, links and other run formatting stay in place.
export function segmentsOf(root, { isText, isBreak = () => false, skip = () => false }) {
  const segs = [];
  let cur = [];
  const end = () => { if (cur.length) segs.push(cur); cur = []; };
  const visit = n => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1 && c.nodeType !== 3) continue;
      if (skip(c)) continue;
      if (isBreak(c)) { end(); continue; }
      if (isText(c)) { cur.push(c); continue; }
      if (c.nodeType === 1) visit(c);
    }
  };
  visit(root);
  end();
  return segs;
}
export const segText = seg => seg.map(n => n.textContent).join('');

// Writes the translation of `seg` into its slots. Returns false when there was nothing to do.
export function applySegment(seg, batcher, { prefixNewline = false } = {}) {
  const text = segText(seg);
  if (!batcher.has(text)) return false;
  const tr = batcher.get(text);
  const orig = seg.map(n => n.textContent);
  const parts = spread(tr, orig);
  // put the spaces between parts where the original had them ("**bold** and", not "**bold **and")
  for (let i = 0; i < parts.length - 1; i++) {
    const trail = /\s*$/.exec(parts[i])[0], lead = /^\s*/.exec(parts[i + 1])[0];
    if (!trail && !lead) continue;
    if (!parts[i].trim() || !parts[i + 1].trim()) continue;
    const endWs = /\s$/.test(orig[i]), startWs = /^\s/.test(orig[i + 1]);
    parts[i] = parts[i].slice(0, parts[i].length - trail.length);
    parts[i + 1] = parts[i + 1].slice(lead.length);
    if (endWs && startWs) { parts[i] += ' '; parts[i + 1] = ' ' + parts[i + 1]; }
    else if (startWs) parts[i + 1] = ' ' + parts[i + 1];
    else parts[i] += ' ';
  }
  seg.forEach((n, i) => { n.textContent = parts[i]; });
  return true;
}

// Like distribute(), but runs without letters (a closing ".", a bullet, a lone space) get the
// matching punctuation at the start/end of the translation instead of a share of its words.
function spread(tr, orig) {
  const n = orig.length;
  if (n === 1) return [tr];
  const letters = orig.map(hasLetters);
  if (!letters.some(Boolean)) return distribute(tr, orig.map(t => t.length));
  let first = letters.indexOf(true), last = letters.lastIndexOf(true);
  const head = first > 0 ? /^[^\p{L}\p{N}]*/u.exec(tr)[0] : '';
  const tail = last < n - 1 ? /[^\p{L}\p{N}]*$/u.exec(tr.slice(head.length))[0] : '';
  const mid = tr.slice(head.length, tr.length - tail.length);
  const parts = new Array(n).fill('');
  if (first > 0) parts[first - 1] = head;
  if (last < n - 1) parts[n - 1] = tail;
  const idx = [];
  for (let i = first; i <= last; i++) if (letters[i]) idx.push(i);
  distribute(mid, idx.map(i => orig[i].length)).forEach((p, k) => { parts[idx[k]] = p; });
  return parts;
}

// BCP 47 tag with region, as Office and LibreOffice like it (es → es-ES, zh-Hant → zh-TW).
export function regionTag(lang) {
  if (lang === 'zh') return 'zh-CN';
  if (lang === 'zh-Hant') return 'zh-TW';
  try { const l = new Intl.Locale(lang).maximize(); return l.region ? `${l.language}-${l.region}` : l.language; } catch { return lang; }
}
