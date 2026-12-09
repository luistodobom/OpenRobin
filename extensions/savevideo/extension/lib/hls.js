// HLS (HTTP Live Streaming) playlist parser: master playlists (variants and alternative
// renditions) and media playlists (segments, keys, init sections, byte ranges, live/VOD).
// Pure functions, used by the background (detection) and the download engine.

const attrRe = /([A-Z0-9-]+)=("[^"]*"|[^,]*)/g;
function attrs(s) {
  const o = {};
  for (const m of s.matchAll(attrRe)) o[m[1]] = m[2].startsWith('"') ? m[2].slice(1, -1) : m[2];
  return o;
}
const abs = (u, base) => { try { return new URL(u, base).href; } catch { return u; } };

export function isPlaylistText(text) { return /^\s*#EXTM3U/.test(text); }
export function isMaster(text) { return /#EXT-X-STREAM-INF/.test(text); }

/**
 * Master playlist → { variants, audios, subs, drm }.
 * variants: [{ url, bandwidth, width, height, codecs, audio, subs, frameRate }] sorted best first.
 */
export function parseMaster(text, base) {
  const lines = text.split(/\r?\n/).map(l => l.trim());
  const variants = [], audios = [], subs = [];
  let drm = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('#EXT-X-STREAM-INF:')) {
      const a = attrs(l.slice(18));
      let j = i + 1; while (j < lines.length && (!lines[j] || lines[j].startsWith('#'))) j++;
      if (j >= lines.length) break;
      const [w, h] = (a.RESOLUTION || '').split('x').map(Number);
      variants.push({
        url: abs(lines[j], base), bandwidth: Number(a['AVERAGE-BANDWIDTH'] || a.BANDWIDTH) || 0,
        width: w || 0, height: h || 0, codecs: a.CODECS || '', audio: a.AUDIO || null, subs: a.SUBTITLES || null,
        frameRate: Number(a['FRAME-RATE']) || 0,
      });
      i = j;
    } else if (l.startsWith('#EXT-X-MEDIA:')) {
      const a = attrs(l.slice(13));
      const m = { type: a.TYPE, group: a['GROUP-ID'], name: a.NAME || a.LANGUAGE || '', lang: a.LANGUAGE || '', default: a.DEFAULT === 'YES', url: a.URI ? abs(a.URI, base) : null, channels: a.CHANNELS || '' };
      if (a.TYPE === 'AUDIO') audios.push(m);
      else if (a.TYPE === 'SUBTITLES' && m.url) subs.push(m);
    } else if (l.startsWith('#EXT-X-SESSION-KEY:')) {
      const a = attrs(l.slice(19));
      if (keyIsDrm(a)) drm = true;
    }
  }
  // Best first: resolution, then bandwidth. Drop I-frame-only and exact duplicates (same URL).
  const seen = new Set();
  const uniq = variants.filter(v => !seen.has(v.url) && seen.add(v.url));
  uniq.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));
  return { variants: uniq, audios, subs, drm };
}

function keyIsDrm(a) {
  const method = a.METHOD || 'NONE';
  if (method === 'NONE') return false;
  if (method !== 'AES-128') return true; // SAMPLE-AES, SAMPLE-AES-CTR (FairPlay, Widevine, PlayReady)
  return !!a.KEYFORMAT && a.KEYFORMAT !== 'identity';
}

/**
 * Media playlist → { segments, targetDuration, mediaSequence, live, duration, drm, hasMap }.
 * segments: [{ url, duration, seq, range: {start,len}|null, key: {method,url,iv}|null, map: {url,range}|null, discontinuity }]
 */
export function parseMedia(text, base) {
  const lines = text.split(/\r?\n/).map(l => l.trim());
  const segments = [];
  let targetDuration = 0, mediaSequence = 0, endList = false, type = '', drm = false;
  let dur = 0, key = null, map = null, range = null, disc = false, nextOffset = 0, lastRangeUrl = null;
  for (const l of lines) {
    if (!l) continue;
    if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
    else if (l.startsWith('#EXT-X-TARGETDURATION:')) targetDuration = Number(l.slice(22)) || 0;
    else if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) mediaSequence = Number(l.slice(22)) || 0;
    else if (l.startsWith('#EXT-X-ENDLIST')) endList = true;
    else if (l.startsWith('#EXT-X-PLAYLIST-TYPE:')) type = l.slice(21);
    else if (l.startsWith('#EXT-X-DISCONTINUITY') && !l.startsWith('#EXT-X-DISCONTINUITY-SEQUENCE')) disc = true;
    else if (l.startsWith('#EXT-X-BYTERANGE:')) {
      const [n, o] = l.slice(17).split('@');
      range = { len: Number(n), start: o != null ? Number(o) : null };
    } else if (l.startsWith('#EXT-X-KEY:')) {
      const a = attrs(l.slice(11));
      if (keyIsDrm(a)) { drm = true; key = null; }
      else key = a.METHOD === 'AES-128' ? { method: 'AES-128', url: abs(a.URI, base), iv: a.IV || null } : null;
    } else if (l.startsWith('#EXT-X-MAP:')) {
      const a = attrs(l.slice(11));
      let r = null;
      if (a.BYTERANGE) { const [n, o] = a.BYTERANGE.split('@'); r = { len: Number(n), start: Number(o || 0) }; }
      map = { url: abs(a.URI, base), range: r };
    } else if (!l.startsWith('#')) {
      const url = abs(l, base);
      if (range && range.start == null) range.start = lastRangeUrl === url ? nextOffset : 0;
      if (range) { nextOffset = range.start + range.len; lastRangeUrl = url; }
      segments.push({ url, duration: dur, seq: mediaSequence + segments.length, range, key, map, discontinuity: disc });
      dur = 0; range = null; disc = false;
    }
  }
  const live = !endList && type !== 'VOD';
  return {
    segments, targetDuration, mediaSequence, live, drm, hasMap: segments.some(s => s.map),
    duration: segments.reduce((t, s) => t + s.duration, 0),
  };
}

/** IV for AES-128 segments: explicit hex IV, or the media sequence number as a 128-bit big-endian integer. */
export function segmentIV(seg) {
  const iv = new Uint8Array(16);
  if (seg.key?.iv) {
    const hex = seg.key.iv.replace(/^0x/i, '').padStart(32, '0');
    for (let i = 0; i < 16; i++) iv[i] = parseInt(hex.substr(i * 2, 2), 16);
  } else {
    let n = seg.seq;
    for (let i = 15; i >= 0 && n > 0; i--) { iv[i] = n & 0xff; n = Math.floor(n / 256); }
  }
  return iv;
}
