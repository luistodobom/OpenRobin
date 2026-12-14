// Plain-text formats: .txt, Markdown, SRT and WebVTT subtitles, CSV/TSV. The structure (code
// blocks, link targets, timings, cell boundaries) is kept exactly; only the prose is translated.
import { Batcher, segText, applySegment, hasLetters, outName, checkAbort, toText } from './common.js';

// Splits a line into runs: fixed runs (markup, URLs, code) are kept verbatim; the free runs are
// the sentence that gets translated and redistributed.
function runs(line, fixedRe) {
  const out = [];
  let last = 0;
  for (const m of line.matchAll(fixedRe)) {
    if (m.index > last) out.push({ textContent: line.slice(last, m.index) });
    if (m[0]) out.push({ textContent: m[0], fixed: true });
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push({ textContent: line.slice(last) });
  return out;
}
const free = rs => rs.filter(r => !r.fixed);
const join = rs => rs.map(r => r.textContent).join('');

function finish(text, { name, to, ext, mime }, stats) {
  return { blob: new Blob([text], { type: mime }), name: outName(name || `document.${ext}`, to, ext), stats };
}

async function run(b, signal) {
  if (!b.size) throw new Error('There’s no text to translate in this document.');
  const stats = { segments: b.size, chars: b.chars };
  await b.run();
  checkAbort(signal);
  return stats;
}

const eolOf = s => (s.includes('\r\n') ? '\r\n' : '\n');

// --------------------------------------------------------------------------------- TXT
// "  - item" → ["  - ", "item"]: indentation and list markers are not translated
const splitMarker = l => { const m = /^\s*(?:(?:[-*•–]|\d{1,3}[.)])\s+)?/.exec(l)[0]; return [m, l.slice(m.length)]; };
// Paragraphs are separated by blank lines. Hard-wrapped prose is joined before translating;
// lists and short lines are translated line by line.
export async function translateTxt(input, opts) {
  const { translate, mode = 'replace', onProgress, signal } = opts;
  const src = await toText(input);
  const eol = eolOf(src);
  const lines = src.split(/\r?\n/);
  const blocks = []; // { lines: [..], joined: bool } | { blank: line }
  let cur = null;
  for (const l of lines) {
    if (!l.trim()) { cur = null; blocks.push({ blank: l }); continue; }
    if (!cur) { cur = { lines: [] }; blocks.push(cur); }
    cur.lines.push(l);
  }
  for (const bl of blocks) {
    if (!bl.lines) continue;
    const ls = bl.lines;
    // wrapped prose: several lines, the non-last ones long and not looking like list items
    bl.joined = ls.length > 1 && ls.slice(0, -1).every(l => l.trim().length >= 40) && !ls.some(l => /^\s*([-*•]|\d+[.)])\s/.test(l));
    bl.units = bl.joined ? [ls.map(l => l.trim()).join(' ')] : ls;
  }
  const b = new Batcher({ translate, signal, onProgress });
  blocks.forEach(bl => bl.units?.forEach(u => b.add(bl.joined ? u : splitMarker(u)[1])));
  const stats = await run(b, signal);
  const out = [];
  for (const bl of blocks) {
    if (!bl.lines) { out.push(bl.blank); continue; }
    const tr = bl.units.map(u => {
      if (bl.joined) return b.get(u);
      const [pre, rest] = splitMarker(u);
      return pre + b.get(rest).trimStart();
    });
    if (mode === 'bilingual') out.push(...bl.lines, ...tr);
    else out.push(...tr);
  }
  return finish(out.join(eol), { ...opts, ext: (/\.(\w+)$/.exec(opts.name || '')?.[1] || 'txt').toLowerCase(), mime: 'text/plain' }, stats);
}

