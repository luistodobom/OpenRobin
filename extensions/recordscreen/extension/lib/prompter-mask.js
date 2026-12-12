// Keeps the teleprompter window out of whole-screen recordings.
//
// Browsers have no way to exclude a window from screen capture, so the recorder paints it out:
// it keeps a "plate" (the last pixels seen where the teleprompter isn't) and draws the plate
// over the teleprompter in every frame. What's behind the window therefore looks frozen until
// the window moves away.
//
// Where the window is in the video is measured, not guessed: the window turns solid magenta for
// a moment and is looked up in the captured frame. That also tells whether it is on the recorded
// screen at all.
//   • Open before recording starts: it's located before the countdown, and steps aside once so
//     the plate gets the real pixels behind it.
//   • Opened while recording: the video holds its last frame (about a second) while the window
//     appears and is located. The plate already has what was there before.
//
// While it moves, the position the browser reports is behind the video, so it can't be used: the
// window's edge would show, and worse, get into the plate and stay. Instead the window wears two
// small colour marks, which are looked up in every frame before that same frame is painted. The
// plate only learns from frames where they were found (or the window is known to be gone).
import { sleep } from './util.js';

export const CHANNEL = 'recordscreen-prompter';
const MARGIN = 36;      // window shadow and rounding, in screen points
const SNAP = 500;       // ms between spare copies of the plate, see `older`
const LOST = 1500;      // ms without learning after the marks were last seen
const CELL = 8;         // size of a mark's cells in screen points; a mark is 6 cells wide
const HOLD = 600;       // ms a place stays covered after the window left it (capture lags behind)

/** The box of pixels that turned magenta between two ImageData of the same size, or null. */
export function findFlash(before, after) {
  const { width: w, height: h, data: b } = after, a = before.data;
  const magenta = (d, i) => d[i] > 180 && d[i + 2] > 180 && d[i + 1] < 120;
  let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) {
    if (!magenta(b, i) || magenta(a, i)) continue;
    n++;
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  return n > 400 && n > box.w * box.h * 0.85 ? box : null; // a solid rectangle, nothing in front
}

export const MARKS = { a: 'MGMGMG', b: 'MMGGMM' }; // M magenta, G green; pages/prompter.html

/**
 * Finds the marks in an image scaled so that a cell is 4 px. Returns the centres
 * { a: {x, y} | null, b: … } in image pixels.
 */
export function findMarks({ data: d, width: w, height: h }) {
  // 1 magenta, 2 green, 0 anything else
  const is = i => { const r = d[i], g = d[i + 1], b = d[i + 2]; return r > 150 && b > 150 && g < 140 && r - g > 80 && b - g > 80 ? 1 : g > 150 && g - r > 60 && g - b > 60 ? 2 : 0; };
  const sum = { a: [0, 0, 0], b: [0, 0, 0] }, first = {};
  for (let y = 0; y < h; y++) for (let x = 2; x < w - 20; x++) {
    const i = (y * w + x) * 4;
    // Starts with magenta, third cell: magenta (a) or green (b).
    if (is(i) !== 1) continue;
    const c3 = is(i + 32); if (!c3) continue;
    const id = c3 === 1 ? 'a' : 'b', want = id === 'a' ? [2, 1, 2, 1, 2] : [1, 2, 2, 1, 1];
    if (want.some((c, n) => is(i + (n + 1) * 16) !== c)) continue;
    const f = first[id] ||= { x, y };
    if (Math.abs(x - f.x) > 5 || y - f.y > 6) continue;
    const s = sum[id]; s[0] += x; s[1] += y; s[2]++;
  }
  // x is the middle of the first cell; the mark's centre is 2.5 cells further.
  const centre = s => s[2] ? { x: s[0] / s[2] + 10.5, y: s[1] / s[2] + 0.5 } : null;
  return { a: centre(sum.a), b: centre(sum.b) };
}

export class PrompterMask {
  constructor() {
    this.rect = null; this.held = []; this.map = null; this.status = ''; this.live = false;
    this.ch = new BroadcastChannel(CHANNEL);
    this.ch.onmessage = ({ data: m }) => {
      if (m.to !== 'recorder') return;
      if (m.type === 'rect') this.moved(m);
      if (m.type === 'marks') this.marks = m.marks;
      if (m.type === 'opening') this.freeze();
      if (m.type === 'hello') this.setStatus(this.status, this.ok);
      if (m.type === 'done') this.done?.();
    };
  }

  send(cmd, extra = {}) { this.ch.postMessage({ to: 'prompter', cmd, ...extra }); }
  setStatus(text, ok = true) { this.status = text; this.ok = ok; this.send('status', { text, ok, marks: !!this.map }); }

