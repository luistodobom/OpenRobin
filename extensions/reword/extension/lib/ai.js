// The one interface every feature uses. It picks the engine for this browser and turns its
// raw text generation into writing and translation features.
//
// An engine (lib/engines/<id>.js) provides:
//   id, name, maxChars (input budget per request), streaming
//   status()                       → { state: 'ready'|'downloadable'|'downloading'|'loading'|'unavailable', progress?, message?, size? }
//   prepare(onProgress)            → download / load the model (may need a user gesture)
//   generate({ system, prompt, schema?, lang?, signal?, onChunk? }) → string (JSON text when schema)
// and optionally a dedicated translator and language detector:
//   canTranslate(from, to)         → 'yes' | 'download' | 'no'
//   prepareTranslation(from, to, onProgress)
//   translate(texts[], from, to, { signal }) → string[]
//   detect(text)                   → [{ lang, confidence }]
//
// One model can only do one thing at a time, so requests go through a small priority queue:
// what the user just asked for (a rewrite, a translation) runs before background checking, and
// a newer check of the same text field replaces an older one still waiting.
import engineImpl from './engine.js';
import { getSettings, getDictionary } from './settings.js';
import { normLang } from './languages.js';
import { diffEdits, changeRatio, EXPLAIN } from './diff.js';
import * as P from './prompts.js';

export async function engine() { return engineImpl; }

// ---------------------------------------------------------------- queue
export const PRIORITY = { user: 2, page: 1, background: 0 };
const queue = [];
let busy = false;

function enqueue(run, { priority = PRIORITY.user, key, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (key) {
      const i = queue.findIndex(j => j.key === key);
      if (i >= 0) queue.splice(i, 1)[0].reject(new DOMException('Superseded', 'AbortError'));
    }
    const job = { run, priority, key, resolve, reject, signal };
    signal?.addEventListener('abort', () => {
      const i = queue.indexOf(job);
      if (i >= 0) { queue.splice(i, 1); reject(new DOMException('Cancelled', 'AbortError')); }
    }, { once: true });
    const at = queue.findIndex(j => j.priority < priority);
    if (at < 0) queue.push(job); else queue.splice(at, 0, job);
    pump();
  });
}
async function pump() {
  if (busy) return;
  const job = queue.shift();
  if (!job) return;
  busy = true;
  try { job.resolve(await job.run()); } catch (e) { job.reject(e); } finally { busy = false; pump(); }
}

async function gen(p, opts = {}) {
  const e = await engine();
  return enqueue(() => e.generate({ ...p, lang: opts.lang, signal: opts.signal, onChunk: opts.onChunk }), opts);
}

// ---------------------------------------------------------------- language
const detectCache = new Map();
export async function detect(text) {
  const t = text.trim().slice(0, 600);
  if (t.length < 2) return '';
  if (detectCache.has(t)) return detectCache.get(t);
  const e = await engine();
  let lang = '';
  try {
    if (e.detect) {
      const [best] = await e.detect(t);
      if (best && best.confidence > 0.5) lang = normLang(best.lang);
    } else {
      lang = normLang(P.parseJSON(await gen(P.detectPrompt(t), { priority: PRIORITY.user })).code);
    }
  } catch {}
  if (detectCache.size > 500) detectCache.clear();
  detectCache.set(t, lang);
  return lang;
}

// ---------------------------------------------------------------- checking
// Text is checked paragraph by paragraph (grouped up to the engine's budget), and results are
// cached per paragraph, so typing in one paragraph never re-checks the others.
const checkCache = new Map();
const cacheKey = (...a) => a.join('\u0001');
function remember(map, k, v, max = 400) { if (map.size >= max) map.delete(map.keys().next().value); map.set(k, v); }

export function chunks(text, max) {
  const out = [];
  const re = /[^\n]*(\n+|$)/g;
  let cur = '', start = 0, pos = 0;
  for (const m of text.matchAll(re)) {
    if (!m[0]) break;
    if (cur && cur.length + m[0].length > max) { out.push({ start, text: cur }); start = pos; cur = ''; }
    // a single paragraph longer than the budget is split at sentence ends
    if (m[0].length > max) {
      for (const s of m[0].match(/[^.!?。！？]+[.!?。！？]*\s*/g) || [m[0]]) {
        if (cur && cur.length + s.length > max) { out.push({ start, text: cur }); start = pos; cur = ''; }
        cur += s; pos += s.length;
      }
      continue;
    }
    cur += m[0]; pos += m[0].length;
  }
  if (cur) out.push({ start, text: cur });
  return out;
}