// ---------------------------------------------------------------------------- Markdown
const MD_FIXED = /!\[[^\]]*\]\([^)]*\)|`+[^`]*`+|\]\([^)]*\)|\]\[[^\]]*\]|\[|\]|<[^>\s][^>]*>|https?:\/\/[^\s)>\]]+|\*\*|__|~~|(?<![\p{L}\p{N}])[*_]|[*_](?![\p{L}\p{N}])|\\./gu;
const MD_PREFIX = /^(\s*(?:>\s?)*\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?)/;

export async function translateMarkdown(input, opts) {
  const { translate, mode = 'replace', onProgress, signal } = opts;
  const src = await toText(input);
  const eol = eolOf(src);
  const lines = src.split(/\r?\n/);
  const items = []; // { raw: [lines] } | { prefix, cont, runs, lines } | { table: cells }
  let i = 0;
  // front matter
  if (/^---\s*$/.test(lines[0] || '')) {
    const end = lines.findIndex((l, k) => k > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) { items.push({ raw: lines.slice(0, end + 1) }); i = end + 1; }
  }
  let para = null;
  let prevBlank = true;
  for (; i < lines.length; i++) {
    const l = lines[i];
    const fence = /^\s*(```+|~~~+)/.exec(l);
    if (fence) {
      para = null;
      const close = lines.findIndex((x, k) => k > i && x.trim().startsWith(fence[1]));
      const end = close < 0 ? lines.length - 1 : close;
      items.push({ raw: lines.slice(i, end + 1) });
      i = end; prevBlank = false; continue;
    }
    if (!l.trim()) { para = null; items.push({ raw: [l] }); prevBlank = true; continue; }
    const indentedCode = /^(\t| {4})/.test(l) && !/^\s*([-*+]|\d+[.)])\s/.test(l) && (prevBlank || items[items.length - 1]?.code);
    if (indentedCode && !para) { items.push({ raw: [l], code: true }); prevBlank = false; continue; }
    prevBlank = false;
    if (/^\s*\[[^\]]+\]:\s*\S/.test(l) || /^\s*(<!--|<\/?[a-zA-Z][^>]*>\s*$)/.test(l) || /^\s*([-*_=]\s*){3,}$/.test(l)) { para = null; items.push({ raw: [l] }); continue; }
    if (/^\s*\|/.test(l) || (/\S\s*\|\s*\S/.test(l) && /^\s*\|?\s*:?-{3,}/.test(lines[i + 1] || ''))) {
      para = null;
      if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(l)) { items.push({ raw: [l] }); continue; }
      const cells = l.split(/(?<!\\)(\|)/).map(c => (c === '|' ? { sep: c } : { lead: /^\s*/.exec(c)[0], trail: /\s*$/.exec(c)[0], runs: runs(c.trim(), MD_FIXED) }));
      items.push({ table: cells });
      continue;
    }
    const prefix = MD_PREFIX.exec(l)[1];
    const body = l.slice(prefix.length);
    const quoteOnly = /^[\s>]*$/.test(prefix) && prefix.includes('>') && para?.prefix.includes('>');
    const isNew = !para || (!quoteOnly && /[#\->*+\d]/.test(prefix.trim()[0] || ''));
    if (isNew) {
      para = { prefix, lines: [l], texts: [body], heading: /#/.test(prefix) };
      items.push(para);
      if (para.heading) para = null;
    } else {
      para.lines.push(l);
      para.texts.push(body.trim());
    }
  }
  const b = new Batcher({ translate, signal, onProgress });
  for (const it of items) {
    if (it.texts) { it.runs = runs(it.texts.join(' ').replace(/\s+$/, ''), MD_FIXED); b.add(segText(free(it.runs))); }
    if (it.table) for (const c of it.table) if (c.runs) b.add(segText(free(c.runs)));
  }
  const stats = await run(b, signal);
  const out = [];
  for (const it of items) {
    if (it.raw) { out.push(...it.raw); continue; }
    if (it.table) {
      const orig = it.table.map(c => (c.sep ? c.sep : c.lead + join(c.runs) + c.trail)).join('');
      const tr = it.table.map(c => {
        if (c.sep) return c.sep;
        const before = join(c.runs);
        applySegment(free(c.runs), b);
        const after = join(c.runs);
        return c.lead + (mode === 'bilingual' && after !== before ? `${before}<br>${after}` : after) + c.trail;
      }).join('');
      out.push(mode === 'bilingual' ? tr : tr || orig);
      continue;
    }
    const changed = applySegment(free(it.runs), b);
    const tr = join(it.runs);
    if (mode !== 'bilingual' || !changed) { out.push(changed ? it.prefix + tr : it.lines.join(eol)); continue; }
    out.push(...it.lines);
    if (it.heading) out.push(it.prefix + tr);
    else {
      const quote = /^\s*(?:>\s?)*/.exec(it.prefix)[0];
      const indent = quote + ' '.repeat(it.prefix.length - quote.length);
      out.push(quote.trimEnd(), indent + tr);
    }
  }
  return finish(out.join(eol), { ...opts, ext: (/\.(\w+)$/.exec(opts.name || '')?.[1] || 'md').toLowerCase(), mime: 'text/markdown' }, stats);
}

// --------------------------------------------------------------------------- SRT / VTT
const SUB_FIXED = /<[^>]*>|\{\\[^}]*\}|♪/g;

