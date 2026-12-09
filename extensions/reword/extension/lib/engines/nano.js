// Chrome: Gemini Nano through Chrome's built-in AI APIs.
//   LanguageModel    (Prompt API, stable for extensions since Chrome 138) — every writing task
//   Translator       (stable since 138) — translation, with per-language packs Chrome downloads
//   LanguageDetector (stable since 138)
//   Proofreader / Rewriter / Writer are used when Chrome exposes them (still behind flags in
//   Chrome 158); otherwise the Prompt API does the same jobs.
// Everything runs on the device; Chrome downloads the model once and shares it between sites.
//
// Downloads need a user gesture, so `prepare()` and `prepareTranslation()` are called from an
// extension page (popup/options) or a content script right after a click; the service worker
// only uses models that are already available.

const LM = globalThis.LanguageModel;
const PROMPT_LANGS = new Set(['en', 'es', 'ja', 'de', 'fr']); // Prompt API input/output languages

let progress = null; // 0..1 while a download started from this context is running
const sessions = new Map(); // `${system}|${lang}` → base session (cloned per request)

function langOpts(lang) {
  const l = PROMPT_LANGS.has(lang) ? lang : 'en';
  return { expectedInputs: [{ type: 'text', languages: [...new Set([l, 'en'])] }], expectedOutputs: [{ type: 'text', languages: [l] }] };
}

async function baseSession(system, lang) {
  const key = `${system}|${lang || ''}`;
  let p = sessions.get(key);
  if (!p) {
    p = LM.create({ initialPrompts: [{ role: 'system', content: system }], ...langOpts(lang) })
      .catch(e => { sessions.delete(key); throw e; });
    sessions.set(key, p);
    // keep a handful of prepared system prompts (each holds some memory)
    if (sessions.size > 12) { const [k, v] = sessions.entries().next().value; sessions.delete(k); v.then(s => s.destroy?.(), () => {}); }
  }
  return p;
}

export default {
  id: 'nano',
  name: 'Gemini Nano',
  // Rough context budget per request, in characters (Nano's window is ~6k tokens shared with the answer).
  maxChars: 3000,
  streaming: true,

  async status() {
    if (!LM) return { state: 'unavailable', message: 'This version of Chrome has no built-in AI. Update Chrome to 138 or later.' };
    let a;
    try { a = await LM.availability(langOpts('en')); } catch (e) { return { state: 'unavailable', message: e.message }; }
    if (a === 'available') return { state: 'ready' };
    if (a === 'downloading') return { state: 'downloading', progress };
    if (a === 'downloadable') return { state: 'downloadable', size: 'about 4 GB, once' };
    return { state: 'unavailable', message: 'Chrome says this computer can’t run Gemini Nano. It needs 22 GB of free disk space and either a GPU with more than 4 GB of memory or 16 GB of RAM.' };
  },

  // Starts (or joins) the model download. Must run in a context with a recent user gesture.
  async prepare(onProgress) {
    const s = await LM.create({
      ...langOpts('en'),
      monitor(m) { m.addEventListener('downloadprogress', e => { progress = e.loaded; onProgress?.(e.loaded); }); },
    });
    progress = null;
    s.destroy();
  },

  // Create (and cache) the session for a system prompt; loads the model into memory.
  async warm(system, lang) { await baseSession(system, lang); },

  async generate({ system, prompt, schema, lang, signal, onChunk }) {
    const base = await baseSession(system, lang);
    const s = await base.clone({ signal });
    try {
      if (schema) return await s.prompt(prompt, { responseConstraint: schema, signal });
      if (onChunk) {
        let out = '';
        for await (const chunk of s.promptStreaming(prompt, { signal })) { out += chunk; onChunk(out); }
        return out;
      }
      return await s.prompt(prompt, { signal });
    } finally { s.destroy(); }
  },

  // ---- translation (dedicated model, much better than prompting) ----
  translators: new Map(),
  async canTranslate(from, to) {
    if (!globalThis.Translator) return 'no';
    try {
      const a = await Translator.availability({ sourceLanguage: from, targetLanguage: to });
      return a === 'available' ? 'yes' : a === 'unavailable' ? 'no' : 'download';
    } catch { return 'no'; }
  },
  async prepareTranslation(from, to, onProgress) {
    const t = await Translator.create({ sourceLanguage: from, targetLanguage: to, monitor(m) { m.addEventListener('downloadprogress', e => onProgress?.(e.loaded)); } });
    this.translators.set(`${from}>${to}`, Promise.resolve(t));
  },
  async translate(texts, from, to, { signal } = {}) {
    const key = `${from}>${to}`;
    let p = this.translators.get(key);
    if (!p) { p = Translator.create({ sourceLanguage: from, targetLanguage: to }); this.translators.set(key, p); p.catch(() => this.translators.delete(key)); }
    const t = await p;
    // Translator is sequential inside; a few in flight keeps it busy without starving checks.
    const out = new Array(texts.length);
    let next = 0;
    const worker = async () => {
      while (next < texts.length) {
        const i = next++;
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        out[i] = texts[i].trim() ? await t.translate(texts[i], { signal }) : texts[i];
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return out;
  },

  detector: null,
  async detect(text) {
    if (!globalThis.LanguageDetector) return [];
    this.detector ||= LanguageDetector.create().catch(e => { this.detector = null; throw e; });
    const d = await this.detector;
    return (await d.detect(text.slice(0, 1000))).filter(r => r.detectedLanguage !== 'und').map(r => ({ lang: r.detectedLanguage, confidence: r.confidence }));
  },
};
