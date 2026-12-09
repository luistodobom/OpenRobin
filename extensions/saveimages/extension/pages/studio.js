// Image editor: rotate, flip, crop, resize and convert, then save.
//   ?src=<url> | ?session=1 (long data URL in storage.session) | ?capture=1 (Safari area capture)
//   &to=jpg|png|webp  preselects the format (right-click "Save image as…" lands here when the
//                      image's site first needs to be allowed)
import { hydrateIcons, toast, icon } from './icons.js';
import { getSettings, SEARCH_ENGINES } from '../lib/settings.js';
import { baseName, folderFor, clean, formatBytes } from '../lib/images.js';
import { fetchImage, loadImage, canvasToBlob, canEncodeWebp, saveWithLink, originsFor } from '../lib/save.js';
import { CAN_DOWNLOAD } from '../lib/platform.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const settings = await getSettings();
const view = $('view'), ctx = view.getContext('2d');

let src = params.get('src') || '';
let name = 'image';
let source = null;           // decoded original (canvas)
let rot = 0, flipH = false, flipV = false;
let crop = null;             // {x,y,w,h} in oriented-image pixels
let outW = 0, outH = 0, lock = true;
let cropping = false;

if (!canEncodeWebp()) $('format').querySelector('[value="webp"]').remove();

function state(kind, title, text = '', allow = null) {
  $('state').hidden = !kind;
  $('wrap').hidden = !!kind;
  if (!kind) return;
  $('stateIcon').innerHTML = kind === 'loading' ? '<div class="spinner"></div>' : icon('info');
  $('stateTitle').textContent = title;
  $('stateText').textContent = text;
  $('allow').hidden = !allow;
  if (allow) { $('allow').textContent = allow.label; $('allow').onclick = allow.run; }
}

async function open() {
  state('loading', 'Opening image…');
  let blob;
  try {
    if (params.has('session')) { src = (await chrome.storage.session.get('studioSrc')).studioSrc || ''; }
    if (params.has('capture')) {
      const cap = await chrome.runtime.sendMessage({ type: 'take-capture' });
      if (!cap) return state('error', 'Nothing to show', 'The capture was already opened.');
      const shot = (await loadImage(await (await fetch(cap.shot)).blob())).img;
      const k = shot.naturalWidth / cap.rect.vw;
      const c = document.createElement('canvas');
      c.width = Math.round(cap.rect.w * k); c.height = Math.round(cap.rect.h * k);
      c.getContext('2d').drawImage(shot, Math.round(cap.rect.x * k), Math.round(cap.rect.y * k), c.width, c.height, 0, 0, c.width, c.height);
      source = c; name = cap.name.replace(/\.png$/, '');
      return ready('png');
    }
    if (!src) return state('error', 'No image to edit');
    name = baseName(src);
    blob = await fetchImage(src);
  } catch (e) {
    // Most likely the browser hasn't allowed reading images from this site yet.
    const origins = originsFor([src]);
    if (origins.length && !(await chrome.permissions.contains({ origins }))) {
      const host = origins[0].replace(/^\w+:\/\/|\/\*$/g, '');
      return state('access', `Allow SaveImages to read images from ${host}`, 'Editing and converting need the image’s pixels, which the browser only shares with sites you allow.', {
        label: `Allow on ${host}`,
        run: async () => { if (await chrome.permissions.request({ origins }).catch(() => false)) open(); },
      });
    }
    return state('error', 'Couldn’t open this image', e.message || String(e));
  }
  try {
    const { img, revoke } = await loadImage(blob);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || 512; c.height = img.naturalHeight || 512;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    revoke();
    source = c;
    const t = blob.type.split('/')[1]?.replace('jpeg', 'jpg');
    ready(['jpg', 'png', 'webp'].includes(t) ? t : 'png');
  } catch (e) { state('error', 'Couldn’t open this image', e.message || String(e)); }
}

function ready(fmt) {
  const to = params.get('to');
  $('format').value = [...$('format').options].some(o => o.value === to) ? to : fmt;
  $('quality').value = settings.quality;
  $('name').textContent = name;
  document.title = `${name} · Edit image`;
  $('search').hidden = !/^https?:/.test(src) || params.has('nosearch');
  state(null);
  resetEdits();
  $('save').disabled = false;
  if (to) $('save').focus();
}