function wrapLines(text, n) {
  if (n < 2 || text.length <= 42) return [text];
  // split into two balanced lines at the space nearest the middle
  const mid = text.length / 2;
  let best = -1;
  for (let k = 0; k < text.length; k++) if (text[k] === ' ' && (best < 0 || Math.abs(k - mid) < Math.abs(best - mid))) best = k;
  return best < 0 ? [text] : [text.slice(0, best), text.slice(best + 1)];
}

async function subtitles(input, opts, vtt) {
  const { translate, mode = 'replace', onProgress, signal } = opts;
  const full = await toText(input);
  const eol = eolOf(full);
  const src = full.replace(/\s+$/, '');
  const tail = full.slice(src.length);
  const blocks = src.split(/\r?\n\r?\n+/);
  const cues = [];
  blocks.forEach((blk, k) => {
    const lines = blk.split(/\r?\n/);
    const t = lines.findIndex(l => l.includes('-->'));
    if (t < 0 || (vtt && /^(NOTE|STYLE|REGION)\b/.test(lines[0]))) return;
    const text = lines.slice(t + 1).filter(l => l.trim());
    if (!text.length) return;
    // speaker dashes ("- Hi" / "- Hello") are separate lines of dialogue
    const dialog = text.length > 1 && text.every(l => /^\s*-/.test(l));
    const units = dialog ? text.map(l => ({ dash: /^\s*-\s*/.exec(l)[0], runs: runs(l.replace(/^\s*-\s*/, ''), SUB_FIXED) })) : [{ dash: '', runs: runs(text.join(' '), SUB_FIXED) }];
    cues.push({ k, head: lines.slice(0, t + 1), text, units, dialog });
  });
  const b = new Batcher({ translate, signal, onProgress });
  for (const c of cues) for (const u of c.units) b.add(segText(free(u.runs)));
  const stats = await run(b, signal);
  stats.cues = cues.length;
  for (const c of cues) {
    let changed = false;
    for (const u of c.units) changed = applySegment(free(u.runs), b) || changed;
    if (!changed) continue;
    const tr = c.dialog ? c.units.map(u => u.dash + join(u.runs)) : wrapLines(join(c.units[0].runs), c.text.length);
    blocks[c.k] = [...c.head, ...(mode === 'bilingual' ? c.text : []), ...tr].join(eol);
  }
  return { text: blocks.join(eol + eol) + (tail || eol), stats };
}

