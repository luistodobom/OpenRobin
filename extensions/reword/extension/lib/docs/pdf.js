// PDF, keeping the layout: each page is rendered with pdf.js, its text items are grouped into
// lines and blocks (paragraphs, headings, table cells), each block is translated, the original
// lines are painted over with the background colour sampled around them, and the translation
// is drawn into the block's box (wrapped, shrunk to fit, in the original colour and weight).
// The new PDF has one image per page plus an invisible text layer of the translation, so it
// stays searchable and selectable. Bilingual mode puts the original and the translation side
// by side on one wide page.
import * as pdfjs from '../../vendor/pdfjs/pdf.mjs';
import { PDFWriter } from './pdfwriter.js';
import { Batcher, hasLetters, isRtl, outName, checkAbort, toArrayBuffer } from './common.js';

const VENDOR = new URL('../../vendor/pdfjs/', import.meta.url).href;
pdfjs.GlobalWorkerOptions.workerSrc = VENDOR + 'pdf.worker.mjs';

export const NO_TEXT = 'This PDF has no text to translate (it’s a scanned image).';

export async function openPdf(input) {
  const data = new Uint8Array(await toArrayBuffer(input));
  const task = pdfjs.getDocument({
    data, cMapUrl: VENDOR + 'cmaps/', cMapPacked: true, standardFontDataUrl: VENDOR + 'standard_fonts/',
    wasmUrl: VENDOR + 'wasm/', iccUrl: VENDOR + 'iccs/', isEvalSupported: false, enableXfa: false,
  });
  try { return await task.promise; } catch (e) {
    if (e?.name === 'PasswordException') throw new Error('This PDF is password-protected.');
    throw new Error('This PDF is damaged or can’t be read.');
  }
}

