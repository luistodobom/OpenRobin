// Download engine for streams (HLS and DASH): fetches segments in parallel with retries,
// decrypts AES-128, demuxes (MPEG-TS, packed audio, fragmented MP4) and remuxes everything
// into one MP4 (or M4A). Also records live HLS streams until stopped, and saves subtitles.
//
// It runs wherever there is a DOM-capable extension context: Chrome's offscreen document, or an
// extension tab in Firefox and Safari (see host.js). Network access and saving are injected, so
// the same code is exercised by the Node tests (test/media.mjs).
import { parseMedia, parseMaster, segmentIV } from './hls.js';
import { parseMPD } from './dash.js';
import { isMP4, parseInit, parseFragments } from './mp4.js';
import { isTS, isPackedAudio, TSDemuxer, AdtsDemuxer, Unsupported } from './ts.js';
import { MP4Writer } from './muxer.js';
import { mergeVTT, toSRT, toVTT, parseVTT } from './subs.js';

export class Cancelled extends Error { constructor() { super('Cancelled'); this.name = 'Cancelled'; } }
export class UserError extends Error { constructor(m) { super(m); this.name = 'UserError'; } }

/** Stop control: stop('keep') finishes with what is downloaded so far, stop('cancel') discards. */
export class Stopper {
  reason = null;
  #ctrl = new AbortController();
  #wake = new Set();
  get signal() { return this.#ctrl.signal; }
  stop(reason) {
    if (this.reason === 'cancel' || this.reason === reason) return false;
    this.reason = reason;
    this.#ctrl.abort();
    for (const f of [...this.#wake]) f();
    return true;
  }
  sleep(ms) {
    if (this.reason) return Promise.resolve();
    return new Promise(r => { const done = () => { clearTimeout(t); this.#wake.delete(done); r(); }; const t = setTimeout(done, ms); this.#wake.add(done); });
  }
}

class Semaphore {
  constructor(n) { this.n = n; this.q = []; }
  async run(fn) {
    if (this.n <= 0) await new Promise(r => this.q.push(r)); else this.n--;
    try { return await fn(); } finally { const next = this.q.shift(); if (next) next(); else this.n++; }
  }
}

const text = u8 => new TextDecoder().decode(u8);

/** Turn the job's selection into concrete streams with segment lists. */
async function resolveStreams(job, get) {
  const streams = [];
  if (job.kind === 'hls') {
    const add = async (role, url) => {
      const pl = parseMedia(text(await get(url)), url);
      if (pl.drm) throw new UserError('This video is protected (DRM) and can’t be saved.');
      streams.push({ role, url, live: pl.live && job.live !== false, targetDuration: pl.targetDuration || 6, segments: pl.segments.map(s => ({ ...s, init: s.map })) });
    };
    let { video, audio, subs } = job.select;
    // A master URL without a pre-resolved selection (context menu, tests): take the best variant.
    if (!video && !audio && !subs) {
      const t = text(await get(job.url));
      if (/#EXT-X-STREAM-INF/.test(t)) {
        const m = parseMaster(t, job.url);
        const v = m.variants[0];
        video = v.url;
        const grp = m.audios.filter(a => a.group === v.audio && a.url);
        audio = (grp.find(a => a.default) || grp[0])?.url || null;
      } else video = job.url;
    }
    if (video && !job.audioOnly) await add('video', video);
    else if (video && job.audioOnly && !audio) await add('audio-from-video', video);
    if (audio && !job.subtitlesOnly) await add('audio', audio);
    if (subs && (job.subtitlesOnly || job.withSubtitles)) await add('subs', subs);
  } else if (job.kind === 'dash') {
    const mpd = parseMPD(text(await get(job.url)), job.url);
    if (mpd.live) throw new UserError('Live DASH streams can’t be recorded yet.');
    const pick = (list, id) => list.find(r => r.id === id) || null;
    const { video, audio, subs } = job.select;
    const v = video ? pick(mpd.video, video) : (!job.audioOnly && !job.subtitlesOnly ? mpd.video[0] : null);
    const a = audio ? pick(mpd.audio, audio) : (!job.subtitlesOnly ? mpd.audio[0] : null);
    const t = subs ? pick(mpd.text, subs) : null;
    for (const [role, r] of [['video', job.audioOnly || job.subtitlesOnly ? null : v], ['audio', job.subtitlesOnly ? null : a], ['subs', job.subtitlesOnly || job.withSubtitles ? t : null]]) {
      if (!r) continue;
      if (r.drm) throw new UserError('This video is protected (DRM) and can’t be saved.');
      const segments = [];
      let seq = 0;
      for (const p of r.periods) for (const s of p.segments) segments.push({ url: s.url, range: s.range || null, duration: s.duration, seq: seq++, init: p.init, whole: !!s.whole, key: null });
      streams.push({ role, live: false, segments, mime: r.mime, codecs: r.codecs });
    }
  }
  if (!streams.length) throw new UserError('Nothing to download for this choice.');
  return streams;
}

/**
 * Run a stream job.
 *  job: { kind: 'hls'|'dash', url, select: { video, audio, subs }, audioOnly, subtitlesOnly, withSubtitles,
 *         live, convert, concurrency, subtitleFormat, filename }
 *  io:  { fetch(url, { range, signal, onBytes }) → Uint8Array, save(blob, filename), progress(p), stopper }
 */
export async function runJob(job, io) {
  const stopper = io.stopper || new Stopper();
  const sem = new Semaphore(Math.max(1, Math.min(16, job.concurrency || 6)));
  const progress = { done: 0, total: 0, bytes: 0, seconds: 0, live: false, step: 'Starting…' };
  let lastReport = 0;
  const report = (force) => { const now = Date.now(); if (force || now - lastReport > 250) { lastReport = now; io.progress?.({ ...progress }); } };

  async function get(url, range = null, onBytes = null) {
    let err;
    for (let attempt = 0; attempt < 5; attempt++) {
      if (stopper.reason === 'cancel') throw new Cancelled();
      try {
        const u8 = await io.fetch(url, { range, signal: stopper.signal, onBytes });
        return u8;
      } catch (e) {
        err = e;
        if (stopper.reason) throw stopper.reason === 'cancel' ? new Cancelled() : e;
        if (e.status === 404 || e.status === 410) { if (attempt >= 1) break; }
        await stopper.sleep(500 * 2 ** attempt);
      }
    }
    if (err?.status === 403 || err?.status === 404 || err?.status === 410 || err?.status === 401) {
      throw new UserError('The site stopped serving this video (the link may have expired). Reload the page, play the video, and try again.');
    }
    throw new UserError(`Download failed: ${err?.message || err}. Check your connection and try again.`);
  }

  progress.step = 'Reading the stream…'; report(true);
  const streams = await resolveStreams(job, url => get(url));
  const av = streams.filter(s => s.role !== 'subs');
  const subStream = streams.find(s => s.role === 'subs');
  progress.live = av.some(s => s.live);
  progress.total = progress.live ? 0 : streams.reduce((n, s) => n + s.segments.length, 0);
  const files = [];

  // ---------------------------------------------------------------- keys
  const keys = new Map();
  async function decrypt(seg, u8) {
    if (!seg.key) return u8;
    let k = keys.get(seg.key.url);
    if (!k) { k = get(seg.key.url).then(raw => crypto.subtle.importKey('raw', raw, 'AES-CBC', false, ['decrypt'])); keys.set(seg.key.url, k); }
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-CBC', iv: segmentIV(seg) }, await k, u8));
  }

  // ---------------------------------------------------------------- output
  const writer = new MP4Writer();
  let raw = job.convert === false;
  const rawParts = new Map(); // stream → { parts: [], ext }

  // Per-stream demux state.
  function makeState(stream) {
    return { stream, fmt: null, init: null, initKey: null, frag: new Map(), demux: null, tracks: new Map(), zero90k: null };
  }
  const keepKinds = stream => {
    if (stream.role === 'video') return new Set(av.some(s => s.role === 'audio') || job.audioOnly ? ['video'] : ['video', 'audio']);
    return new Set(['audio']);
  };

  function trackFor(st, key, info) {
    if (!st.tracks.has(key)) st.tracks.set(key, writer.addTrack(info));
    return st.tracks.get(key);
  }

  async function processSegment(st, seg, u8) {
    const stream = st.stream;
    if (raw) {
      let r = rawParts.get(stream);
      if (!r) { r = { parts: [], ext: isTS(u8) ? 'ts' : isMP4(u8) || seg.init ? 'mp4' : isPackedAudio(u8) ? 'aac' : 'bin', lastInit: null }; rawParts.set(stream, r); }
      if (seg.init) {
        const k = seg.init.url + JSON.stringify(seg.init.range);
        if (k !== r.lastInit) { r.parts.push(new Blob([await get(seg.init.url, seg.init.range)])); r.lastInit = k; }
      }
      r.parts.push(new Blob([u8]));
      return;
    }
    const want = keepKinds(stream);
    if (seg.init || (seg.whole && isMP4(u8))) {
      // Fragmented MP4 (HLS with EXT-X-MAP, DASH). For a whole-file representation the init is inside.
      const ik = seg.init ? seg.init.url + JSON.stringify(seg.init.range) : 'self';
      if (ik !== st.initKey) {
        const initBytes = seg.init ? await get(seg.init.url, seg.init.range) : u8;
        const init = parseInit(initBytes);
        if (init.protected) throw new UserError('This video is protected (DRM) and can’t be saved.');
        st.init = init; st.initKey = ik; st.fmt = 'fmp4';
      }
      const batches = new Map();
      parseFragments(u8, st.init, st.frag, (id, s) => {
        const t = st.init.tracks.get(id);
        if (!want.has(t.kind)) return;
        if (!batches.has(id)) batches.set(id, []);
        batches.get(id).push(s);
      });
      for (const [id, samples] of batches) {
        const t = st.init.tracks.get(id);
        writer.addSamples(trackFor(st, `${t.kind}:${t.codec}`, { kind: t.kind, timescale: t.timescale, stsd: t.stsd, width: t.width, height: t.height, lang: t.lang, editOffset: t.editOffset }), samples);
      }
      return;
    }
    if (!st.demux) {
      if (isTS(u8)) { st.demux = new TSDemuxer({ wantVideo: want.has('video'), wantAudio: want.has('audio') }); st.fmt = 'ts'; }
      else if (isPackedAudio(u8)) { st.demux = new AdtsDemuxer(); st.fmt = 'aac'; }
      else if (isMP4(u8)) throw new Unsupported('mp4 without init');
      else throw new Unsupported('unknown segment format');
    }
    st.demux.push(u8);
    drainDemux(st);
  }
  function drainDemux(st, final = false) {
    if (final) st.demux.flush();
    for (const kind of ['video', 'audio']) {
      const tr = st.demux[kind];
      if (!tr || !tr.samples.length || !tr.stsd) continue;
      const samples = tr.samples.splice(0);
      writer.addSamples(trackFor(st, kind, { kind, timescale: tr.timescale, stsd: tr.stsd, width: tr.width || 0, height: tr.height || 0, lang: 'und' }), samples);
    }
  }

  // ---------------------------------------------------------------- one stream, in order
  async function runStream(stream) {
    const st = makeState(stream);
    const window = Math.max(4, (job.concurrency || 6) * 3);
    const pending = new Map();
    const segs = stream.segments;
    let i = 0, idleSince = Date.now();
    // Live: start near the live edge (like a player), then keep refreshing the playlist.
    if (stream.live) segs.splice(0, Math.max(0, segs.length - 3));
    let lastSeq = segs.length ? segs[segs.length - 1].seq : -1;
    let refreshing = null, ended = !stream.live;

    const startFetch = k => {
      const seg = segs[k];
      const p = sem.run(async () => {
        let counted = 0;
        const u8 = await get(seg.url, seg.range, n => { progress.bytes += n - counted; counted = n; report(); });
        progress.bytes += u8.length - counted;
        return decrypt(seg, u8);
      });
      p.catch(() => {});
      pending.set(k, p);
    };
    async function refresh() {
      const pl = parseMedia(text(await get(stream.url)), stream.url);
      const fresh = pl.segments.filter(s => s.seq > lastSeq).map(s => ({ ...s, init: s.map }));
      if (fresh.length) { segs.push(...fresh); lastSeq = fresh[fresh.length - 1].seq; idleSince = Date.now(); }
      if (!pl.live) ended = true;
    }

    while (true) {
      if (stopper.reason === 'cancel') throw new Cancelled();
      if (stopper.reason === 'keep') break;
      if (i >= segs.length) {
        if (ended) break;
        // Live: no-progress exit if the stream stops publishing for a while.
        if (Date.now() - idleSince > Math.max(60000, stream.targetDuration * 6000)) break;
        refreshing ||= refresh().finally(() => { refreshing = null; });
        await refreshing.catch(e => { if (e instanceof Cancelled) throw e; });
        if (i >= segs.length) await stopper.sleep(Math.max(1000, stream.targetDuration * 500));
        continue;
      }
      for (let k = i; k < Math.min(segs.length, i + window); k++) if (!pending.has(k)) startFetch(k);
      let u8;
      try { u8 = await pending.get(i); }
      catch (e) { if (stopper.reason === 'keep') break; throw e; }
      pending.delete(i);
      try { await processSegment(st, segs[i], u8); }
      catch (e) {
        if (e instanceof Unsupported && !raw && i === 0 && files.length === 0 && writer.sampleCount === 0) {
          // A codec we can't put in MP4 (HEVC/AC-3/MP3 in TS…): save the original stream format instead.
          raw = true;
          await processSegment(st, segs[i], u8);
        } else throw e;
      }
      progress.done++;
      progress.seconds += segs[i].duration || 0;
      progress.step = stream.live ? 'Recording…' : 'Downloading…';
      segs[i] = null; // free memory
      i++;
      report();
    }
    for (const p of pending.values()) p.catch(() => {});
    if (!raw && st.demux) drainDemux(st, true);
    return st;
  }

  // ---------------------------------------------------------------- subtitles
  async function runSubs(stream) {
    const docs = [];
    for (const seg of stream.segments) {
      if (stopper.reason) break;
      docs.push(text(await sem.run(() => get(seg.url, seg.range))));
      progress.done++; report();
    }
    let cues = docs.length === 1 && !/X-TIMESTAMP-MAP/.test(docs[0]) ? parseVTT(docs[0]).cues : mergeVTT(docs, job.zero90k ?? null);
    if (!cues.length && docs.length) {
      // Not WebVTT (TTML, …): keep the original file.
      files.push(await io.save(new Blob(docs), `${job.filename}.${/<tt[\s>]/.test(docs[0]) ? 'ttml' : 'txt'}`));
      return;
    }
    const srt = (job.subtitleFormat || 'srt') === 'srt';
    const lang = job.subtitleLang ? `.${job.subtitleLang}` : '';
    files.push(await io.save(new Blob([srt ? toSRT(cues) : toVTT(cues)], { type: 'text/plain' }), `${job.filename}${lang}.${srt ? 'srt' : 'vtt'}`));
  }

  // Run audio/video streams concurrently (sharing the connection pool), then subtitles.
  if (av.length) {
    progress.step = progress.live ? 'Recording…' : 'Downloading…'; report(true);
    await Promise.all(av.map(runStream));
    if (stopper.reason === 'cancel') throw new Cancelled();
    progress.step = 'Saving…'; report(true);
    if (raw) {
      for (const s of av) {
        const r = rawParts.get(s);
        if (!r) continue;
        const suffix = av.length > 1 && s.role === 'audio' ? '.audio' : '';
        files.push(await io.save(new Blob(r.parts), `${job.filename}${suffix}.${r.ext}`));
      }
    } else {
      const audioOnly = writer.tracks.every(t => t.kind === 'audio');
      const blob = writer.finish({ audioOnly });
      files.push(await io.save(blob, `${job.filename}.${audioOnly ? 'm4a' : 'mp4'}`));
    }
  }
  if (subStream && stopper.reason !== 'cancel') await runSubs(subStream);
  if (!files.length) throw new UserError('Nothing was downloaded.');
  progress.step = 'Done'; report(true);
  return { files, seconds: progress.seconds, bytes: progress.bytes };
}