export async function translateSrt(input, opts) {
  const { text, stats } = await subtitles(input, opts, false);
  return finish(text, { ...opts, ext: 'srt', mime: 'application/x-subrip' }, stats);
}
export async function translateVtt(input, opts) {
  const { text, stats } = await subtitles(input, opts, true);
  return finish(text, { ...opts, ext: 'vtt', mime: 'text/vtt' }, stats);
}

// --------------------------------------------------------------------------------- CSV
function parseCsv(src, delim) {
  const rows = [];
  let row = [], i = 0;
  while (i <= src.length) {
    if (i === src.length) { if (row.length) rows.push(row); break; }
    let field, quoted = false;
    if (src[i] === '"') {
      quoted = true;
      let j = i + 1, v = '';
      for (;;) {
        const q = src.indexOf('"', j);
        if (q < 0) { v += src.slice(j); j = src.length; break; }
        v += src.slice(j, q);
        if (src[q + 1] === '"') { v += '"'; j = q + 2; } else { j = q + 1; break; }
      }
      field = v;
      // anything between the closing quote and the delimiter is kept as text
      const stop = src.slice(j).search(new RegExp(`[${delim === '\t' ? '\\t' : delim}\\r\\n]`));
      const k = stop < 0 ? src.length : j + stop;
      field += src.slice(j, k);
      i = k;
    } else {
      const stop = src.slice(i).search(new RegExp(`[${delim === '\t' ? '\\t' : delim}\\r\\n]`));
      const k = stop < 0 ? src.length : i + stop;
      field = src.slice(i, k);
      i = k;
    }
    row.push({ v: field, quoted });
    if (i >= src.length) { rows.push(row); break; }
    if (src[i] === delim) { i++; if (i === src.length) { row.push({ v: '', quoted: false }); rows.push(row); break; } continue; }
    // newline
    rows.push(row); row = [];
    i += src[i] === '\r' && src[i + 1] === '\n' ? 2 : 1;
    if (i === src.length) break;
  }
  return rows;
}

const looksLikeData = v => !hasLetters(v) || /^\s*(https?:\/\/|www\.)\S+\s*$/i.test(v) || /^\s*\S+@\S+\.\S+\s*$/.test(v) || /^\s*[\d\s.,:/%$€£+-]*[A-Za-z]{0,3}\s*$/.test(v) && /\d/.test(v) || /^\s*(true|false|null|TRUE|FALSE|NULL|N\/A)\s*$/.test(v);

export async function translateCsv(input, opts) {
  const { translate, mode = 'replace', onProgress, signal, name } = opts;
  const src = await toText(input);
  const eol = eolOf(src);
  const first = src.split(/\r?\n/)[0] || '';
  const delim = /\.tsv$/i.test(name || '') ? '\t' : [',', ';', '\t'].map(d => [d, first.split(d).length]).sort((a, c) => c[1] - a[1])[0][0];
  const rows = parseCsv(src, delim);
  const b = new Batcher({ translate, signal, onProgress });
  for (const r of rows) for (const c of r) if (!looksLikeData(c.v)) b.add(c.v);
  const stats = await run(b, signal);
  const needsQuote = v => v.includes(delim) || v.includes('"') || /[\r\n]/.test(v) || /^\s|\s$/.test(v);
  const q = (v, quoted) => (quoted || needsQuote(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const out = rows.map(r => r.map(c => {
    if (looksLikeData(c.v) || !b.has(c.v)) return q(c.v, c.quoted);
    const tr = b.get(c.v);
    return q(mode === 'bilingual' ? `${c.v}\n${tr.trim()}` : tr, c.quoted);
  }).join(delim)).join(eol);
  const ext = (/\.(\w+)$/.exec(name || '')?.[1] || 'csv').toLowerCase();
  return finish((src.endsWith('\n') ? out + eol : out).replace(new RegExp(`${eol}${eol}$`), eol), { ...opts, ext, mime: ext === 'tsv' ? 'text/tab-separated-values' : 'text/csv' }, stats);
}