async function checkChunk(text, s, opts) {
  if (!/[\p{L}]{2}/u.test(text)) return { edits: [], lang: '' };
  const lang = (await detect(text)) || 'en';
  const k = cacheKey('fix', text, lang, s.dialect, s.rules.oxfordComma);
  if (checkCache.has(k)) return checkCache.get(k);
  const corrected = P.cleanText(await gen(P.checkPrompt(text, { lang, dialect: s.dialect, oxfordComma: s.rules.oxfordComma }), { ...opts, lang }), text);
  let edits = diffEdits(text, corrected).map(e => ({ ...e, explanation: EXPLAIN[e.type] }));
  // A model that rewrote half the paragraph didn't proofread it; keep only small fixes then.
  if (changeRatio(text, edits) > 0.5) edits = edits.filter(e => e.original.split(/\s+/).length <= 2);
  const res = { edits, lang };
  remember(checkCache, k, res);
  return res;
}

async function styleChunk(text, s, opts) {
  if (text.trim().split(/\s+/).length < 6) return [];
  const lang = (await detect(text)) || 'en';
  const k = cacheKey('style', text, lang, s.dialect, JSON.stringify(s.rules));
  if (checkCache.has(k)) return checkCache.get(k);
  let style = [];
  try {
    const r = P.parseJSON(await gen(P.stylePrompt(text, { lang, dialect: s.dialect, rules: s.rules }), { ...opts, lang }));
    style = (r.suggestions || []).flatMap(x => {
      const original = String(x.original || '').trim(), replacement = String(x.replacement ?? '').trim();
      if (!original || original === replacement || (!s.rules[x.category] && x.category !== 'tone')) return [];
      if (original.length > 300 || replacement.length > 400) return [];
      let start = text.indexOf(original);
      if (start < 0) start = text.toLowerCase().indexOf(original.toLowerCase());
      if (start < 0) return [];
      const orig = text.slice(start, start + original.length);
      return [{ start, end: start + original.length, original: orig, replacement, type: x.category, explanation: String(x.reason || '') }];
    });
  } catch (e) { if (e.name === 'AbortError') throw e; }
  remember(checkCache, k, style);
  return style;
}

