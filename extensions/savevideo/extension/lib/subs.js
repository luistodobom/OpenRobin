// Subtitles: merge segmented WebVTT (HLS subtitle renditions) into one file, and convert to SRT.

const TIME = /(?:(\d+):)?(\d{2}):(\d{2})[.,](\d{3})/;
function toSec(s) { const m = TIME.exec(s); if (!m) return 0; return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000; }
function fmt(t, sep) {
  t = Math.max(0, t);
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, s = Math.floor(ms / 1000) % 60, f = ms % 1000;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(f).padStart(3, '0')}`;
}

/** Parse one WebVTT (or SRT) document → { cues: [{ start, end, settings, text }], map: { mpegts, local } | null } */
export function parseVTT(text) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  const cues = [];
  let map = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('X-TIMESTAMP-MAP=')) {
      const mp = /MPEGTS:(\d+)/.exec(l), lc = /LOCAL:([\d:.]+)/.exec(l);
      map = { mpegts: mp ? Number(mp[1]) : 0, local: lc ? toSec(lc[1]) : 0 };
      continue;
    }
    if (!l.includes('-->')) continue;
    const [a, rest] = l.split('-->');
    const b = rest.trim().split(/\s+/);
    const text = [];
    for (i++; i < lines.length && lines[i].trim() !== ''; i++) text.push(lines[i]);
    cues.push({ start: toSec(a.trim()), end: toSec(b[0]), settings: b.slice(1).join(' '), text: text.join('\n') });
  }
  return { cues, map };
}

/**
 * Merge VTT segments into one cue list. `zero` is the 90 kHz timestamp of the video's first frame
 * when known (cues are shifted so they line up with the saved video); otherwise the first
 * segment's X-TIMESTAMP-MAP is used as the origin.
 */
export function mergeVTT(docs, zero = null) {
  const out = [], seen = new Set();
  let origin = zero;
  for (const d of docs) {
    const { cues, map } = parseVTT(d);
    let shift = 0;
    if (map) {
      if (origin == null) origin = map.mpegts - map.local * 90000;
      shift = (map.mpegts - origin) / 90000 - map.local;
    } else if (zero != null && origin == null) origin = zero;
    for (const c of cues) {
      const cue = { ...c, start: c.start + shift, end: c.end + shift };
      const key = `${cue.start.toFixed(3)}|${cue.end.toFixed(3)}|${cue.text}`;
      if (seen.has(key)) continue; // cues spanning segment boundaries are repeated
      seen.add(key); out.push(cue);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export function toVTT(cues) {
  return 'WEBVTT\n\n' + cues.map(c => `${fmt(c.start, '.')} --> ${fmt(c.end, '.')}${c.settings ? ' ' + c.settings : ''}\n${c.text}`).join('\n\n') + '\n';
}
export function toSRT(cues) {
  const strip = t => t.replace(/<\/?(?:c|v|lang|ruby|rt)(?:[.\s][^>]*)?>/g, '').replace(/<(\d{2}:)?\d{2}:\d{2}\.\d{3}>/g, '');
  return cues.map((c, i) => `${i + 1}\n${fmt(c.start, ',')} --> ${fmt(c.end, ',')}\n${strip(c.text)}`).join('\n\n') + '\n';
}
