// MPEG-DASH manifest (.mpd) parser. Has its own tiny XML parser because service workers
// have no DOMParser. Supports SegmentTemplate ($Number$ / $Time$ with SegmentTimeline),
// SegmentList and SegmentBase / single-file representations, several Periods and BaseURL
// nesting. Returns representations with fully expanded segment URL lists.

// ---------------------------------------------------------------- tiny XML parser
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = s => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === '#'
  ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
  : ENT[e] ?? m);

export function parseXML(text) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/\s*([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m; (m = re.exec(text));) {
    const top = stack[stack.length - 1];
    if (m[1] != null) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const el = { name: m[3].replace(/^.*:/, ''), attrs: {}, children: [], text: '' };
      for (const a of m[4].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attrs[a[1].replace(/^.*:/, '')] = unescape(a[2] ?? a[3]);
      top.children.push(el);
      if (!m[5]) stack.push(el);
    } else if (m[6]) top.text += unescape(m[6]);
  }
  return root;
}
const kids = (el, name) => el ? el.children.filter(c => c.name === name) : [];
const kid = (el, name) => el?.children.find(c => c.name === name) || null;

// ---------------------------------------------------------------- helpers
export function parseDuration(s) {
  if (!s) return 0;
  const m = /^-?P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s.trim());
  if (!m) return 0;
  const [, y, mo, d, h, mi, se] = m.map(x => Number(x) || 0);
  return y * 31536000 + mo * 2592000 + d * 86400 + h * 3600 + mi * 60 + se;
}
function resolveBase(base, el) {
  const b = kid(el, 'BaseURL');
  return b && b.text.trim() ? new URL(b.text.trim(), base).href : base;
}
function fillTemplate(t, vars) {
  return t.replace(/\$(\w*)(?:%0(\d+)d)?\$/g, (m, name, width) => {
    if (name === '') return '$';
    const v = vars[name];
    if (v == null) return m;
    return width ? String(v).padStart(Number(width), '0') : String(v);
  });
}
function parseRange(r) {
  if (!r) return null;
  const [a, b] = r.split('-').map(Number);
  return { start: a, len: b - a + 1 };
}
// Attributes inherit: Representation → AdaptationSet → Period.
function merged(name, ...els) {
  const parts = els.map(e => kid(e, name)).filter(Boolean);
  if (!parts.length) return null;
  const out = { name, attrs: {}, children: [] };
  for (const p of [...parts].reverse()) Object.assign(out.attrs, p.attrs); // the most specific wins
  // Child elements (SegmentTimeline, Initialization, SegmentURL…) come from the most specific level that has them.
  for (const n of new Set(parts.flatMap(p => p.children.map(c => c.name)))) {
    const src = parts.find(p => p.children.some(c => c.name === n));
    out.children.push(...src.children.filter(c => c.name === n));
  }
  return out;
}

function expandSegments(rep, set, period, base, periodDur) {
  const vars = { RepresentationID: rep.attrs.id, Bandwidth: rep.attrs.bandwidth };
  const tmpl = merged('SegmentTemplate', rep, set, period);
  if (tmpl) {
    const a = tmpl.attrs;
    const ts = Number(a.timescale) || 1;
    const start = a.startNumber != null ? Number(a.startNumber) : 1;
    const pto = Number(a.presentationTimeOffset) || 0;
    const init = a.initialization ? { url: new URL(fillTemplate(a.initialization, vars), base).href } : null;
    const segs = [];
    const tl = kid(tmpl, 'SegmentTimeline');
    if (tl) {
      let t = 0, n = start;
      const S = kids(tl, 'S');
      S.forEach((s, i) => {
        if (s.attrs.t != null) t = Number(s.attrs.t);
        const d = Number(s.attrs.d);
        let r = Number(s.attrs.r || 0);
        if (r < 0) {
          const end = S[i + 1]?.attrs.t != null ? Number(S[i + 1].attrs.t) : pto + periodDur * ts;
          r = Math.max(0, Math.ceil((end - t) / d) - 1);
        }
        for (let k = 0; k <= r; k++) {
          segs.push({ url: new URL(fillTemplate(a.media, { ...vars, Time: t, Number: n }), base).href, duration: d / ts });
          t += d; n++;
        }
      });
    } else if (a.duration) {
      const d = Number(a.duration) / ts;
      const count = Math.max(1, Math.ceil(periodDur / d - 1e-6));
      for (let k = 0; k < count; k++) segs.push({ url: new URL(fillTemplate(a.media, { ...vars, Number: start + k, Time: k * Number(a.duration) }), base).href, duration: d });
    }
    return { init, segments: segs };
  }
  const list = merged('SegmentList', rep, set, period);
  if (list) {
    const ts = Number(list.attrs.timescale) || 1;
    const d = Number(list.attrs.duration || 0) / ts;
    const ini = kid(list, 'Initialization');
    const init = ini ? { url: new URL(ini.attrs.sourceURL || '', base).href, range: parseRange(ini.attrs.range) } : null;
    const segments = kids(list, 'SegmentURL').map(s => ({ url: new URL(s.attrs.media || '', base).href, range: parseRange(s.attrs.mediaRange), duration: d }));
    return { init, segments };
  }
  // SegmentBase or plain BaseURL: one self-initialising file (init + all fragments).
  return { init: null, segments: [{ url: base, duration: periodDur, whole: true }] };
}