// ------------------------------------------------------------------------------- layout
// Text items → lines → blocks, in page units (points, y down).
function layout(tc, vp) {
  const items = [];
  for (const it of tc.items) {
    if (!it.str || !it.str.trim()) continue;
    const t = pdfjs.Util.transform(vp.transform, it.transform);
    const size = Math.hypot(t[2], t[3]);
    if (size < 1) continue;
    const rotated = Math.abs(t[1]) > 0.01 * size || Math.abs(t[2]) > 0.01 * size;
    const st = tc.styles[it.fontName] || {};
    const asc = st.ascent > 0 && st.ascent < 1.3 ? st.ascent : 0.85;
    const desc = st.descent < 0 && st.descent > -0.6 ? -st.descent : 0.22;
    const x = t[4], base = t[5];
    const w = it.width * vp.scale;
    items.push({ str: it.str, x0: x, x1: x + w, base, top: base - asc * size, bottom: base + desc * size, size, font: it.fontName, family: st.fontFamily, rotated });
  }
  const rotated = items.filter(i => i.rotated);
  const flat = items.filter(i => !i.rotated).sort((a, b) => a.base - b.base || a.x0 - b.x0);
  // rows: same baseline
  const rows = [];
  for (const it of flat) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(it.base - row.base) < 0.35 * Math.min(it.size, row.items[0].size)) row.items.push(it);
    else rows.push({ base: it.base, items: [it] });
  }
  const lines = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x0 - b.x0);
    let line = null;
    for (const it of row.items) {
      const gap = line ? it.x0 - line.x1 : 0;
      if (line && gap < 1.2 * Math.max(it.size, line.size) && gap > -it.size) {
        const space = gap > 0.12 * it.size && !/\s$/.test(line.text) && !/^\s/.test(it.str) ? ' ' : '';
        line.text += space + it.str;
        line.items.push(it);
        line.x1 = Math.max(line.x1, it.x1);
        line.top = Math.min(line.top, it.top); line.bottom = Math.max(line.bottom, it.bottom);
      } else {
        line = { text: it.str, items: [it], x0: it.x0, x1: it.x1, top: it.top, bottom: it.bottom, base: it.base, size: it.size };
        lines.push(line);
      }
    }
  }
  for (const l of lines) {
    l.text = l.text.replace(/\s+/g, ' ').trim();
    // dominant font: the one with most characters
    const by = new Map();
    for (const it of l.items) by.set(it.font, (by.get(it.font) || 0) + it.str.length);
    l.font = [...by.entries()].sort((a, b) => b[1] - a[1])[0][0];
    l.family = l.items.find(i => i.font === l.font)?.family;
    l.size = l.items.reduce((m, i) => (i.str.length > m.n ? { n: i.str.length, s: i.size } : m), { n: -1, s: l.size }).s;
  }
  // markers (bullets, numbers) sitting just left of a line on the same row start a new block
  for (const l of lines) {
    l.marker = lines.some(o => o !== l && Math.abs(o.base - l.base) < 0.35 * l.size && o.x1 <= l.x0 + 1 && l.x0 - o.x1 < 3 * l.size && !hasLetters(o.text) && o.text.length <= 4);
  }
  // blocks
  lines.sort((a, b) => a.top - b.top || a.x0 - b.x0);
  const blocks = [];
  const open = [];
  for (const l of lines) {
    let target = null;
    for (const b of open) {
      const last = b.lines[b.lines.length - 1];
      if (l.top < last.top + 0.5 * last.size) continue; // same row → never the same block
      const gap = l.top - last.bottom;
      const sameSize = Math.abs(l.size - last.size) / last.size < 0.2;
      const overlap = l.x0 < b.x1 && l.x1 > b.x0;
      const aligned = Math.abs(l.x0 - b.x0) < 3 * l.size || Math.abs((l.x0 + l.x1) / 2 - (b.x0 + b.x1) / 2) < 2 * l.size;
      const pitch = l.base - last.base;
      const pitchOk = b.lines.length < 2 || Math.abs(pitch - b.pitch) < 0.25 * b.pitch;
      const lastEnds = /[.!?:。！？]["'”’)]?$/.test(last.text) && last.x1 - b.x0 < 0.75 * (b.x1 - b.x0);
      const startsItem = l.marker || /^([•●▪◦■–-]|\d{1,3}[.)]|[a-z][.)])\s/.test(l.text);
      if (gap > -0.3 * l.size && gap < 0.7 * l.size && sameSize && overlap && aligned && pitchOk && !lastEnds && !startsItem && !l.marker) { target = b; break; }
    }
    if (target) {
      if (target.lines.length === 1) target.pitch = l.base - target.lines[0].base;
      target.lines.push(l);
      target.x0 = Math.min(target.x0, l.x0); target.x1 = Math.max(target.x1, l.x1); target.bottom = Math.max(target.bottom, l.bottom);
    } else {
      const b = { lines: [l], x0: l.x0, x1: l.x1, top: l.top, bottom: l.bottom, pitch: 0 };
      blocks.push(b); open.push(b);
    }
    // blocks far above can't take more lines
    for (let k = open.length - 1; k >= 0; k--) if (l.top - open[k].bottom > 3 * l.size) open.splice(k, 1);
  }
  for (const b of blocks) {
    let text = '';
    for (const l of b.lines) {
      if (!text) text = l.text;
      else if (/\p{L}-$/u.test(text) && /^\p{Ll}/u.test(l.text)) text = text.slice(0, -1) + l.text;
      else text += ' ' + l.text;
    }
    b.text = text;
    b.size = b.lines.map(l => l.size).sort((a, c) => a - c)[Math.floor(b.lines.length / 2)];
    b.pitch ||= b.size * 1.2;
    b.font = b.lines[0].font; b.family = b.lines[0].family;
    const lefts = b.lines.map(l => l.x0), rights = b.lines.map(l => l.x1), mids = b.lines.map(l => (l.x0 + l.x1) / 2);
    const spread = a => Math.max(...a) - Math.min(...a);
    b.align = b.lines.length > 1 && spread(mids) < b.size && spread(lefts) > 2 * b.size ? 'center'
      : b.lines.length > 1 && spread(rights) < 0.5 * b.size && spread(lefts) > 2 * b.size ? 'right'
      : b.lines.length === 1 && Math.abs(mids[0] - vp.width / 2) < 0.02 * vp.width && b.x0 > 0.2 * vp.width ? 'center' : 'left';
  }
  // a lone centred line (a title) — not a cell that happens to sit mid-page in a table row
  for (const b of blocks) {
    if (b.lines.length === 1 && b.align === 'center' && blocks.some(o => o !== b && o.top < b.bottom && o.bottom > b.top)) b.align = 'left';
  }
  return { blocks, rotated };
}