// Correctness: returns { suggestions: [{ start, end, original, replacement, type, explanation }], lang }.
// `key` identifies the text field so a newer check replaces an older queued one.
export async function check(text, { key, signal } = {}) {
  const [e, s, dict] = await Promise.all([engine(), getSettings(), getDictionary()]);
  const dictSet = new Set(dict.map(w => w.toLowerCase()));
  const out = [];
  let lang = '';
  for (const c of chunks(text, Math.min(e.maxChars, 1200))) {
    const r = await checkChunk(c.text, s, { priority: PRIORITY.page, key, signal });
    lang ||= r.lang;
    for (const x of r.edits) {
      if (x.type === 'spelling' && dictSet.has(x.original.trim().toLowerCase().replace(/[^\p{L}\p{N}'’-]/gu, ''))) continue;
      out.push({ ...x, start: x.start + c.start, end: x.end + c.start });
    }
  }
  return { suggestions: out, lang };
}

// Clarity and style (second, slower pass; the content script asks after check()).
export async function style(text, { key, signal } = {}) {
  const [e, s] = await Promise.all([engine(), getSettings()]);
  if (!s.styleSuggestions) return { suggestions: [] };
  const out = [];
  for (const c of chunks(text, Math.min(e.maxChars, 1200))) {
    const r = await styleChunk(c.text, s, { priority: PRIORITY.background, key: key && key + ':style', signal });
    for (const x of r) out.push({ ...x, start: x.start + c.start, end: x.end + c.start });
  }
  return { suggestions: out };
}

// ---------------------------------------------------------------- writing
export async function rewrite(text, { style, custom, signal, onChunk } = {}) {
  const s = await getSettings();
  const lang = await detect(text);
  const r = await gen(P.rewritePrompt(text, { style, custom, lang, dialect: s.dialect }), { lang, signal, onChunk });
  return P.cleanText(r, text);
}

export async function write(instruction, { context, signal, onChunk } = {}) {
  const s = await getSettings();
  const lang = (context && await detect(context)) || (await detect(instruction)) || '';
  return P.cleanText(await gen(P.writePrompt(instruction, { context, lang, dialect: s.dialect }), { lang, signal, onChunk }));
}

export async function tone(text, { signal } = {}) {
  const lang = await detect(text);
  const r = P.parseJSON(await gen(P.tonePrompt(text.slice(0, 2500)), { lang, signal, priority: PRIORITY.page }));
  return { tones: (r.tones || []).filter(t => P.TONES.includes(t)), advice: String(r.advice || '') };
}

export async function feedback(text, { audience, signal, onChunk } = {}) {
  const lang = await detect(text);
  return P.cleanText(await gen(P.feedbackPrompt(text.slice(0, 2500), { audience }), { lang, signal, onChunk }));
}

export async function define(word, { sentence, signal } = {}) {
  const lang = await detect(sentence || word);
  const { targetLang } = await getSettings();
  // explain in the reader's language (a word in their own language is defined in that language)
  const r = P.parseJSON(await gen(P.definePrompt(word, { sentence, lang, answerLang: targetLang }), { lang: targetLang, signal }));
  return { word, partOfSpeech: String(r.partOfSpeech || ''), definition: String(r.definition || ''), synonyms: (r.synonyms || []).map(String).filter(x => x && x.toLowerCase() !== word.toLowerCase()).slice(0, 6) };
}

export async function explain(text, { to, signal, onChunk } = {}) {
  const s = await getSettings();
  const lang = to || s.targetLang;
  return P.cleanText(await gen(P.explainPrompt(text.slice(0, 2000), { lang }), { lang, signal, onChunk }));
}

// ---------------------------------------------------------------- translation
// Translates a batch of strings. Uses the engine's dedicated translator when it has one for
// this pair; otherwise prompts the model in small numbered batches.
export async function translationStatus(from, to) {
  const e = await engine();
  if (!from || from === to) return 'yes';
  if (e.canTranslate) {
    const a = await e.canTranslate(from, to);
    if (a !== 'no') return a;
  }
  return 'model'; // falls back to the language model
}

export async function translate(texts, { from, to, priority = PRIORITY.user, signal } = {}) {
  const e = await engine();
  const s = await getSettings();
  to = normLang(to || s.targetLang);
  if (!from) from = await detect(texts.join('\n').slice(0, 600));
  from = normLang(from);
  if (from && from === to) return { translations: texts.slice(), from, to };
  if (e.canTranslate && from && (await e.canTranslate(from, to)) === 'yes') {
    // The dedicated translator is a separate model, so it doesn't wait behind writing tasks.
    return { translations: await e.translate(texts, from, to, { signal }), from, to };
  }
  // Language-model fallback, in batches that fit the context window.
  const out = new Array(texts.length);
  let batch = [];
  let size = 0;
  const flush = async () => {
    if (!batch.length) return;
    const items = batch.map(i => texts[i]);
    let res;
    try {
      res = P.parseJSON(await gen(P.translatePrompt(items, { from, to }), { lang: to, priority, signal })).translations;
    } catch (err) { if (err.name === 'AbortError') throw err; }
    if (!Array.isArray(res) || res.length !== items.length) {
      // one by one if the batch came back misaligned
      res = [];
      for (const t of items) res.push(P.cleanText(await gen({ system: `Translate the user's text into ${to}. Reply with only the translation.`, prompt: t }, { lang: to, priority, signal }), t));
    }
    batch.forEach((i, k) => { out[i] = res[k]; });
    batch = []; size = 0;
  };
  const budget = Math.floor(e.maxChars * 0.45);
  for (let i = 0; i < texts.length; i++) {
    if (!texts[i].trim()) { out[i] = texts[i]; continue; }
    if (size + texts[i].length > budget || batch.length >= 12) await flush();
    batch.push(i); size += texts[i].length;
  }
  await flush();
  return { translations: out, from, to };
}

// Load the model ahead of time (a text field got focus), so the first check is quick.
export async function warm() {
  const e = await engine();
  if (!e.warm) return;
  const s = await getSettings();
  const st = await e.status();
  if (st.state !== 'ready') return;
  const p = P.checkPrompt('', { lang: 'en', dialect: s.dialect, oxfordComma: s.rules.oxfordComma });
  await e.warm(p.system, 'en');
}

export async function status() {
  const e = await engine();
  return { engine: e.id, name: e.name, ...(await e.status()) };
}

export async function prepare(onProgress) {
  const e = await engine();
  return e.prepare(onProgress);
}