function kindOf(set, rep) {
  const ct = set.attrs.contentType || '';
  const mime = rep.attrs.mimeType || set.attrs.mimeType || '';
  const codecs = rep.attrs.codecs || set.attrs.codecs || '';
  if (ct === 'text' || /^text\/|application\/ttml|application\/mp4/.test(mime) && /stpp|wvtt|ttml|vtt/.test(codecs + mime) || mime.startsWith('text/')) return 'text';
  if (ct === 'image' || mime.startsWith('image/')) return 'image';
  if (ct === 'audio' || mime.startsWith('audio/')) return 'audio';
  if (ct === 'video' || mime.startsWith('video/')) return 'video';
  return 'other';
}

/**
 * MPD → { live, duration, drm, video: [rep], audio: [rep], text: [rep] }.
 * rep: { id, kind, bandwidth, width, height, codecs, lang, label, mime, drm, periods: [{ init, segments }] }
 * Representations of several Periods are joined by (kind, position in quality order).
 */
export function parseMPD(text, url) {
  const doc = parseXML(text);
  const mpd = kid(doc, 'MPD');
  if (!mpd) throw new Error('Not a DASH manifest');
  const live = mpd.attrs.type === 'dynamic';
  const total = parseDuration(mpd.attrs.mediaPresentationDuration);
  const base0 = resolveBase(url, mpd);
  const periods = kids(mpd, 'Period');
  const byKind = { video: [], audio: [], text: [] };
  let drm = false, sum = 0;
  periods.forEach((p, pi) => {
    const pStart = parseDuration(p.attrs.start);
    const next = periods[pi + 1];
    const pDur = parseDuration(p.attrs.duration) || (next?.attrs.start ? parseDuration(next.attrs.start) - pStart : Math.max(0, total - sum));
    sum += pDur;
    const pBase = resolveBase(base0, p);
    const reps = { video: [], audio: [], text: [] };
    for (const set of kids(p, 'AdaptationSet')) {
      const sBase = resolveBase(pBase, set);
      const setDrm = kids(set, 'ContentProtection').length > 0;
      for (const rep of kids(set, 'Representation')) {
        const kind = kindOf(set, rep);
        if (!reps[kind]) continue;
        const rBase = resolveBase(sBase, rep);
        const repDrm = setDrm || kids(rep, 'ContentProtection').length > 0;
        if (repDrm) drm = true;
        const role = kid(set, 'Role')?.attrs.value || '';
        const label = kid(set, 'Label')?.text.trim() || kid(rep, 'Label')?.text.trim() || '';
        reps[kind].push({
          id: rep.attrs.id || `${kind}${reps[kind].length}`, kind,
          bandwidth: Number(rep.attrs.bandwidth) || 0,
          width: Number(rep.attrs.width || set.attrs.width) || 0,
          height: Number(rep.attrs.height || set.attrs.height) || 0,
          codecs: rep.attrs.codecs || set.attrs.codecs || '',
          mime: rep.attrs.mimeType || set.attrs.mimeType || '',
          lang: set.attrs.lang || rep.attrs.lang || '',
          label, role, drm: repDrm,
          part: { ...expandSegments(rep, set, p, rBase, pDur), duration: pDur },
        });
      }
    }
    reps.video.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
    reps.audio.sort((a, b) => b.bandwidth - a.bandwidth);
    for (const k of Object.keys(byKind)) {
      if (pi === 0) { byKind[k] = reps[k].map(r => ({ ...r, periods: [r.part] })); continue; }
      // Join later periods onto the closest match (same language for audio/text, nearest height/bandwidth for video).
      for (const r of byKind[k]) {
        const cand = reps[k].filter(x => k === 'video' || x.lang === r.lang);
        const pool = cand.length ? cand : reps[k];
        if (!pool.length) continue;
        const best = pool.reduce((a, b) => Math.abs(b.height - r.height) + Math.abs(b.bandwidth - r.bandwidth) / 1e6 < Math.abs(a.height - r.height) + Math.abs(a.bandwidth - r.bandwidth) / 1e6 ? b : a);
        r.periods.push(best.part);
        r.drm ||= best.drm;
      }
    }
  });
  for (const k of Object.keys(byKind)) for (const r of byKind[k]) delete r.part;
  return { live, duration: total || sum, drm, ...byKind };
}
