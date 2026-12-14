// Safari: Apple Intelligence's on-device model (Foundation Models framework, macOS 26+).
//
// A web extension can't load the model itself, so every request goes to ReWord's own app
// extension: runtime.sendNativeMessage → SafariWebExtensionHandler.swift → ReWordModel.swift.
// Messages are { op, ... } and replies { ok: true, result } or { ok: false, error, code }.
//   status                        → { available, state, reason?, contextSize, languages }
//   generate { system, prompt, schema? } → string (JSON text with schema, via guided generation)
//   detect { text }               → [{ lang, confidence }]      (NaturalLanguage)
//   canTranslate { from, to }     → 'yes' | 'download' | 'no'   (Translation framework)
//   translate { texts, from, to } → string[]
// macOS downloads and updates the model itself, so there is nothing for ReWord to download.

const APP_ID = 'io.github.luistodobom.ReWord'; // Safari ignores it and talks to our own app extension

// Friendly messages for the native error codes. The words avoid "unavailable" on purpose:
// content/core.js replaces such messages with a generic one.
const MESSAGES = {
  appleIntelligenceNotEnabled: 'Apple Intelligence is turned off. Turn it on in System Settings → Apple Intelligence & Siri, then try again.',
  deviceNotEligible: 'This Mac can’t run Apple Intelligence. It needs a Mac with Apple silicon and macOS 26 or later.',
  modelNotReady: 'macOS is still downloading the Apple Intelligence model. Try again in a few minutes.',
  rateLimited: 'macOS is limiting how often Safari extensions can use Apple Intelligence. Try again in a moment.',
  busy: 'Apple Intelligence is busy with another request. Try again in a moment.',
  contextTooLong: 'That text is too long for Apple Intelligence (its context window is about 4,000 tokens). Try a shorter part.',
  guardrail: 'Apple Intelligence declined to work on this text because of its safety guardrails.',
  refusal: 'Apple Intelligence declined to answer this request.',
  unsupportedLanguage: 'Apple Intelligence doesn’t support this language yet.',
  decodingFailure: 'The model returned an unexpected answer.',
  translationNotInstalled: 'The translation languages aren’t installed. Add them in System Settings → General → Language & Region → Translation Languages.',
  tooLarge: 'That request is too large to send to Apple Intelligence. Try a shorter part.',
  noHandler: 'ReWord’s Mac app is missing or out of date. Reinstall ReWord and open it once.',
};

export class AppleIntelligenceError extends Error {
  constructor(code, detail) {
    super(MESSAGES[code] || detail || 'Apple Intelligence couldn’t finish this request.');
    this.name = code === 'rateLimited' || code === 'busy' ? 'RateLimitError' : code === 'contextTooLong' ? 'QuotaExceededError' : 'AppleIntelligenceError';
    this.code = code;
    if (detail) this.detail = detail;
  }
}

// Calls the native handler, whichever calling style this Safari's runtime offers.
function send(message) {
  const b = globalThis.browser?.runtime;
  const c = globalThis.chrome?.runtime;
  return new Promise((resolve, reject) => {
    try {
      if (b?.sendNativeMessage) {
        Promise.resolve(b.sendNativeMessage(APP_ID, message)).then(resolve, reject);
      } else if (c?.sendNativeMessage) {
        const p = c.sendNativeMessage(APP_ID, message, reply => {
          const err = c.lastError;
          if (err) reject(new Error(err.message)); else resolve(reply);
        });
        if (p?.then) p.then(resolve, reject);
      } else {
        reject(new AppleIntelligenceError('noHandler', 'runtime.sendNativeMessage is missing (nativeMessaging permission?)'));
      }
    } catch (e) { reject(e); }
  });
}

async function call(op, args = {}, signal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  let reply;
  try {
    const p = send({ op, ...args });
    // The native side can't be interrupted, but the caller can stop waiting for it.
    reply = await (signal ? Promise.race([p, new Promise((_, rej) => signal.addEventListener('abort', () => rej(new DOMException('Cancelled', 'AbortError')), { once: true }))]) : p);
  } catch (e) {
    if (e?.name === 'AbortError' || e instanceof AppleIntelligenceError) throw e;
    throw new AppleIntelligenceError('noHandler', e?.message || String(e));
  }
  if (!reply || typeof reply !== 'object') throw new AppleIntelligenceError('noHandler', 'empty reply from the app extension');
  if (!reply.ok) throw new AppleIntelligenceError(reply.code, reply.error);
  return reply.result;
}

let lastStatus = null; // { at, value }

export default {
  id: 'apple',
  name: 'Apple Intelligence',
  // The model's context window is 4,096 tokens, shared by instructions, input and answer.
  // Proofreading answers are as long as the input, so ~2,400 characters (~600 English tokens)
  // in and the same out leaves room for the instructions.
  maxChars: 2400,
  streaming: false,

  async status() {
    let s;
    try { s = await call('status'); } catch (e) {
      return { state: 'unavailable', message: e.message };
    }
    lastStatus = { at: Date.now(), value: s };
    if (s.available) return { state: 'ready' };
    if (s.reason === 'modelNotReady') return { state: 'loading', message: MESSAGES.modelNotReady };
    return { state: 'unavailable', message: MESSAGES[s.reason] || MESSAGES.appleIntelligenceNotEnabled };
  },

  // macOS manages the model; just wait (up to ~2 minutes) while it finishes getting ready.
  async prepare(onProgress) {
    for (let i = 0; i < 60; i++) {
      const s = await this.status();
      if (s.state === 'ready') { onProgress?.(1); return; }
      if (s.state === 'unavailable') throw new AppleIntelligenceError(lastStatus?.value?.reason || 'appleIntelligenceNotEnabled', s.message);
      await new Promise(r => setTimeout(r, 2000));
    }
    throw new AppleIntelligenceError('modelNotReady');
  },

  async generate({ system, prompt, schema, signal }) {
    return call('generate', schema ? { system, prompt, schema } : { system, prompt }, signal);
  },

  // ---- translation: Apple's Translation framework, with the language packs from System Settings ----
  async canTranslate(from, to) {
    try { return await call('canTranslate', { from, to }); } catch { return 'no'; }
  },
  // Language packs can only be installed by the user (System Settings) or from ReWord's app.
  async prepareTranslation(from, to) {
    if ((await this.canTranslate(from, to)) !== 'yes') throw new AppleIntelligenceError('translationNotInstalled');
  },
  async translate(texts, from, to, { signal } = {}) {
    // Keep each message well under Safari's ~1 MB limit.
    const out = [];
    let batch = [], size = 0;
    const flush = async () => {
      if (!batch.length) return;
      out.push(...await call('translate', { texts: batch, from, to }, signal));
      batch = []; size = 0;
    };
    for (const t of texts) {
      if (batch.length && (size + t.length > 100_000 || batch.length >= 200)) await flush();
      batch.push(t); size += t.length;
    }
    await flush();
    return out;
  },

  async detect(text) {
    return call('detect', { text: text.slice(0, 1000) });
  },
};
