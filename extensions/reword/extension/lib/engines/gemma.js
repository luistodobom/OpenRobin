// Firefox: Gemma 4 E2B (Google, open weights, Apache-2.0), run inside the extension by
// transformers.js + ONNX Runtime Web (vendor/transformers/, no remote code) on WebGPU.
//
// • The weights (ONNX, 4-bit) come from Hugging Face once, only when the user clicks Download
//   (prepare()). They are fetched in 64 MB ranges and each finished range is kept in IndexedDB,
//   so a failed or interrupted download resumes where it stopped, and later loads are offline.
// • Only what text generation needs is downloaded and loaded: the token embedder and the
//   decoder (Gemma4ForCausalLM = text-only), not the vision or audio encoders.
// • 4-bit weights with fp16 activations (q4f16, 3.1 GB) when the GPU has shader-f16, otherwise
//   4-bit with fp32 activations (q4, 3.6 GB).
// • Firefox runs this in the background event page, which it suspends after ~30 s without
//   activity. While the model downloads, loads or answers, and for KEEP_WARM_MS after the last
//   request, the engine makes a cheap extension API call every 20 s: each call from the
//   background resets Firefox's idle timer, so the 3 GB model is not thrown away mid-task.
//   After that the page may be suspended (freeing the memory); the next request reloads the
//   model from IndexedDB.
// • Gemma has no constrained decoding here, so structured answers are asked for in the prompt
//   (the JSON schema goes in the system prompt) and the answer is pre-filled with "{".

const api = globalThis.browser ?? globalThis.chrome;

const REPO = 'onnx-community/gemma-4-E2B-it-ONNX';
const REV = '6f21c99d7e18237f8d2ce92aadfdbfeba877f63a'; // pinned commit: files can't change under us
const BASE = `https://huggingface.co/${REPO}/resolve/${REV}/`;
const COMMON = {
  'config.json': 5549,
  'generation_config.json': 238,
  'tokenizer.json': 19439251,
  'tokenizer_config.json': 18590,
  'chat_template.jinja': 16317,
};
// (Running the embedder on the CPU instead would save a GPU wait per token, but ONNX Runtime
// Web's WASM build has no GatherBlockQuantized kernel, so both run on WebGPU.)
const WEIGHTS = {
  q4f16: {
    'onnx/embed_tokens_q4f16.onnx': 5621,
    'onnx/embed_tokens_q4f16.onnx_data': 1590689792,
    'onnx/decoder_model_merged_q4f16.onnx': 673231,
    'onnx/decoder_model_merged_q4f16.onnx_data': 1519700992,
  },
  q4: {
    'onnx/embed_tokens_q4.onnx': 5142,
    'onnx/embed_tokens_q4.onnx_data': 1762656256,
    'onnx/decoder_model_merged_q4.onnx': 647599,
    'onnx/decoder_model_merged_q4.onnx_data': 1864102912,
  },
};
const LAYOUT = 3; // bump when the file set changes
const CHUNK = 64 * 1024 * 1024;
const PARALLEL = 3;
const KEEP_WARM_MS = 15 * 60 * 1000;

const filesFor = dtype => ({ ...COMMON, ...WEIGHTS[dtype] });
const totalBytes = dtype => Object.values(filesFor(dtype)).reduce((a, b) => a + b, 0);
const gb = n => `${(n / 1e9).toFixed(1)} GB`;
const parts = size => Math.max(1, Math.ceil(size / CHUNK));
const partKey = (file, i) => `${REV}/${file}#${i}`;

// ---------------------------------------------------------------- storage (IndexedDB)
const DB_NAME = 'reword-gemma';
let dbPromise;
function db() {
  dbPromise ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('parts'); r.result.createObjectStore('meta'); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbPromise = null; }; res(r.result); };
    r.onerror = () => { dbPromise = null; rej(r.error); };
  });
  return dbPromise;
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => res(req?.result);
    tx.onerror = tx.onabort = () => rej(tx.error || new Error('Storage error'));
  });
}
const storedKeys = async () => new Set(await idb('parts', 'readonly', s => s.getAllKeys()));
const getPart = key => idb('parts', 'readonly', s => s.get(key));
const putPart = (key, blob) => idb('parts', 'readwrite', s => s.put(blob, key));
const getMeta = key => idb('meta', 'readonly', s => s.get(key));
const putMeta = (key, v) => idb('meta', 'readwrite', s => s.put(v, key));

