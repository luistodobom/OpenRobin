// Screenshots of devices in the preview tab.
//
// The browser screenshots the visible part of the tab (tabs.captureVisibleTab). So the devices
// to capture are briefly laid out alone in the tab, as large as fits (up to their own pixel
// density), captured, then cut out: with the frame, the device outline is masked so the
// background around it is transparent; screen only gives the screen as a plain rectangle.
import { fillSilhouette } from '../lib/frames.js';

const nextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function captureDevices(list, { frame = true, format = 'png', onLayout, others = list } = {}) {
  const body = document.body, devices = document.getElementById('devices'), stage = document.getElementById('stage');
  const scroll = [stage.scrollLeft, stage.scrollTop];
  body.classList.add('capturing');
  body.classList.toggle('shot-screen', !frame);
  for (const i of others) i.el.classList.toggle('skip', !list.includes(i));
  devices.style.flexWrap = 'nowrap';
  try {
    const gap = 32, pad = 24;
    const box = i => frame ? { W: i.geo.W, H: i.geo.H } : { W: i.geo.screen.w, H: i.geo.screen.h };
    const W = innerWidth - 2 * pad - gap * (list.length - 1), H = innerHeight - 2 * pad;
    let s = Math.min(W / list.reduce((a, i) => a + box(i).W, 0), H / Math.max(...list.map(i => box(i).H)));
    // No point going past the devices' own pixel density.
    s = Math.min(s, Math.max(1, Math.max(...list.map(i => i.dev.dpr)) / devicePixelRatio));
    onLayout(s);
    stage.scrollTo(0, 0);
    await nextFrame(); await nextFrame(); await sleep(350); // let the framed pages re-render at this size

    const tab = await chrome.tabs.getCurrent();
    const url = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    const img = new Image();
    img.src = url;
    await img.decode();
    const ratio = img.naturalWidth / innerWidth;

    const parts = list.map(i => ({ i, r: (frame ? i.body : i.screen).getBoundingClientRect() }));
    const x0 = Math.min(...parts.map(p => p.r.left)), y0 = Math.min(...parts.map(p => p.r.top));
    const x1 = Math.max(...parts.map(p => p.r.right)), y1 = Math.max(...parts.map(p => p.r.bottom));
    const out = document.createElement('canvas');
    out.width = Math.round((x1 - x0) * ratio); out.height = Math.round((y1 - y0) * ratio);
    const ctx = out.getContext('2d');
    if (format === 'jpeg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height); }
    for (const { i, r } of parts) {
      const w = Math.round(r.width * ratio), h = Math.round(r.height * ratio);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const cx = c.getContext('2d');
      cx.drawImage(img, Math.round(r.left * ratio), Math.round(r.top * ratio), w, h, 0, 0, w, h);
      if (frame) {
        // Keep only the device itself: transparent around the frame.
        cx.globalCompositeOperation = 'destination-in';
        fillSilhouette(cx, i.geo, w / i.geo.W);
      }
      ctx.drawImage(c, Math.round((r.left - x0) * ratio), Math.round((r.top - y0) * ratio));
    }
    const type = `image/${format}`;
    return {
      canvas: out,
      blob: () => new Promise(res => out.toBlob(res, type, format === 'png' ? undefined : 0.92)),
      png: () => new Promise(res => out.toBlob(res, 'image/png')),
    };
  } finally {
    body.classList.remove('capturing', 'shot-screen');
    for (const i of others) i.el.classList.remove('skip');
    devices.style.flexWrap = '';
    onLayout();
    stage.scrollTo(scroll[0], scroll[1]);
  }
}