  moved({ rect, screen }) {
    const old = this.rect;
    this.screen = screen;
    this.rect = rect;
    if (!old) { if (rect && this.live) this.appeared(); return; }
    if (rect && rect.x === old.x && rect.y === old.y && rect.w === old.w && rect.h === old.h) return;
    // While it is dragged the video and the reported position are out of step: cover more.
    const drift = rect ? Math.min(200, Math.max(Math.abs(rect.x - old.x), Math.abs(rect.y - old.y))) : 0;
    const until = performance.now() + HOLD;
    this.held.push({ rect: old, pad: drift, until });
    if (rect) this.held.push({ rect, pad: drift, until });
  }

  /** Called once the captured video plays, before the countdown. */
  async start(video) {
    this.video = video;
    this.send('where');
    for (let i = 0; i < 24 && !this.rect; i++) await sleep(25);
    const there = !!this.rect;
    if (there) await this.locate(true);
    this.live = true;
    if (!there && this.rect) this.appeared();
  }

  /** The window showed up while recording: opened, restored or uncovered. */
  async appeared() {
    // It was on screen a moment before it could say so, and may be in the plate by now.
    if (!this.snap) { this.restore(); if (!this.map) this.freeze(); }
    if (this.map) { await sleep(150); this.unfreeze(); return; }
    if (this.locating) return;
    this.locating = true;
    await this.locate(false);
    this.locating = false;
    this.unfreeze();
  }

  /** The video holds its last clean frame until unfreeze(). */
  freeze() {
    if (!this.plate || !this.live) return;
    this.snap ||= copy(this.plate);
    clearTimeout(this.thaw);
    this.thaw = setTimeout(() => this.unfreeze(), 6000); // never came up
  }
  unfreeze() { clearTimeout(this.thaw); this.snap = null; }

  /** Goes back to the plate as it was at least SNAP ms ago, before the window was there. */
  restore() {
    const old = this.older || this.newer;
    if (!old || !this.plate || old.width !== this.plate.width) return;
    if (!this.map) { this.pg.drawImage(old, 0, 0); return; }
    for (const a of this.areas(old.width, old.height)) this.pg.drawImage(old, a.x, a.y, a.w, a.h, a.x, a.y, a.w, a.h);
  }

  async locate(aside) {
    try { await this.calibrate(this.video, aside); }
    catch { this.map = null; this.setStatus('Visible in this recording', false); }
  }

  /** Runs `cmd` in the teleprompter and waits until it says it's done. */
  async ask(cmd, extra) {
    const done = new Promise(r => { this.done = r; });
    this.send(cmd, extra);
    await Promise.race([done, sleep(2500)]);
    this.done = null;
  }