// transformers.js reads every model file through this cache (env.customCache), so it never
// touches the network itself. A file is served as one Blob made of its stored (file-backed) parts.
const modelCache = {
  async match(key) {
    const m = String(key?.url ?? key).match(/\/resolve\/[^/]+\/(.+)$/) || String(key?.url ?? key).match(new RegExp(`${REPO}/(.+)$`));
    const file = m?.[1];
    const size = file && files?.[file];
    if (size == null) return undefined;
    const blobs = [];
    for (let i = 0; i < parts(size); i++) {
      const b = await getPart(partKey(file, i));
      if (!b) return undefined;
      blobs.push(b);
    }
    return new Response(new Blob(blobs), { headers: { 'content-length': String(size) } });
  },
  async put() {},
};
let files = null; // the file list of the chosen dtype

// ---------------------------------------------------------------- backend choice
let backendPromise;
function backend() {
  backendPromise ||= (async () => {
    try {
      const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        // q4f16 needs fp16 in shaders; the decoder also needs big storage buffers.
        const f16 = adapter.features.has('shader-f16');
        return { device: 'webgpu', dtype: f16 ? 'q4f16' : 'q4', adapter: adapter.info?.description || adapter.info?.vendor || '' };
      }
    } catch {}
    return { device: 'wasm', dtype: 'q4' };
  })();
  return backendPromise;
}

const NO_WEBGPU = 'Firefox can’t use this computer’s graphics card (WebGPU), which ReWord needs to run Gemma. Update Firefox and your graphics drivers, or check that WebGPU isn’t turned off in about:config (dom.webgpu.enabled).';

// ---------------------------------------------------------------- state
let phase = 'idle'; // idle | downloading | loading | ready | error
let progress = null;
let lastError = '';
let preparing = null; // the running prepare() promise
let downloadAbort = null;
let model = null, tokenizer = null, T = null;
let busy = 0;
let lastUse = 0;

// Keep the event page alive while working (see the header).
let keepAliveTimer = null;
function keepAlive() {
  if (keepAliveTimer) return;
  keepAliveTimer = setInterval(() => {
    const warm = model && Date.now() - lastUse < (globalThis.rwKeepWarmMs ?? KEEP_WARM_MS); // (tests shorten it)
    if (busy || preparing || warm) api.runtime.getPlatformInfo().catch(() => {});
    else { clearInterval(keepAliveTimer); keepAliveTimer = null; }
  }, 20000);
}

async function downloaded(dtype) {
  const done = await getMeta('complete').catch(() => null);
  return done?.rev === REV && done?.dtype === dtype && done?.v === LAYOUT;
}