// ------------------------------------------------------------------------------- colour
function sampler(img, W, H) {
  const px = (x, y) => { const i = (y * W + x) * 4; return [img[i], img[i + 1], img[i + 2]]; };
  const clampX = v => Math.max(0, Math.min(W - 1, Math.round(v)));
  const clampY = v => Math.max(0, Math.min(H - 1, Math.round(v)));
  return {
    // most common colour on a ring just outside the box
    background(x0, y0, x1, y1) {
      const counts = new Map();
      const add = (x, y) => {
        const [r, g, b] = px(clampX(x), clampY(y));
        const k = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
        const e = counts.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        e.n++; e.r += r; e.g += g; e.b += b; counts.set(k, e);
      };
      const step = Math.max(1, Math.round((x1 - x0) / 200));
      for (const d of [2, 4]) {
        for (let x = x0 - d; x <= x1 + d; x += step) { add(x, y0 - d); add(x, y1 + d); }
        for (let y = y0 - d; y <= y1 + d; y += 1) { add(x0 - d, y); add(x1 + d, y); }
      }
      let best = null;
      for (const e of counts.values()) if (!best || e.n > best.n) best = e;
      return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : [255, 255, 255];
    },
    // how far the area below / to the right of a box is plain background
    freeBelow(x0, x1, yStart, yMax, bg) {
      const step = Math.max(1, Math.round((x1 - x0) / 150));
      for (let y = Math.round(yStart); y < Math.min(H, yMax); y++) {
        for (let x = clampX(x0); x <= clampX(x1); x += step) if (dist(px(x, clampY(y)), bg) > 48) return y;
      }
      return Math.min(H, yMax);
    },
    freeLeft(xStart, y0, y1, xMin, bg) {
      for (let x = Math.round(xStart); x > Math.max(0, xMin); x--) {
        for (let y = clampY(y0); y <= clampY(y1); y++) if (dist(px(clampX(x), y), bg) > 48) return x;
      }
      return Math.max(0, xMin);
    },
    freeRight(xStart, y0, y1, xMax, bg) {
      for (let x = Math.round(xStart); x < Math.min(W, xMax); x++) {
        for (let y = clampY(y0); y <= clampY(y1); y++) if (dist(px(clampX(x), y), bg) > 48) return x;
      }
      return Math.min(W, xMax);
    },
    // the ink colour: the pixels inside the box furthest from the background
    foreground(x0, y0, x1, y1, bg) {
      const far = [];
      const sx = Math.max(1, Math.round((x1 - x0) / 300)), sy = Math.max(1, Math.round((y1 - y0) / 40));
      for (let y = clampY(y0); y <= clampY(y1); y += sy) for (let x = clampX(x0); x <= clampX(x1); x += sx) {
        const c = px(x, y);
        const d = Math.abs(c[0] - bg[0]) + Math.abs(c[1] - bg[1]) + Math.abs(c[2] - bg[2]);
        if (d > 120) far.push([d, c]);
      }
      if (far.length < 3) return lum(bg) > 128 ? [0, 0, 0] : [255, 255, 255];
      far.sort((a, b) => b[0] - a[0]);
      const top = far.slice(0, Math.max(3, Math.ceil(far.length * 0.3)));
      const avg = [0, 1, 2].map(k => top.reduce((s, t) => s + t[1][k], 0) / top.length);
      return avg;
    },
  };
}
const dist = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const lum = c => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const css = c => `rgb(${c.map(v => Math.round(v)).join(',')})`;

