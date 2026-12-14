// Wires a Recorder to extension messaging. Used by the offscreen document (Chrome) and by the
// recorder page (camera recordings everywhere; screen recordings in Firefox and Safari).
// The service worker sends {target: 'recorder', cmd}; state changes go back as {type: 'rec-state'}.
import { Recorder } from './recorder.js';
import { putRecording, deleteRecording } from './db.js';

export function hostRecorder(onLocalState) {
  const rec = new Recorder(st => {
    chrome.runtime.sendMessage({ type: 'rec-state', ...st }).catch(() => {});
    onLocalState?.(st);
  });
  const prepare = async opts => {
    // A placeholder, so a recording interrupted by a crash can be recovered (background.js).
    await putRecording({ id: opts.rid, title: opts.title || 'Recording', url: opts.url || '', createdAt: opts.createdAt,
      state: 'recording', source: opts.mode, duration: 0, ...(opts.private ? { private: true } : {}) });
    const res = await rec.prepare(opts);
    if (!res.ok) await deleteRecording(opts.rid).catch(() => {});
    return res;
  };
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.target !== 'recorder') return;
    if (msg.rid && rec.opts?.rid && msg.rid !== rec.opts.rid && msg.cmd !== 'prepare') return;
    const run = {
      prepare: () => prepare(msg.opts),
      go: () => rec.go(),
      pause: () => rec.pause(),
      resume: () => rec.resume(),
      stop: () => rec.stop().then(r => ({ ok: true, id: r?.id || null })),
      cancel: () => rec.cancel(),
      status: () => ({ state: rec.state, elapsed: rec.elapsed, rid: rec.opts?.rid }),
    }[msg.cmd];
    if (!run) return;
    Promise.resolve().then(run).then(r => sendResponse(r ?? { ok: true }), e => sendResponse({ ok: false, error: String(e?.message || e) }));
    return true;
  });
  return { rec, prepare };
}