// ---------------------------------------------------------------- download
async function download(dtype, onProgress) {
  const list = filesFor(dtype);
  const total = totalBytes(dtype);
  const have = await storedKeys();
  // drop parts of another dtype or an older pinned revision
  const wanted = new Set(Object.entries(list).flatMap(([f, size]) => Array.from({ length: parts(size) }, (_, i) => partKey(f, i))));
  for (const k of have) if (!wanted.has(k)) await idb('parts', 'readwrite', s => s.delete(k));
  const jobs = [];
  let done = 0;
  for (const [file, size] of Object.entries(list)) {
    for (let i = 0; i < parts(size); i++) {
      const start = i * CHUNK, end = Math.min(size, start + CHUNK) - 1;
      if (have.has(partKey(file, i))) done += end - start + 1;
      else jobs.push({ file, i, start, end });
    }
  }
  const inflight = new Map();
  const report = () => {
    let n = done;
    for (const v of inflight.values()) n += v;
    progress = n / total;
    onProgress?.(progress);
  };
  report();
  const ctl = new AbortController();
  downloadAbort = ctl;
  const fetchPart = async job => {
    const len = job.end - job.start + 1;
    for (let attempt = 1; ; attempt++) {
      inflight.set(job, 0);
      try {
        const r = await fetch(BASE + job.file, {
          headers: { Range: `bytes=${job.start}-${job.end}` },
          signal: ctl.signal, cache: 'no-store', credentials: 'omit',
        });
        if (r.status !== 206 && !(r.status === 200 && job.start === 0 && len === list[job.file])) throw new Error(`HTTP ${r.status}`);
        const reader = r.body.getReader();
        const chunks = [];
        let got = 0, lastReport = 0;
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) break;
          chunks.push(value); got += value.length;
          inflight.set(job, got);
          if (Date.now() - lastReport > 250) { lastReport = Date.now(); report(); }
        }
        if (got !== len) throw new Error(`incomplete part (${got} of ${len} bytes)`);
        await putPart(partKey(job.file, job.i), new Blob(chunks));
        inflight.delete(job);
        done += len;
        report();
        return;
      } catch (e) {
        inflight.delete(job);
        if (ctl.signal.aborted) throw new DOMException('Download cancelled', 'AbortError');
        if (e?.name === 'QuotaExceededError' || /quota/i.test(e?.message)) throw new Error(`There isn’t enough free disk space for the ${gb(total)} model.`);
        if (attempt >= 5) throw new Error(`The download failed (${e.message || e}). Check your connection and try again; it will continue where it stopped.`);
        await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
      }
    }
  };
  let next = 0;
  const worker = async () => { while (next < jobs.length) await fetchPart(jobs[next++]); };
  try {
    await Promise.all(Array.from({ length: Math.min(PARALLEL, jobs.length) }, worker));
  } catch (e) { ctl.abort(); throw e; } finally { downloadAbort = null; }
  await putMeta('complete', { rev: REV, dtype, v: LAYOUT, at: Date.now() });
}

// ---------------------------------------------------------------- load
export const stats = {}; // timings, for tests and the report
async function load() {
  const { device, dtype } = await backend();
  files = filesFor(dtype);
  const t0 = performance.now();
  T ||= await import('../../vendor/transformers/transformers.min.js');
  const { env } = T;
  env.allowRemoteModels = false; // never fetch from Hugging Face on its own
  env.allowLocalModels = true; // (only so it doesn't refuse to start; files come from modelCache)
  env.fetch = async () => new Response(null, { status: 404 });
  env.useBrowserCache = false;
  env.useCustomCache = true;
  env.customCache = modelCache;
  env.useWasmCache = false;
  env.backends.onnx.wasm.wasmPaths = api.runtime.getURL('vendor/transformers/');
  env.backends.onnx.wasm.proxy = false;
  const opts = { revision: REV, local_files_only: false };
  tokenizer = await T.AutoTokenizer.from_pretrained(REPO, opts);
  model = await T.Gemma4ForCausalLM.from_pretrained(REPO, {
    ...opts,
    device,
    dtype: { embed_tokens: dtype, decoder_model_merged: dtype },
    // The embedder's outputs stay on the GPU and go straight into the decoder. Firefox resolves
    // GPU→CPU reads on a 100 ms timer, so every read avoided per token matters (2.5 → 5 tok/s).
    // (The decoder's own options replace this, to keep its KV cache on the GPU.)
    session_options: { preferredOutputLocation: { inputs_embeds: 'gpu-buffer', per_layer_inputs: 'gpu-buffer' } },
  });
  stats.loadMs = Math.round(performance.now() - t0);
  // time spent per session (for the test report)
  stats.sessions = {};
  for (const [name, sess] of Object.entries(model.sessions || {})) {
    const run = sess.run.bind(sess);
    const st = stats.sessions[name] = { runs: 0, ms: 0 };
    sess.run = async (feeds, ...a) => {
      const t = performance.now();
      try { return await run(feeds, ...a); } finally {
        st.runs++; st.ms += performance.now() - t;
        // free the embedder's GPU outputs once the decoder has used them
        if (name !== 'embed_tokens') for (const k of ['inputs_embeds', 'per_layer_inputs']) if (feeds?.[k]?.location === 'gpu-buffer') feeds[k].dispose();
      }
    };
  }
  stats.device = device; stats.dtype = dtype;
}

