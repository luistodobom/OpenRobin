import { hydrateIcons, icon, toast } from './icons.js';
import { getRecording, getMedia, updateRecording, deleteRecording } from '../lib/db.js';
import { getSettings } from '../lib/settings.js';
import { CAN_DOWNLOAD, CAN_MP4 } from '../lib/platform.js';
import { formatDuration, formatBytes, formatDateTime, buildFilename, uid } from '../lib/util.js';
import {
  normalizeEdits, hasEdits, segments, editedDuration, outputSize, drawFrame,
  videoFor, loaded, seek, renderVideo, renderGif, renderWav, framePng,
} from '../lib/render.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id');
const settings = await getSettings();
let rec = id && await getRecording(id);
const blob = rec && await getMedia(id);
if (!rec || !blob) {
  $('stageMsg').hidden = false;
  $('stageMsg').textContent = 'This recording no longer exists.';
  document.querySelectorAll('.panel, .timeline, .transport, #dlBtn, #del, #undo, #redo').forEach(e => { e.hidden = true; });
  await new Promise(() => {}); // nothing to edit
}

// ------------------------------------------------------------ media
const video = videoFor(blob);
video.muted = false;
const D = await loaded(video);
if (!rec.duration || Math.abs(rec.duration - D) > 0.5 || !rec.width) {
  rec = await updateRecording(id, { duration: D, width: video.videoWidth, height: video.videoHeight }); // recovered recordings
}
await seek(video, 0);

let edits = normalizeEdits(rec.edits);
const undoStack = [], redoStack = [];
let tool = null, selected = null; // selected: text/blur id

document.title = `${rec.title} · RecordScreen`;
$('title').value = rec.title;
$('title').addEventListener('change', async () => {
  const t = $('title').value.trim() || 'Recording';
  rec = await updateRecording(id, { title: t }); $('title').value = t; document.title = `${t} · RecordScreen`;
});
$('title').addEventListener('keydown', e => { if (e.key === 'Enter') $('title').blur(); });
function paintMeta() {
  $('meta').textContent = `${rec.width}×${rec.height} · ${formatBytes(rec.size)} · ${formatDateTime(rec.createdAt)}`;
  const ed = editedDuration(edits, D);
  $('len').textContent = formatDuration(D);
  $('editedNote').textContent = hasEdits(edits) ? `Edited length ${formatDuration(ed)}${edits.crop ? ` · ${outputSize(edits, video.videoWidth, video.videoHeight).w}×${outputSize(edits, video.videoWidth, video.videoHeight).h}` : ''}` : '';
}

// ------------------------------------------------------------ edits + undo
let saveTimer;
function commit(next, before = edits) {
  undoStack.push(JSON.stringify(before)); redoStack.length = 0;
  edits = normalizeEdits(next);
  changed();
}
function changed() {
  $('undo').disabled = !undoStack.length; $('redo').disabled = !redoStack.length;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => updateRecording(id, { edits: hasEdits(edits) ? edits : null }).then(r => { rec = r; }), 250);
  paintAll();
}
const clone = () => JSON.parse(JSON.stringify(edits));
function undo() { if (!undoStack.length) return; redoStack.push(JSON.stringify(edits)); edits = normalizeEdits(JSON.parse(undoStack.pop())); changed(); }
function redo() { if (!redoStack.length) return; undoStack.push(JSON.stringify(edits)); edits = normalizeEdits(JSON.parse(redoStack.pop())); changed(); }
$('undo').onclick = undo; $('redo').onclick = redo;
$('resetAll').onclick = () => { if (hasEdits(edits)) commit({}); };