  /** Finds the window in the captured video; `aside` also gets a clean plate. */
  async calibrate(video, aside) {
    const W = video.videoWidth, H = video.videoHeight;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true, alpha: false });
    const grab = () => { g.drawImage(video, 0, 0, W, H); return g.getImageData(0, 0, W, H); };
    await this.ask('front');
    await sleep(350);
    const before = grab();
    let box = null;
    try {
      await this.ask('flash', { on: true });
      for (let i = 0; i < 15 && !box; i++) { await sleep(100); box = findFlash(before, grab()); }
    } finally { await this.ask('flash', { on: false }); }
    const r = this.rect, k = this.screen && W / this.screen.w;
    if (!box || !r) { this.setStatus('On another screen, so not recorded. Keep it there', true); return false; }
    // The window is as big as it should be at this scale, so nothing covers part of it.
    if (Math.abs(box.w - r.w * k) > Math.max(24 * k, r.w * k * 0.05) || box.h > r.h * k * 1.05) {
      this.setStatus('Visible in this recording', false); return false;
    }
    this.map = { k, ox: box.x + box.w / 2 - (r.x + r.w / 2) * k, oy: box.y + box.h - (r.y + r.h) * k, W, H };
    // From here on it wears its marks.
    this.setStatus('Hidden from this recording');
    this.seenAt = 0;
    for (let i = 0; i < 30 && !this.seenAt; i++) await sleep(50);
    const tracked = !!this.seenAt;
    const hidden = () => this.setStatus(tracked ? 'Hidden from this recording' : 'Hidden from this recording while you don’t move it', tracked);
    if (!aside) { hidden(); return true; }
    await this.ask('aside');
    await sleep(HOLD + 400);
    const n = this.rect, gap = 2 * MARGIN;
    const clear = !n || n.x >= r.x + r.w + gap || n.x + n.w + gap <= r.x || n.y >= r.y + r.h + gap || n.y + n.h + gap <= r.y;
    await this.ask('back');
    await sleep(250);
    if (!clear) { // it never uncovered what's behind it, so there is nothing to paint it out with
      this.map = null; this.setStatus('Visible in this recording', false); return false;
    }
    hidden();
    return true;
  }

  /** The window's box in video pixels, found by its marks in the frame on `canvas`, or null. */
  track(canvas) {
    const k = this.map?.k, m = this.marks;
    if (!k || !m) return null;
    const f = 4 / (CELL * k); // a cell is 4 px
    const w = Math.round(canvas.width * f), h = Math.round(canvas.height * f);
    if (!this.small || this.small.width !== w || this.small.height !== h) {
      this.small = document.createElement('canvas'); this.small.width = w; this.small.height = h;
      this.sg = this.small.getContext('2d', { alpha: false, willReadFrequently: false });
    }
    this.sg.drawImage(canvas, 0, 0, w, h);
    const { a, b } = findMarks(this.sg.getImageData(0, 0, w, h));
    if (!a && !b) return null;
    const W = this.rect?.w || this.box?.w / k, H = this.rect?.h || this.box?.h / k;
    let x0, y0, x1, y1;
    if (a) { x0 = a.x / f - m.a.x * k; y0 = a.y / f - m.a.y * k; }
    if (b) { x1 = b.x / f + m.b.x * k; y1 = b.y / f + m.b.y * k; }
    if (!a) { x0 = x1 - W * k; y0 = y1 - H * k; }
    if (!b) { x1 = x0 + W * k; y1 = y0 + H * k; }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }

  /** What to cover in this frame, and whether the rest of it may go into the plate. */
  look(canvas, now) {
    const { width: W, height: H } = canvas;
    const box = this.track(canvas);
    const grow = b => {
      const p = MARGIN * this.map.k;
      const x0 = Math.max(0, Math.floor(b.x - p)), y0 = Math.max(0, Math.floor(b.y - p));
      return { x: x0, y: y0, w: Math.min(W, Math.ceil(b.x + b.w + p)) - x0, h: Math.min(H, Math.ceil(b.y + b.h + p)) - y0 };
    };
    if (box) {
      this.seenAt = now; this.box = box; this.held = [];
      return { areas: [grow(box)].filter(a => a.w > 0 && a.h > 0), learn: true };
    }
    // Covered by another window, closing, or on its way to or from the Dock.
    const areas = this.areas(W, H);
    const lost = !!this.seenAt && now - this.seenAt < (this.rect ? LOST : HOLD);
    if (lost && this.map) { const a = grow(this.box); if (a.w > 0 && a.h > 0) areas.push(a); }
    return { areas, learn: !lost };
  }

  /** Covered areas in video pixels. */
  areas(W, H) {
    const m = this.map;
    if (!m) return [];
    if (W !== m.W || H !== m.H) { // another screen was picked while recording
      this.map = null; this.setStatus('Visible in this recording', false); return [];
    }
    const now = performance.now();
    this.held = this.held.filter(a => a.until > now);
    return [...this.held, ...(this.rect ? [{ rect: this.rect, pad: 0 }] : [])].map(({ rect: r, pad }) => {
      const p = MARGIN + pad;
      const x0 = Math.max(0, Math.floor((r.x - p) * m.k + m.ox)), y0 = Math.max(0, Math.floor((r.y - p) * m.k + m.oy));
      const x1 = Math.min(W, Math.ceil((r.x + r.w + p) * m.k + m.ox)), y1 = Math.min(H, Math.ceil((r.y + r.h + p) * m.k + m.oy));
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }).filter(a => a.w > 0 && a.h > 0);
  }

  /** Paints the window out of the frame just drawn on `canvas`, and updates the plate. */
  apply(g, canvas) {
    const { width: W, height: H } = canvas;
    if (this.plate && (this.plate.width !== W || this.plate.height !== H)) { this.plate = this.older = this.newer = null; this.unfreeze(); }
    const now = performance.now();
    const { areas, learn } = this.look(canvas, now);
    if (this.plate) for (const a of areas) g.drawImage(this.plate, a.x, a.y, a.w, a.h, a.x, a.y, a.w, a.h);
    if (!this.plate) { this.plate = copy(canvas); this.pg = this.plate.getContext('2d'); }
    // Frozen and not located yet: the window is in this frame, so the plate stays as it is.
    else if (learn && (this.map || !this.snap)) this.pg.drawImage(canvas, 0, 0);
    if (this.snap) { g.drawImage(this.snap, 0, 0); return; }
    if (this.live && learn && !this.rect && now - (this.seenAt || 0) > LOST && now - (this.snapAt || 0) > SNAP) { this.snapAt = now; this.older = this.newer; this.newer = copy(canvas); }
  }

  close() { this.live = false; this.unfreeze(); this.setStatus(''); this.ch.close(); this.map = this.plate = this.pg = this.older = this.newer = null; }
}

function copy(src) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  c.getContext('2d', { alpha: false }).drawImage(src, 0, 0);
  return c;
}