async function unload() {
  const m = model;
  model = null; tokenizer = null;
  if (phase === 'ready') phase = 'idle';
  try { await m?.dispose?.(); } catch {}
}

// Starts (or joins) the download, then loads the model.
function prepare(onProgress) {
  if (model) return Promise.resolve();
  preparing ||= (async () => {
    keepAlive();
    lastError = '';
    try {
      const { dtype, device } = await backend();
      if (device !== 'webgpu') throw new Error(NO_WEBGPU);
      if (!(await downloaded(dtype))) {
        phase = 'downloading';
        await download(dtype, onProgress);
      }
      phase = 'loading';
      progress = null;
      await load();
      phase = 'ready';
      lastUse = Date.now();
    } catch (e) {
      phase = 'error';
      lastError = e?.name === 'AbortError' ? 'The download was cancelled.' : friendly(e);
      await unload().catch(() => {});
      phase = 'error';
      throw e;
    } finally { preparing = null; }
  })();
  if (onProgress && phase === 'downloading') onProgress(progress ?? 0);
  return preparing;
}

function friendly(e) {
  const m = String(e?.message || e);
  if (/out of memory|allocation|RangeError|Array buffer/i.test(m)) return 'Not enough memory to load the model. Close some tabs or apps and try again.';
  return m;
}

// ---------------------------------------------------------------- generation
let queue = Promise.resolve(); // one generation at a time (detect() can run outside ai.js's queue)
const SPECIAL = /<\|channel>[\s\S]*?(?:<channel\|>|$)|<\|?[a-z_]+\|?>|<\/?(?:eos|bos|pad)>/gi;

// Index just after the first complete top-level JSON object in s (0 if it isn't complete yet).
function jsonEnd(s) {
  let depth = 0, inStr = false, esc = false, started = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') { depth++; started = true; }
    else if (c === '}' || c === ']') { depth--; if (started && depth === 0) return i + 1; }
  }
  return 0;
}

function schemaInstructions(schema) {
  return '\n\nAnswer with only one JSON object (no code fences, no comments, no text before or after) that matches this JSON schema:\n' +
    JSON.stringify(schema) +
    '\nUse exactly these property names. Strings use double quotes; escape quotes and line breaks inside strings.';
}

async function generate({ system, prompt, schema, signal, onChunk, maxNewTokens }) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  busy++;
  keepAlive();
  const run = queue.then(async () => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!model) {
      if (!(await downloaded((await backend()).dtype))) throw new Error('The model isn’t downloaded yet. Open ReWord’s settings and click Download.');
      await prepare();
    }
    lastUse = Date.now();
    const messages = [{ role: 'system', content: system + (schema ? schemaInstructions(schema) : '') }, { role: 'user', content: prompt }];
    let text = tokenizer.apply_chat_template(messages, { add_generation_prompt: true, tokenize: false, enable_thinking: false });
    const prefill = schema ? '{' : '';
    text += prefill;
    const inputs = tokenizer(text, { add_special_tokens: false });
    const nIn = inputs.input_ids.dims.at(-1);
    const stop = new T.InterruptableStoppingCriteria();
    const onAbort = () => stop.interrupt();
    signal?.addEventListener('abort', onAbort);
    let out = '', nOut = 0, tFirst = 0;
    const t0 = performance.now();
    const clean = s => s.replace(SPECIAL, '');
    const streamer = new T.TextStreamer(tokenizer, {
      skip_prompt: true,
      skip_special_tokens: false,
      token_callback_function: () => { nOut++; if (nOut === 1) tFirst = performance.now(); },
      callback_function: piece => {
        out += piece;
        if (onChunk && !schema) onChunk(clean(out).replace(/^\s+/, ''));
        // a JSON answer is done once its object closes; stop there (every token costs time)
        if (schema && jsonEnd(prefill + out) > 0) stop.interrupt();
      },
    });
    const budget = maxNewTokens ?? Math.min(2048, Math.max(256, Math.round(nIn * 1.5) + 200));
    try {
      await model.generate({
        ...inputs,
        max_new_tokens: budget,
        do_sample: false,
        repetition_penalty: 1.0,
        streamer,
        stopping_criteria: [stop],
      });
    } finally {
      signal?.removeEventListener('abort', onAbort);
      lastUse = Date.now();
    }
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const t1 = performance.now();
    stats.last = { inputTokens: nIn, outputTokens: nOut, ms: Math.round(t1 - t0), prefillMs: Math.round((tFirst || t1) - t0), tokPerSec: nOut > 1 ? +((nOut - 1) / ((t1 - tFirst) / 1000)).toFixed(1) : 0 };
    let result = clean(out).trim();
    if (schema) {
      result = prefill + result.replace(/^```(?:json)?\s*|```\s*$/g, '');
      const end = jsonEnd(result);
      if (end > 0) result = result.slice(0, end);
    }
    stats.last.raw = result.slice(0, 600);
    return result;
  });
  queue = run.catch(() => {});
  try { return await run; } finally { busy--; lastUse = Date.now(); }
}