// ------------------------------------------------------------------ geometry
const oriented = () => (rot % 180 ? { w: source.height, h: source.width } : { w: source.width, h: source.height });
function orientedCanvas() {
  const { w, h } = oriented();
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.translate(w / 2, h / 2);
  g.rotate(rot * Math.PI / 180);
  g.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  g.drawImage(source, -source.width / 2, -source.height / 2);
  return c;
}
function region() { const o = oriented(); return crop || { x: 0, y: 0, w: o.w, h: o.h }; }

function draw() {
  const c = orientedCanvas();
  // Fit the preview into the stage.
  const st = $('stage').getBoundingClientRect();
  const k = Math.min(1, (st.width - 48) / c.width, (st.height - 48) / c.height);
  view.width = c.width; view.height = c.height;
  view.style.width = `${Math.round(c.width * k)}px`;
  view.style.height = `${Math.round(c.height * k)}px`;
  ctx.drawImage(c, 0, 0);
  paintCrop();
  paintSide();
}
const scale = () => view.getBoundingClientRect().width / view.width;
function paintCrop() {
  const box = $('cropBox');
  box.hidden = !crop && !cropping;
  if (box.hidden) return;
  const r = crop || region(), k = scale();
  Object.assign(box.style, { left: `${r.x * k}px`, top: `${r.y * k}px`, width: `${r.w * k}px`, height: `${r.h * k}px` });
}
function paintSide() {
  const r = region();
  $('dims').textContent = `${source.width} × ${source.height}${crop || rot || flipH || flipV ? ` → ${outW} × ${outH}` : ''}`;
  $('outW').value = outW; $('outH').value = outH;
  const fmt = $('format').value;
  $('qualityRow').hidden = fmt === 'png';
  $('qOut').textContent = `${Math.round($('quality').value * 100)}%`;
  for (const b of document.querySelectorAll('.scales button')) b.classList.toggle('on', Math.abs(outW - r.w * Number(b.dataset.s)) < 1);
  $('lock').setAttribute('aria-pressed', String(lock));
}
function setOut(w, h) { outW = Math.max(1, Math.round(w)); outH = Math.max(1, Math.round(h)); }
function resetSize() { const r = region(); setOut(r.w, r.h); }
function resetEdits() { rot = 0; flipH = flipV = false; crop = null; setCropping(false); resetSize(); draw(); }

$('rotL').onclick = () => { rot = (rot + 270) % 360; crop = null; resetSize(); draw(); };
$('rotR').onclick = () => { rot = (rot + 90) % 360; crop = null; resetSize(); draw(); };
$('flipH').onclick = () => { if (rot % 180) flipV = !flipV; else flipH = !flipH; crop = null; draw(); };
$('flipV').onclick = () => { if (rot % 180) flipH = !flipH; else flipV = !flipV; crop = null; draw(); };
$('reset').onclick = resetEdits;
addEventListener('resize', () => source && draw());

