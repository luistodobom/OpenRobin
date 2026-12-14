// The engine's home: Chrome's offscreen document (pages/host.html), or the downloads tab opened
// with ?host=1 in Firefox and Safari. Receives jobs from the background, runs them, reports
// progress, and saves the result (chrome.downloads where this context has it, through the
// background from Chrome's offscreen document, or an <a download> link in Safari).
import { runJob, Stopper, Cancelled, UserError } from './engine.js';
import { fetchBytes } from './net.js';
import { downloadPath } from './util.js';

const running = new Map(); // id → Stopper
const blobUrls = new Set();
const OFFSCREEN = location.pathname.endsWith('/host.html');

async function save(blob, filename, job) {
  const url = URL.createObjectURL(blob);
  blobUrls.add(url);
  if (OFFSCREEN) {
    const r = await chrome.runtime.sendMessage({ type: 'host-save', url, filename, directory: job.directory, saveAs: job.saveAs });
    if (r?.error) throw new UserError(`Couldn’t save the file: ${r.error}`);
    if (r?.cancelled) throw new Cancelled();
    return { name: r?.name || filename, size: blob.size, downloadId: r?.downloadId ?? null };
  }
  if (chrome.downloads?.download) { // Firefox
    const opts = { url, filename: downloadPath(job.directory, filename), saveAs: !!job.saveAs, conflictAction: 'uniquify' };
    if (job.incognito) opts.incognito = true;
    const id = await chrome.downloads.download(opts);
    await new Promise(resolve => {
      const on = d => { if (d.id === id && d.state && d.state.current !== 'in_progress') { chrome.downloads.onChanged.removeListener(on); resolve(); } };
      chrome.downloads.onChanged.addListener(on);
    });
    const [it] = await chrome.downloads.search({ id });
    if (it?.state === 'interrupted') { if (it.error === 'USER_CANCELED') throw new Cancelled(); throw new UserError(`Couldn’t save the file (${it.error}).`); }
    setTimeout(() => { URL.revokeObjectURL(url); blobUrls.delete(url); }, 1000);
    return { name: it?.filename.split(/[\\/]/).pop() || filename, size: blob.size, downloadId: id };
  }
  // Safari: no downloads API.
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => { URL.revokeObjectURL(url); blobUrls.delete(url); }, 120000);
  return { name: filename, size: blob.size, downloadId: null };
}

async function runDirect(job, stopper, progress) {
  // Safari only: fetch a plain media file and save it (the browser's own downloads aren't available).
  let total = 0;
  const u8 = await fetchBytes(job.url, { signal: stopper.signal, onBytes: n => { total = n; progress({ bytes: n, step: 'Downloading…' }); } });
  return { files: [await save(new Blob([u8]), `${job.filename}.${job.ext || 'mp4'}`, job)], bytes: total };
}

async function start(job) {
  const stopper = new Stopper();
  running.set(job.id, stopper);
  const progress = p => chrome.runtime.sendMessage({ type: 'host-progress', id: job.id, progress: p }).catch(() => {});
  try {
    const res = job.kind === 'direct'
      ? await runDirect(job, stopper, progress)
      : await runJob(job, { fetch: fetchBytes, stopper, progress, save: (b, n) => save(b, n, job) });
    await chrome.runtime.sendMessage({ type: 'host-done', id: job.id, files: res.files });
  } catch (e) {
    const cancelled = e instanceof Cancelled || (stopper.reason === 'cancel');
    const error = e instanceof UserError ? e.message : `Something went wrong: ${e?.message || e}`;
    if (!cancelled) console.error(e);
    await chrome.runtime.sendMessage({ type: 'host-error', id: job.id, cancelled, error }).catch(() => {});
  } finally {
    running.delete(job.id);
    window.dispatchEvent(new Event('sv-jobs-changed'));
  }
}

export const hostBusy = () => running.size > 0;

export function initHost() {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.target !== 'host') return;
    if (msg.type === 'ping') { sendResponse(true); return; }
    if (msg.type === 'start') { start(msg.job); window.dispatchEvent(new Event('sv-jobs-changed')); sendResponse(true); return; }
    if (msg.type === 'stop') { sendResponse(!!running.get(msg.id)?.stop(msg.reason)); return; }
    if (msg.type === 'revoke') { if (blobUrls.delete(msg.url)) URL.revokeObjectURL(msg.url); return; }
  });
}