// ---------------------------------------------------------------- language detection
// Firefox's own detector (CLD2, browser.i18n.detectLanguage) is instant; the model is asked
// only when it isn't sure (short texts).
async function detect(text) {
  try {
    const r = await api.i18n.detectLanguage(text);
    const best = r?.languages?.[0];
    if (best && best.language !== 'und' && (r.isReliable || (best.percentage >= 90 && text.length >= 40))) {
      return r.languages.map(l => ({ lang: l.language, confidence: l.percentage / 100 }));
    }
  } catch {}
  if (!model && !(await downloaded((await backend()).dtype).catch(() => false))) return [];
  const out = await generate({
    system: 'Identify the language of the text. Answer with its ISO 639-1 code only.',
    prompt: text.slice(0, 400),
    schema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
    maxNewTokens: 16,
  });
  try {
    const code = String(JSON.parse(out.match(/\{[\s\S]*\}/)?.[0] || out).code || '').toLowerCase().trim();
    return /^[a-z]{2,3}(-[a-z]{2,4})?$/.test(code) ? [{ lang: code, confidence: 0.9 }] : [];
  } catch { return []; }
}

// ---------------------------------------------------------------- the engine
export default {
  id: 'gemma',
  name: 'Gemma',
  // Characters per request. Gemma 4 has a long context window, but every token of input costs
  // prefill time on a laptop GPU, so ai.js sends paragraphs in groups of this size.
  maxChars: 4000,
  streaming: true,

  async status() {
    if (model) return { state: 'ready' };
    if (phase === 'downloading') return { state: 'downloading', progress: progress ?? 0 };
    if (phase === 'loading') return { state: 'loading' };
    const b = await backend();
    if (b.device !== 'webgpu') {
      return { state: 'unavailable', message: NO_WEBGPU };
    }
    if (phase === 'error') return { state: 'error', message: lastError, size: `${gb(totalBytes(b.dtype))}, once` };
    // Downloaded but not in memory (e.g. after Firefox suspended the background): requests
    // load it on demand, which takes a few seconds.
    if (await downloaded(b.dtype).catch(() => false)) return { state: 'ready', loaded: false };
    const st = { state: 'downloadable', size: `${gb(totalBytes(b.dtype))}, once` };
    // a partly downloaded model continues where it stopped
    const have = await storedKeys().catch(() => new Set());
    if (have.size) {
      let n = 0;
      for (const [f, size] of Object.entries(filesFor(b.dtype))) for (let i = 0; i < parts(size); i++) if (have.has(partKey(f, i))) n += Math.min(CHUNK, size - i * CHUNK);
      st.progress = n / totalBytes(b.dtype);
    }
    return st;
  },

  prepare,
  generate,
  detect,

  // Deletes the downloaded model (and stops a download in progress).
  async remove() {
    downloadAbort?.abort();
    await preparing?.catch(() => {});
    await queue.catch(() => {});
    await unload();
    phase = 'idle'; progress = null; lastError = '';
    const d = await dbPromise?.catch(() => null);
    d?.close(); dbPromise = null;
    await new Promise((res, rej) => {
      const r = indexedDB.deleteDatabase(DB_NAME);
      r.onsuccess = res; r.onerror = () => rej(r.error); r.onblocked = res;
    });
  },

  // Frees the memory now (the model stays downloaded).
  unload,
  stats,
};