// ------------------------------------------------------------ preview
const view = $('view'), g = view.getContext('2d', { alpha: false });
const overlay = $('overlay');
const VW = video.videoWidth, VH = video.videoHeight;
const viewEdits = () => (tool === 'crop' ? { ...edits, crop: null } : edits);
function draw() {
  const e = viewEdits();
  const { w, h } = outputSize(e, VW, VH);
  if (view.width !== w || view.height !== h) { view.width = w; view.height = h; placeOverlay(); }
  drawFrame(g, video, e, video.currentTime, w, h);
  $('cur').textContent = formatDuration(video.currentTime, true);
  placePlayhead();
}
function placeOverlay() {
  const s = $('stage').getBoundingClientRect(), r = view.getBoundingClientRect();
  Object.assign(overlay.style, { left: `${r.left - s.left}px`, top: `${r.top - s.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  paintOverlay();
}
new ResizeObserver(() => { placeOverlay(); paintTimeline(); }).observe($('stage'));

// Source-frame fractions ↔ overlay fractions (the view may be cropped).
const viewCrop = () => (tool === 'crop' || !edits.crop ? { x: 0, y: 0, w: 1, h: 1 } : edits.crop);
const toView = (x, y) => { const c = viewCrop(); return [(x - c.x) / c.w, (y - c.y) / c.h]; };
const toSrc = (x, y) => { const c = viewCrop(); return [c.x + x * c.w, c.y + y * c.h]; };

// ------------------------------------------------------------ playback
let playing = false;
function nextKept(t) {
  for (const [a, b] of segments(edits, D)) { if (t < a - 0.01) return a; if (t < b - 0.02) return null; }
  return -1; // past the end
}
function loop() {
  if (!playing) return;
  const n = nextKept(video.currentTime);
  if (n === -1) { pause(); seek(video, segments(edits, D)[0]?.[0] ?? 0).then(draw); return; }
  if (n !== null) video.currentTime = n;
  draw();
  video.requestVideoFrameCallback ? video.requestVideoFrameCallback(loop) : requestAnimationFrame(loop);
}
async function play() {
  const n = nextKept(video.currentTime);
  if (n === -1) await seek(video, segments(edits, D)[0]?.[0] ?? 0); else if (n !== null) await seek(video, n);
  playing = true; paintPlay();
  await video.play().catch(() => { playing = false; paintPlay(); });
  loop();
}
function pause() { playing = false; video.pause(); paintPlay(); draw(); }
function paintPlay() {
  $('play').innerHTML = icon(playing ? 'pause' : 'play');
  $('play').title = playing ? 'Pause (Space)' : 'Play (Space)'; $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
}
video.addEventListener('ended', () => { playing = false; paintPlay(); });
$('play').onclick = () => (playing ? pause() : play());
async function seekTo(t) { t = Math.max(0, Math.min(D, t)); await seek(video, t); draw(); }

// ------------------------------------------------------------ tools
function setTool(t) {
  tool = tool === t ? null : t;
  if (tool !== 'text' && tool !== 'blur') selected = null;
  for (const b of document.querySelectorAll('.tools button')) b.setAttribute('aria-selected', String(b.dataset.tool === tool));
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.dataset.pane !== (tool || 'none');
  overlay.classList.toggle('active', tool === 'blur' || tool === 'crop');
  draw(); paintAll();
}
document.querySelector('.tools').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setTool(b.dataset.tool); });

// Trim
const fmtT = t => formatDuration(t, true);
$('setStart').onclick = () => { const t = video.currentTime, end = edits.trim?.end ?? D; if (t < end - 0.1) commit({ ...clone(), trim: { start: t, end } }); };
$('setEnd').onclick = () => { const t = video.currentTime, start = edits.trim?.start ?? 0; if (t > start + 0.1) commit({ ...clone(), trim: { start, end: t } }); };
$('resetTrim').onclick = () => { if (edits.trim) commit({ ...clone(), trim: null }); };

// Cut
let markIn = null;
$('markIn').onclick = () => { markIn = video.currentTime; $('markOut').disabled = false; $('markIn').textContent = `Start ${fmtT(markIn)}`; };
$('markOut').onclick = () => {
  const a = Math.min(markIn, video.currentTime), b = Math.max(markIn, video.currentTime);
  markIn = null; $('markOut').disabled = true; $('markIn').textContent = 'Mark start';
  if (b - a > 0.05) commit({ ...clone(), cuts: [...edits.cuts, { start: a, end: b }] });
};

// Crop
$('cropRatio').onchange = () => {
  const r = Number($('cropRatio').value); if (!r) return;
  const srcRatio = VW / VH;
  let w = 1, h = srcRatio / r; if (h > 1) { h = 1; w = r / srcRatio; }
  const c = edits.crop || { x: 0, y: 0, w: 1, h: 1 };
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  commit({ ...clone(), crop: clampBox({ x: cx - w / 2, y: cy - h / 2, w, h }) });
};
$('resetCrop').onclick = () => { if (edits.crop) commit({ ...clone(), crop: null }); };
const clampBox = b => {
  const w = Math.min(1, Math.max(0.05, b.w)), h = Math.min(1, Math.max(0.05, b.h));
  return { x: Math.min(1 - w, Math.max(0, b.x)), y: Math.min(1 - h, Math.max(0, b.y)), w, h };
};

// Text
const TEXT_COLORS = ['#ffffff', '#1f1f1f', '#fbbc04', '#ef4444', '#34a853', '#4285f4'];
for (const c of TEXT_COLORS) {
  const b = document.createElement('button'); b.style.background = c; b.title = c; b.setAttribute('aria-label', `Colour ${c}`);
  b.onclick = () => updateSelected({ color: c });
  $('textColors').appendChild(b);
}
$('addText').onclick = () => {
  const t = video.currentTime, item = { id: uid(), start: t, end: Math.min(D, t + 4), x: 0.08, y: 0.08, text: 'Your text', size: 0.06, color: '#ffffff', bg: 'rgba(0,0,0,.6)' };
  const [sx, sy] = toSrc(0.08, 0.08); item.x = sx; item.y = sy;
  commit({ ...clone(), texts: [...edits.texts, item] });
  selected = item.id; paintAll();
  $('textValue').focus(); $('textValue').select();
};
const selItem = () => edits.texts.find(x => x.id === selected) || edits.blurs.find(x => x.id === selected);
function updateSelected(patch, merge = false) {
  const it = selItem(); if (!it) return;
  const next = clone();
  for (const k of ['texts', 'blurs']) next[k] = next[k].map(x => (x.id === selected ? { ...x, ...patch } : x));
  if (merge) { edits = normalizeEdits(next); changedLight(); } else commit(next);
}
// Typing updates live; one undo step per editing session.
let textBefore = null;
$('textValue').addEventListener('focus', () => { textBefore = JSON.stringify(edits); });
$('textValue').addEventListener('input', () => updateSelected({ text: $('textValue').value }, true));
$('textValue').addEventListener('blur', () => { if (textBefore && textBefore !== JSON.stringify(edits)) { undoStack.push(textBefore); redoStack.length = 0; changed(); } textBefore = null; });
$('textSize').addEventListener('input', () => updateSelected({ size: Number($('textSize').value) }, true));
$('textSize').addEventListener('change', () => { undoStack.push(textBefore || JSON.stringify(edits)); changed(); });
$('textSize').addEventListener('pointerdown', () => { textBefore = JSON.stringify(edits); });
$('textBg').onchange = () => updateSelected({ bg: $('textBg').checked ? 'rgba(0,0,0,.6)' : '' });
$('textFrom').onclick = () => { const it = selItem(); if (it && video.currentTime < it.end) updateSelected({ start: video.currentTime }); };
$('textTo').onclick = () => { const it = selItem(); if (it && video.currentTime > it.start) updateSelected({ end: video.currentTime }); };
$('textDel').onclick = () => removeItem(selected);
function removeItem(itemId) {
  if (!itemId) return;
  commit({ ...clone(), texts: edits.texts.filter(x => x.id !== itemId), blurs: edits.blurs.filter(x => x.id !== itemId) });
  if (selected === itemId) selected = null; paintAll();
}
function changedLight() { clearTimeout(saveTimer); saveTimer = setTimeout(() => updateRecording(id, { edits }).then(r => { rec = r; }), 400); draw(); paintOverlay(); paintTimeline(); }

// ------------------------------------------------------------ overlay (crop frame, blur boxes, texts)
function boxEl(cls, b, onChange, onDelete) {
  const el = document.createElement('div');
  el.className = `box ${cls}`;
  const [x0, y0] = toView(b.x, b.y), [x1, y1] = toView(b.x + b.w, b.y + b.h);
  Object.assign(el.style, { left: `${x0 * 100}%`, top: `${y0 * 100}%`, width: `${(x1 - x0) * 100}%`, height: `${(y1 - y0) * 100}%` });
  el.innerHTML = '<i class="h nw"></i><i class="h ne"></i><i class="h sw"></i><i class="h se"></i>';
  if (onDelete) { const x = document.createElement('button'); x.className = 'x'; x.title = 'Remove'; x.setAttribute('aria-label', 'Remove'); x.innerHTML = icon('x'); x.onclick = e => { e.stopPropagation(); onDelete(); }; el.appendChild(x); }
  el.addEventListener('pointerdown', e => {
    if (e.target.closest('.x')) return;
    e.preventDefault(); e.stopPropagation();
    const handle = e.target.classList.contains('h') ? [...e.target.classList].find(c => c.length === 2) : null;
    const R = overlay.getBoundingClientRect(), start = { ...b }, before = JSON.stringify(edits);
    const c = viewCrop();
    const ratio = cls === 'crop' ? Number($('cropRatio').value) || 0 : 0;
    el.setPointerCapture(e.pointerId);
    const move = m => {
      const dx = (m.clientX - e.clientX) / R.width * c.w, dy = (m.clientY - e.clientY) / R.height * c.h;
      let n = { ...start };
      if (!handle) { n.x += dx; n.y += dy; }
      else {
        if (handle.includes('w')) { n.x = start.x + dx; n.w = start.w - dx; }
        if (handle.includes('e')) n.w = start.w + dx;
        if (handle.includes('n')) { n.y = start.y + dy; n.h = start.h - dy; }
        if (handle.includes('s')) n.h = start.h + dy;
        if (ratio) { const hh = n.w * VW / ratio / VH; if (handle.includes('n')) n.y += n.h - hh; n.h = hh; }
      }
      onChange(clampBox(n), false);
    };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); onChange(null, true, before); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });
  return el;
}
function paintOverlay() {
  overlay.replaceChildren();
  if (tool === 'crop') {
    const c = edits.crop || { x: 0, y: 0, w: 1, h: 1 };
    // shade outside the crop
    for (const [l, t, w, h] of [[0, 0, 1, c.y], [0, c.y + c.h, 1, 1 - c.y - c.h], [0, c.y, c.x, c.h], [c.x + c.w, c.y, 1 - c.x - c.w, c.h]]) {
      const s = document.createElement('div'); s.className = 'crop-shade';
      Object.assign(s.style, { left: `${l * 100}%`, top: `${t * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }); overlay.appendChild(s);
    }
    overlay.appendChild(boxEl('crop', c, (n, end, before) => {
      if (n) { edits = normalizeEdits({ ...edits, crop: n }); paintOverlay(); }
      if (end && before !== JSON.stringify(edits)) { undoStack.push(before); redoStack.length = 0; changed(); }
    }));
  }
  if (tool === 'blur') {
    for (const b of edits.blurs) {
      const el = boxEl('blur' + (b.id === selected ? ' sel' : ''), b, (n, end, before) => {
        selected = b.id;
        if (n) { Object.assign(b, n); draw(); paintOverlay(); }
        if (end) { if (before !== JSON.stringify(edits)) { undoStack.push(before); redoStack.length = 0; } changed(); }
      }, () => removeItem(b.id));
      overlay.appendChild(el);
    }
  }
  if (tool === 'text') {
    const t = video.currentTime;
    const R = overlay.getBoundingClientRect(), scale = R.width / view.width;
    for (const x of edits.texts) {
      if (t < x.start || t > x.end) continue;
      const [vx, vy] = toView(x.x, x.y);
      const size = x.size * VH / (viewCrop().h * VH) * view.height;
      g.font = `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
      const lines = String(x.text).split('\n');
      const w = Math.max(...lines.map(l => g.measureText(l).width)) * scale, h = size * 1.25 * lines.length * scale;
      const el = document.createElement('div');
      el.className = 'tbox' + (x.id === selected ? ' sel' : '');
      Object.assign(el.style, { left: `${vx * 100}%`, top: `${vy * 100}%`, width: `${w}px`, height: `${h}px` });
      el.title = 'Drag to move';
      el.addEventListener('pointerdown', e => {
        e.preventDefault(); selected = x.id; paintPanel();
        const before = JSON.stringify(edits), sx = x.x, sy = x.y, c = viewCrop();
        el.setPointerCapture(e.pointerId);
        const move = m => { x.x = Math.max(0, Math.min(0.98, sx + (m.clientX - e.clientX) / R.width * c.w)); x.y = Math.max(0, Math.min(0.98, sy + (m.clientY - e.clientY) / R.height * c.h)); draw(); paintOverlay(); };
        const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); if (before !== JSON.stringify(edits)) { undoStack.push(before); redoStack.length = 0; } changed(); };
        el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
      });
      overlay.appendChild(el);
    }
  }
}
// Draw a new blur box.
overlay.addEventListener('pointerdown', e => {
  if (tool !== 'blur' || e.target !== overlay) return;
  e.preventDefault();
  const R = overlay.getBoundingClientRect();
  const f = ev => [Math.max(0, Math.min(1, (ev.clientX - R.left) / R.width)), Math.max(0, Math.min(1, (ev.clientY - R.top) / R.height))];
  const [ax, ay] = f(e);
  const ghost = document.createElement('div'); ghost.className = 'box blur sel'; overlay.appendChild(ghost);
  overlay.setPointerCapture(e.pointerId);
  let last = [ax, ay];
  const move = m => { last = f(m); const [bx, by] = last; Object.assign(ghost.style, { left: `${Math.min(ax, bx) * 100}%`, top: `${Math.min(ay, by) * 100}%`, width: `${Math.abs(bx - ax) * 100}%`, height: `${Math.abs(by - ay) * 100}%` }); };
  const up = () => {
    overlay.removeEventListener('pointermove', move); overlay.removeEventListener('pointerup', up);
    const [bx, by] = last;
    if (Math.abs(bx - ax) < 0.01 || Math.abs(by - ay) < 0.01) { ghost.remove(); return; }
    const [x0, y0] = toSrc(Math.min(ax, bx), Math.min(ay, by)), [x1, y1] = toSrc(Math.max(ax, bx), Math.max(ay, by));
    const item = { id: uid(), start: 0, end: D, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    selected = item.id;
    commit({ ...clone(), blurs: [...edits.blurs, item] });
  };
  overlay.addEventListener('pointermove', move); overlay.addEventListener('pointerup', up);
});

// ------------------------------------------------------------ timeline
const track = $('track'), lanes = $('lanes');
const X = t => `${t / D * 100}%`;
const timeAt = clientX => { const r = track.getBoundingClientRect(); return Math.max(0, Math.min(D, (clientX - r.left) / r.width * D)); };
function placePlayhead() { $('playhead').style.left = X(video.currentTime); }
function paintTimeline() {
  lanes.replaceChildren();
  const a = edits.trim?.start ?? 0, b = edits.trim?.end ?? D;
  const add = (cls, l, w, html = '') => { const d = document.createElement('div'); d.className = cls; d.style.left = X(l); d.style.width = X(w); d.innerHTML = html; lanes.appendChild(d); return d; };
  if (a > 0) add('removed', 0, a);
  if (b < D) add('removed', b, D - b);
  edits.cuts.forEach((c, i) => {
    const d = add('removed', c.start, c.end - c.start, `<button class="x" title="Put this section back" aria-label="Put this section back">${icon('x')}</button>`);
    d.querySelector('.x').onclick = e => { e.stopPropagation(); commit({ ...clone(), cuts: edits.cuts.filter((_, j) => j !== i) }); };
  });
  add('trimband', a, b - a);
  for (const [side, t] of [['l', a], ['r', b]]) {
    const h = document.createElement('div');
    h.className = `handle ${side}`; h.style.left = side === 'l' ? `calc(${X(t)} - 12px)` : X(t);
    h.title = side === 'l' ? 'Drag to trim the start' : 'Drag to trim the end';
    h.setAttribute('role', 'slider'); h.setAttribute('aria-label', side === 'l' ? 'Trim start' : 'Trim end'); h.tabIndex = 0;
    h.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); h.setPointerCapture(e.pointerId);
      const before = JSON.stringify(edits);
      const move = m => {
        const t2 = timeAt(m.clientX), cur = { start: edits.trim?.start ?? 0, end: edits.trim?.end ?? D };
        if (side === 'l') cur.start = Math.min(t2, cur.end - 0.2); else cur.end = Math.max(t2, cur.start + 0.2);
        edits = normalizeEdits({ ...edits, trim: cur.start <= 0.01 && cur.end >= D - 0.01 ? null : cur });
        seek(video, side === 'l' ? cur.start : cur.end).then(draw); paintTimeline(); paintPanel();
      };
      const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); if (before !== JSON.stringify(edits)) { undoStack.push(before); redoStack.length = 0; changed(); } };
      h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
    });
    h.addEventListener('keydown', e => {
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      e.preventDefault(); const d = (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 0.1);
      const cur = { start: edits.trim?.start ?? 0, end: edits.trim?.end ?? D };
      if (side === 'l') cur.start = Math.max(0, Math.min(cur.end - 0.2, cur.start + d)); else cur.end = Math.min(D, Math.max(cur.start + 0.2, cur.end + d));
      commit({ ...clone(), trim: cur });
    });
    lanes.appendChild(h);
  }
  for (const [kind, list] of [['text', edits.texts], ['blur', edits.blurs]]) {
    for (const it of list) {
      const bar = add(`item-bar ${kind}${it.id === selected ? ' sel' : ''}`, it.start, it.end - it.start, '<i class="e l"></i><i class="e r"></i>');
      bar.append(kind === 'text' ? (it.text || 'Text') : 'Blur');
      bar.title = `${kind === 'text' ? 'Text' : 'Blur'}: drag to move, drag the ends to change when it shows`;
      bar.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        selected = it.id; if (tool !== kind) setTool(kind); else paintAll();
        const edge = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : null;
        const before = JSON.stringify(edits), t0 = timeAt(e.clientX), s0 = it.start, e0 = it.end;
        const target = (kind === 'text' ? edits.texts : edits.blurs).find(x => x.id === it.id);
        bar.setPointerCapture(e.pointerId);
        const move = m => {
          const dt = timeAt(m.clientX) - t0;
          if (edge === 'l') target.start = Math.max(0, Math.min(e0 - 0.2, s0 + dt));
          else if (edge === 'r') target.end = Math.min(D, Math.max(s0 + 0.2, e0 + dt));
          else { const len = e0 - s0; target.start = Math.max(0, Math.min(D - len, s0 + dt)); target.end = target.start + len; }
          paintTimeline(); draw(); paintOverlay();
        };
        const up = () => { bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); if (before !== JSON.stringify(edits)) { undoStack.push(before); redoStack.length = 0; } changed(); };
        bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up);
      });
    }
  }
  placePlayhead();
}
// Click/scrub to seek; with the Cut tool, drag to select a section to remove.
track.addEventListener('pointerdown', e => {
  if (e.target.closest('.handle, .item-bar, .x')) return;
  e.preventDefault(); track.setPointerCapture(e.pointerId);
  const t0 = timeAt(e.clientX);
  let sel = null;
  if (tool === 'cut') { sel = document.createElement('div'); sel.className = 'sel-range'; lanes.appendChild(sel); }
  else { if (playing) pause(); seekTo(t0); }
  const move = m => {
    const t = timeAt(m.clientX);
    if (sel) { sel.style.left = X(Math.min(t0, t)); sel.style.width = X(Math.abs(t - t0)); seekTo(t); }
    else seekTo(t);
  };
  const up = m => {
    track.removeEventListener('pointermove', move); track.removeEventListener('pointerup', up);
    if (sel) {
      const t = timeAt(m.clientX), a = Math.min(t0, t), b = Math.max(t0, t);
      sel.remove();
      if (b - a > 0.1) commit({ ...clone(), cuts: [...edits.cuts, { start: a, end: b }] });
      else seekTo(t0);
    }
  };
  track.addEventListener('pointermove', move); track.addEventListener('pointerup', up);
});

// Thumbnails along the timeline (a second video element, so playback isn't disturbed).
(async () => {
  const v = videoFor(blob);
  await loaded(v);
  const n = Math.max(6, Math.min(16, Math.round(track.clientWidth / 100)));
  const c = document.createElement('canvas'); c.height = 56; c.width = Math.round(56 * VW / VH);
  const cg = c.getContext('2d');
  for (let i = 0; i < n; i++) {
    await seek(v, (i + 0.5) * D / n);
    cg.drawImage(v, 0, 0, c.width, c.height);
    const img = document.createElement('img'); img.alt = '';
    img.src = URL.createObjectURL(await new Promise(r => c.toBlob(r, 'image/jpeg', 0.7)));
    $('thumbs').appendChild(img);
  }
  URL.revokeObjectURL(v.src);
})();

// ------------------------------------------------------------ panel
function paintPanel() {
  $('trimStart').textContent = fmtT(edits.trim?.start ?? 0);
  $('trimEnd').textContent = fmtT(edits.trim?.end ?? D);
  $('cutList').replaceChildren(...edits.cuts.map((c, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>${fmtT(c.start)} – ${fmtT(c.end)}</span><button class="btn icon" title="Put back" aria-label="Put this section back">${icon('x')}</button>`;
    li.querySelector('button').onclick = () => commit({ ...clone(), cuts: edits.cuts.filter((_, j) => j !== i) });
    return li;
  }));
  $('blurList').replaceChildren(...edits.blurs.map((b, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>Blur ${i + 1} · ${fmtT(b.start)} – ${fmtT(b.end)}</span><button class="btn icon" title="Remove" aria-label="Remove blur ${i + 1}">${icon('trash')}</button>`;
    li.querySelector('button').onclick = () => removeItem(b.id);
    return li;
  }));
  const t = edits.texts.find(x => x.id === selected);
  $('textEdit').hidden = !t;
  if (t) {
    if (document.activeElement !== $('textValue')) $('textValue').value = t.text;
    $('textSize').value = t.size; $('textBg').checked = !!t.bg;
    $('textColors').querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', TEXT_COLORS[i] === t.color));
  }
}
function paintAll() { draw(); paintOverlay(); paintTimeline(); paintPanel(); paintMeta(); }

// ------------------------------------------------------------ export
const dlBtn = $('dlBtn'), menu = $('dlMenu');
const ICONS = { mp4: 'film', webm: 'film', gif: 'gif', wav: 'music', png: 'image' };
menu.querySelectorAll('.item').forEach(b => { b.querySelector('svg').outerHTML = icon(ICONS[b.dataset.fmt]); });
if (!CAN_MP4 && !/mp4/.test(rec.mime)) $('fmtMp4').remove(); // can't make MP4 here (Firefox)
const isMp4 = /mp4/.test(rec.mime);
menu.querySelector(`[data-fmt="${isMp4 ? 'mp4' : 'webm'}"] small`).textContent += ' · original format';
function openMenu(open) {
  menu.classList.toggle('open', open); dlBtn.setAttribute('aria-expanded', String(open));
  if (open) menu.querySelector('.item')?.focus();
}
dlBtn.onclick = e => { e.stopPropagation(); openMenu(!menu.classList.contains('open')); };
dlBtn.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); openMenu(true); } });
menu.addEventListener('keydown', e => {
  const items = [...menu.querySelectorAll('.item')], i = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); }
  if (e.key === 'Escape') { openMenu(false); dlBtn.focus(); }
});
addEventListener('click', e => { if (!e.target.closest('.dl')) openMenu(false); });
menu.addEventListener('click', e => { const b = e.target.closest('.item'); if (b) { openMenu(false); exportAs(b.dataset.fmt); } });

let exporting = null;
async function exportAs(fmt) {
  if (exporting) return;
  if (playing) pause();
  const name = ext => buildFilename(settings.filenameTemplate, rec, ext);
  if (fmt === 'png') return save(await framePng(video, edits), name('png'));
  const same = (fmt === 'mp4' && isMp4) || (fmt === 'webm' && /webm/.test(rec.mime));
  if (same && !hasEdits(edits)) return save(blob, name(fmt));
  const ctrl = new AbortController();
  const label = { mp4: 'Making MP4…', webm: 'Making WebM…', gif: 'Making GIF…', wav: 'Extracting audio…' }[fmt];
  const t = toast(label, 0);
  const cancel = document.createElement('button'); cancel.className = 'btn ghost'; cancel.textContent = 'Cancel';
  cancel.style.cssText = 'color: inherit; height: 28px; pointer-events: auto;'; cancel.onclick = () => ctrl.abort();
  t.el.appendChild(cancel); t.el.parentElement.style.pointerEvents = 'none';
  exporting = ctrl;
  const onProgress = p => t.progress(p, `${label} ${Math.round(p * 100)}%`);
  try {
    let out;
    if (fmt === 'gif') {
      if (editedDuration(edits, D) > 120 && !confirm('This GIF will be very large (over 2 minutes). Continue?')) throw new DOMException('Cancelled', 'AbortError');
      out = await renderGif(blob, edits, { onProgress, signal: ctrl.signal });
    } else if (fmt === 'wav') out = await renderWav(blob, edits, { onProgress });
    else {
      if (fmt !== 'mp4' && fmt !== 'webm') return;
      t.el.firstChild.nodeValue = `${label} (plays through once)`;
      out = await renderVideo([{ blob, edits }], { format: fmt, onProgress, signal: ctrl.signal });
    }
    cancel.remove();
    await save(out.blob, name(fmt));
    t.done(`Saved ${name(fmt)}`, 2500);
  } catch (e) {
    cancel.remove();
    t.done(e.name === 'AbortError' ? 'Cancelled' : `Couldn’t export: ${e.message || e}`, 3500);
  } finally {
    exporting = null;
    await seek(video, video.currentTime); draw();
  }
}
async function save(b, filename) {
  const url = URL.createObjectURL(b);
  if (CAN_DOWNLOAD) {
    try { await chrome.downloads.download({ url, filename, saveAs: !!settings.saveAs, conflictAction: 'uniquify' }); }
    catch (e) { if (!/cancel/i.test(String(e))) throw e; }
  } else {
    const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

$('del').onclick = async () => {
  if (!confirm(`Delete “${rec.title}”? This cannot be undone.`)) return;
  await deleteRecording(id);
  location.href = 'library.html';
};

// ------------------------------------------------------------ keyboard
addEventListener('keydown', e => {
  const typing = e.target.closest('input, textarea, select');
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); redo(); return; }
  if (typing) return;
  if (e.key === ' ' || e.key === 'k') { e.preventDefault(); playing ? pause() : play(); }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    if (e.target.closest('.handle')) return;
    e.preventDefault(); if (playing) pause();
    seekTo(video.currentTime + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : e.altKey ? 1 / 30 : 1));
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); removeItem(selected); }
  else if (e.key === 'Escape') { if (selected) { selected = null; paintAll(); } else if (tool) setTool(tool); }
});

paintPlay();
paintAll();
requestAnimationFrame(placeOverlay);

// Test hooks.
window.rs = { getEdits: () => edits, setEdits: e => commit(e), exportAs, duration: D, video, seekTo, play, pause, setTool };