// ------------------------------------------------------------------ crop
function setCropping(on) {
  cropping = on;
  $('crop').setAttribute('aria-pressed', String(on));
  $('stage').classList.toggle('cropping', on);
  if (source) paintCrop();
}
$('crop').onclick = () => setCropping(!cropping);
let drag = null;
$('wrap').addEventListener('pointerdown', e => {
  if (!cropping && !crop) return;
  const handle = e.target.dataset?.h;
  const k = scale(), b = view.getBoundingClientRect();
  const p = { x: (e.clientX - b.left) / k, y: (e.clientY - b.top) / k };
  if (!cropping && !handle && !e.target.closest('.crop')) return;
  e.preventDefault();
  $('wrap').setPointerCapture(e.pointerId);
  setCropping(true);
  if (handle) drag = { mode: handle, start: p, r: { ...crop } };
  else if (crop && e.target.closest('.crop')) drag = { mode: 'move', start: p, r: { ...crop } };
  else drag = { mode: 'new', start: p };
});
$('wrap').addEventListener('pointermove', e => {
  if (!drag) return;
  const k = scale(), b = view.getBoundingClientRect(), o = oriented();
  const p = { x: Math.min(o.w, Math.max(0, (e.clientX - b.left) / k)), y: Math.min(o.h, Math.max(0, (e.clientY - b.top) / k)) };
  const s = drag.start, r = drag.r;
  if (drag.mode === 'new') crop = { x: Math.min(s.x, p.x), y: Math.min(s.y, p.y), w: Math.abs(p.x - s.x), h: Math.abs(p.y - s.y) };
  else if (drag.mode === 'move') crop = { ...r, x: Math.min(o.w - r.w, Math.max(0, r.x + p.x - s.x)), y: Math.min(o.h - r.h, Math.max(0, r.y + p.y - s.y)) };
  else {
    let x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
    if (drag.mode.includes('w')) x1 = p.x; else x2 = p.x;
    if (drag.mode.includes('n')) y1 = p.y; else y2 = p.y;
    crop = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  }
  crop = { x: Math.round(crop.x), y: Math.round(crop.y), w: Math.max(1, Math.round(crop.w)), h: Math.max(1, Math.round(crop.h)) };
  resetSize(); paintCrop(); paintSide();
});
$('wrap').addEventListener('pointerup', () => {
  if (drag && crop && (crop.w < 4 || crop.h < 4)) { crop = null; resetSize(); paintSide(); }
  drag = null; paintCrop();
});
addEventListener('keydown', e => {
  if (e.key === 'Escape' && cropping) { setCropping(false); }
  if (e.key === 'Enter' && cropping && document.activeElement === document.body) setCropping(false);
});

// ------------------------------------------------------------------ size & format
$('outW').addEventListener('input', e => { const w = Number(e.target.value) || 1, r = region(); setOut(w, lock ? w * r.h / r.w : outH); paintSide(); });
$('outH').addEventListener('input', e => { const h = Number(e.target.value) || 1, r = region(); setOut(lock ? h * r.w / r.h : outW, h); paintSide(); });
$('lock').onclick = () => { lock = !lock; if (lock) { const r = region(); setOut(outW, outW * r.h / r.w); } paintSide(); };
document.querySelector('.scales').addEventListener('click', e => { const v = Number(e.target.dataset?.s); if (!v) return; const r = region(); setOut(r.w * v, r.h * v); paintSide(); });
$('format').onchange = paintSide;
$('quality').oninput = paintSide;

function render() {
  const r = region(), c = orientedCanvas();
  const out = document.createElement('canvas');
  out.width = outW; out.height = outH;
  const g = out.getContext('2d');
  g.imageSmoothingQuality = 'high';
  if ($('format').value === 'jpg') { g.fillStyle = '#fff'; g.fillRect(0, 0, outW, outH); }
  g.drawImage(c, r.x, r.y, r.w, r.h, 0, 0, outW, outH);
  return out;
}

$('save').onclick = async () => {
  const fmt = $('format').value;
  $('save').disabled = true;
  try {
    const blob = await canvasToBlob(render(), fmt, Number($('quality').value));
    const file = `${clean(name, 100) || 'image'}.${fmt}`;
    if (CAN_DOWNLOAD) {
      const folder = folderFor(settings, { url: params.get('page') || src, title: params.get('title') || '' });
      const url = URL.createObjectURL(blob);
      const tab = await chrome.tabs.getCurrent().catch(() => null);
      const res = await chrome.runtime.sendMessage({ type: 'download', url, path: `${folder ? folder + '/' : ''}${file}`, saveAs: settings.saveAs, incognito: !!tab?.incognito });
      if (res?.error) throw new Error(res.error);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else saveWithLink(blob, file);
    toast(`Saved ${file} (${formatBytes(blob.size)})`);
  } catch (e) { toast(`Couldn’t save: ${e.message || e}`, 5000); }
  $('save').disabled = false;
};

$('copy').onclick = async () => {
  try {
    const blob = await canvasToBlob(render(), 'png');
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    toast('Image copied');
  } catch (e) { toast(`Couldn’t copy: ${e.message || e}`); }
};
$('search').onclick = () => {
  const engine = SEARCH_ENGINES[settings.searchEngine] || SEARCH_ENGINES.google;
  chrome.tabs.create({ url: engine.url(src) });
};

await open();
globalThis.siStudio = { get: () => ({ rot, flipH, flipV, crop, outW, outH, w: source?.width, h: source?.height }), render };
