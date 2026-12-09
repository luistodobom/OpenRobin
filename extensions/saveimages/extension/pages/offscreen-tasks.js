// DOM tasks of the background: run in Chrome's offscreen document and in Firefox's
// background page. Results are blob URLs for chrome.downloads.
import { prepare, loadImage } from '../lib/save.js';

export async function runTask(msg) {
  if (msg.type === 'prepare') {
    const res = await prepare(msg.jobs, msg.opts, pct => chrome.runtime.sendMessage({ type: 'save-progress', job: msg.job, pct }).catch(() => {}));
    return { files: res.files.map(f => ({ url: URL.createObjectURL(f.blob), name: f.name, bytes: f.blob.size })), failed: res.failed };
  }
  if (msg.type === 'crop') {
    const blob = await (await fetch(msg.shot)).blob();
    const { img, revoke } = await loadImage(blob);
    const r = msg.rect, k = img.naturalWidth / r.vw; // screenshot pixels per CSS pixel
    const c = document.createElement('canvas');
    c.width = Math.round(r.w * k); c.height = Math.round(r.h * k);
    c.getContext('2d').drawImage(img, Math.round(r.x * k), Math.round(r.y * k), c.width, c.height, 0, 0, c.width, c.height);
    revoke();
    const out = await new Promise(res => c.toBlob(res, 'image/png'));
    return { url: URL.createObjectURL(out), w: c.width, h: c.height };
  }
  if (msg.type === 'revoke') { for (const u of msg.urls) URL.revokeObjectURL(u); return {}; }
  throw new Error(`Unknown task ${msg.type}`);
}