// ------------------------------------------------------------------------------- text fitting
const FAMILIES = {
  serif: '"Times New Roman", Times, "Noto Serif", serif',
  'sans-serif': '"Helvetica Neue", Helvetica, Arial, "Noto Sans", sans-serif',
  monospace: 'Menlo, Consolas, "Courier New", monospace',
};

function fontInfo(page, fontName, family) {
  let name = '', bold = false, italic = false;
  try {
    const f = page.commonObjs.get(fontName);
    name = f?.name || '';
    bold = !!(f?.bold || f?.black);
    italic = !!f?.italic;
  } catch { /* font not loaded */ }
  if (/bold|black|heavy|semibold|demi/i.test(name)) bold = true;
  if (/italic|oblique/i.test(name)) italic = true;
  let fam = family || 'sans-serif';
  if (/times|serif|georgia|garamond|cambria|minion|palatino|book/i.test(name) && !/sans/i.test(name)) fam = 'serif';
  if (/courier|mono|consol/i.test(name)) fam = 'monospace';
  return { bold, italic, family: FAMILIES[fam] || FAMILIES['sans-serif'] };
}

const SEG = typeof Intl.Segmenter === 'function' ? new Map() : null;
function tokens(text, lang) {
  if (/\s/.test(text.trim()) && !/^(zh|ja|th|lo|km|my)/.test(lang)) return text.split(/(\s+)/).filter(Boolean);
  if (SEG) {
    if (!SEG.has(lang)) SEG.set(lang, new Intl.Segmenter(lang, { granularity: 'word' }));
    return Array.from(SEG.get(lang).segment(text), s => s.segment);
  }
  return Array.from(text);
}

function wrap(ctx, text, maxW, lang) {
  const out = [];
  let cur = '';
  for (const tok of tokens(text, lang)) {
    const next = cur + tok;
    if (!cur || ctx.measureText(next.trimEnd()).width <= maxW) { cur = next; continue; }
    out.push(cur.trimEnd());
    cur = /^\s+$/.test(tok) ? '' : tok;
    // a single token wider than the line: break it by characters
    while (ctx.measureText(cur).width > maxW && cur.length > 1) {
      let k = cur.length - 1;
      while (k > 1 && ctx.measureText(cur.slice(0, k)).width > maxW) k--;
      out.push(cur.slice(0, k)); cur = cur.slice(k);
    }
  }
  if (cur.trim()) out.push(cur.trimEnd());
  return out;
}

// Finds the largest font size (down to 40 % of the original) at which the translation fits.
function fit(ctx, text, box, font, lang) {
  const ratio = Math.min(1.6, Math.max(1, box.pitch / box.size));
  for (let f = 1; f >= 0.4; f -= 0.04) {
    const fs = box.size * f;
    ctx.font = `${font.italic ? 'italic ' : ''}${font.bold ? 'bold ' : ''}${fs}px ${font.family}`;
    const lines = wrap(ctx, text, box.maxW, lang);
    // a one-line original stays on one line unless that means shrinking a lot
    if (box.single && lines.length > 1 && f > 0.7) continue;
    const lh = fs * ratio;
    const h = (lines.length - 1) * lh + fs * 1.1;
    if (h <= box.maxH + 0.5 && lines.every(l => ctx.measureText(l).width <= box.maxW + 0.5)) return { fs, lh, lines };
    if (f <= 0.44) return { fs, lh, lines };
  }
}

// ------------------------------------------------------------------------------- main
export async function translatePdf(input, { translate, mode = 'replace', to, name, onProgress, signal, maxScale = 2 } = {}) {
  const pdf = await openPdf(input);
  const abort = () => pdf.destroy();
  signal?.addEventListener('abort', abort);
  try {
    const n = pdf.numPages;
    const pages = [];
    let letters = 0;
    for (let i = 1; i <= n; i++) {
      checkAbort(signal);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const lay = layout(tc, vp);
      for (const b of lay.blocks) letters += (b.text.match(/\p{L}/gu) || []).length;
      pages.push({ page, vp, ...lay });
      onProgress?.(0.04 * i / n);
    }
    if (letters < 8) throw new Error(NO_TEXT);

    const b = new Batcher({ translate, signal, onProgress: p => onProgress?.(0.04 + 0.76 * p) });
    for (const p of pages) for (const bl of p.blocks) b.add(bl.text);
    const stats = { pages: n, segments: b.size, chars: b.chars };
    await b.run();

    const out = new PDFWriter();
    const rtl = isRtl(to);
    for (let i = 0; i < n; i++) {
      checkAbort(signal);
      const { page, vp, blocks } = pages[i];
      const scale = Math.min(maxScale, 2600 / Math.max(vp.width, vp.height));
      const v = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(v.width); canvas.height = Math.ceil(v.height);
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: v }).promise;
      checkAbort(signal);

      let original = null;
      if (mode === 'bilingual') {
        original = document.createElement('canvas');
        original.width = canvas.width; original.height = canvas.height;
        original.getContext('2d').drawImage(canvas, 0, 0);
      }
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      const sm = sampler(img, canvas.width, canvas.height);
      const S = scale;
      // colours first (before anything is painted over)
      const work = [];
      for (const bl of blocks) {
        if (!b.has(bl.text)) continue;
        const tr = b.get(bl.text).trim();
        if (!tr || tr === bl.text) continue;
        const lines = bl.lines.map(l => {
          const pad = 0.08 * l.size;
          const r = [(l.x0 - pad) * S, (l.top - pad) * S, (l.x1 + pad) * S, (l.bottom + pad) * S].map(Math.round);
          const bg = sm.background(...r);
          return { r, bg, fg: sm.foreground(...r, bg) };
        });
        work.push({ bl, tr, lines });
      }
      // room to grow: down to the next block below, right to the next block or the margin
      const margin = Math.min(vp.width, vp.height) * 0.04;
      for (const w of work) {
        const bl = w.bl;
        let maxBottom = vp.height - margin / 2, maxRight = vp.width - margin;
        for (const o of blocks) {
          if (o === bl) continue;
          const hOverlap = o.x0 < bl.x1 && o.x1 > bl.x0;
          if (hOverlap && o.top >= bl.bottom - 1) maxBottom = Math.min(maxBottom, o.top - 0.15 * bl.size);
          const vOverlap = o.top < bl.bottom && o.bottom > bl.top;
          if (vOverlap && o.x0 >= bl.x1 - 1) maxRight = Math.min(maxRight, o.x0 - 0.5 * bl.size);
        }
        const width = bl.x1 - bl.x0;
        const bg = w.lines[w.lines.length - 1].bg;
        // only grow into empty background (not into boxes, rules, pictures or other text)
        const below = sm.freeBelow(bl.x0 * S, bl.x1 * S, (bl.bottom + 0.1 * bl.size) * S, Math.min(maxBottom, bl.bottom + 1.5 * bl.pitch) * S, bg) / S;
        let right = bl.x1;
        if (bl.lines.length === 1 && (bl.align === 'left' && !rtl || bl.align === 'center')) {
          right = sm.freeRight((bl.x1 + 0.1 * bl.size) * S, bl.top * S, bl.bottom * S, maxRight * S, bg) / S;
          if (bl.align === 'center') {
            const left = sm.freeLeft((bl.x0 - 0.1 * bl.size) * S, bl.top * S, bl.bottom * S, margin * S, bg) / S;
            right = bl.x1 + Math.min(right - bl.x1, bl.x0 - left);
            right += Math.min(right - bl.x1, bl.x0 - left); // grows on both sides
          }
        }
        w.box = {
          size: bl.size, pitch: bl.pitch, single: bl.lines.length === 1,
          maxW: Math.max(width, right - bl.x0 - 0.3 * bl.size) * S,
          maxH: (Math.max(bl.bottom, below - 0.1 * bl.size) - bl.top) * S,
        };
        w.box.size *= S; w.box.pitch *= S;
      }
      for (const w of work) for (const l of w.lines) { ctx.fillStyle = css(l.bg); ctx.fillRect(l.r[0], l.r[1], l.r[2] - l.r[0], l.r[3] - l.r[1]); }
      const drawn = [];
      for (const w of work) {
        const bl = w.bl;
        const font = fontInfo(page, bl.font, bl.family);
        const res = fit(ctx, w.tr, w.box, font, to);
        if (!res) continue;
        const fg = w.lines[0].fg;
        ctx.fillStyle = css(fg);
        ctx.textBaseline = 'alphabetic';
        ctx.direction = rtl ? 'rtl' : 'ltr';
        const align = rtl ? 'right' : bl.align;
        ctx.textAlign = align;
        const x0 = bl.x0 * S, x1 = bl.x1 * S;
        const ax = align === 'center' ? (x0 + x1) / 2 : align === 'right' ? x1 : x0;
        let y = bl.top * S + res.fs * 0.9;
        for (const line of res.lines) {
          ctx.fillText(line, ax, y);
          const lw = ctx.measureText(line).width;
          const lx = align === 'center' ? ax - lw / 2 : align === 'right' ? ax - lw : ax;
          // PDF text is stored in visual order: readers (pdf.js, MuPDF, Preview) flip RTL runs back
          drawn.push({ text: rtl ? [...line].reverse().join('') : line, x: lx / S, y: (y - res.fs * 0.9) / S, w: lw / S, h: res.fs * 1.15 / S });
          y += res.lh;
        }
      }
      // text that wasn't translated (numbers, names…) stays searchable too
      const kept = [];
      for (const bl of blocks) if (!work.some(w => w.bl === bl)) for (const l of bl.lines) kept.push({ text: l.text, x: l.x0, y: l.top, w: l.x1 - l.x0, h: l.bottom - l.top });
      for (const it of pages[i].rotated) kept.push({ text: it.str, x: it.x0, y: it.top, w: Math.max(1, it.x1 - it.x0), h: it.bottom - it.top });

      const W = vp.width, H = vp.height;
      const pg = out.newPage(original ? W * 2 : W, H);
      const jpeg = async c => ({ kind: 'jpeg', bytes: new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer()), width: c.width, height: c.height });
      if (original) {
        out.drawImage(pg, out.addImage(await jpeg(original)), 0, 0, W, H);
        for (const bl of blocks) for (const l of bl.lines) out.invisibleText(pg, l.text, l.x0, l.top, l.x1 - l.x0, l.bottom - l.top);
      }
      const dx = original ? W : 0;
      out.drawImage(pg, out.addImage(await jpeg(canvas)), dx, 0, W, H);
      for (const d of [...drawn, ...kept]) out.invisibleText(pg, d.text, d.x + dx, d.y, d.w, d.h);
      await out.endPage(pg);
      page.cleanup();
      canvas.width = canvas.height = 0;
      if (original) original.width = original.height = 0;
      onProgress?.(0.8 + 0.2 * (i + 1) / n);
    }
    let title = '';
    try { title = (await pdf.getMetadata())?.info?.Title || ''; } catch { /* none */ }
    const blob = await out.finish({ title: title && b.has(title) ? b.get(title) : title });
    return { blob, name: outName(name || 'document.pdf', to, 'pdf'), stats };
  } finally {
    signal?.removeEventListener('abort', abort);
    pdf.destroy();
  }
}

// For the page list: number of pages, and some text to detect the language from.
export async function inspectPdf(input) {
  const pdf = await openPdf(input);
  try {
    let sample = '';
    for (let i = 1; i <= Math.min(pdf.numPages, 3) && sample.length < 600; i++) {
      const tc = await (await pdf.getPage(i)).getTextContent();
      sample += tc.items.map(t => t.str).join(' ') + ' ';
    }
    return { pages: pdf.numPages, sample: sample.replace(/\s+/g, ' ').trim().slice(0, 800) };
  } finally { pdf.destroy(); }
}
