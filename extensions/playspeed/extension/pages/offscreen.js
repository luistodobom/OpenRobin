// Chrome only: Tab audio mode. Plays a captured tab's sound through the same pitch shifter,
// vocal reducer, equalizer and volume as the in-page engine (content/dsp.js).
// Capturing a tab mutes it, so this document is what you hear while the mode is on.
const chains = new Map(); // tabId -> { ctx, stream, node, low, mid, high, gain }

async function start(tabId, streamId, fx) {
  stop(tabId);
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
    video: false,
  });
  const ctx = new AudioContext({ latencyHint: 'playback' });
  await ctx.audioWorklet.addModule('../content/dsp.js');
  const src = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'playspeed');
  const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 250;
  const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.8;
  const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 4000;
  const gain = ctx.createGain();
  src.connect(node); node.connect(low); low.connect(mid); mid.connect(high); high.connect(gain); gain.connect(ctx.destination);
  const c = { ctx, stream, node, low, mid, high, gain };
  chains.set(tabId, c);
  apply(tabId, fx);
  stream.getAudioTracks()[0]?.addEventListener('ended', () => {
    stop(tabId);
    chrome.runtime.sendMessage({ type: 'ps:offEnded', tabId }).catch(() => {});
  });
}
function apply(tabId, fx = {}) {
  const c = chains.get(tabId); if (!c) return;
  const t = c.ctx.currentTime;
  c.node.port.postMessage({ ratio: fx.ratio ?? 1, vocal: fx.vocal ?? 0 });
  c.low.gain.setTargetAtTime(fx.eq?.low || 0, t, 0.02);
  c.mid.gain.setTargetAtTime(fx.eq?.mid || 0, t, 0.02);
  c.high.gain.setTargetAtTime(fx.eq?.high || 0, t, 0.02);
  c.gain.gain.setTargetAtTime(fx.volume ?? 1, t, 0.02);
}
function stop(tabId) {
  const c = chains.get(tabId); if (!c) return;
  chains.delete(tabId);
  c.stream.getTracks().forEach(t => t.stop());
  c.ctx.close().catch(() => {});
}
chrome.runtime.onMessage.addListener((m, _s, reply) => {
  if (m?.type === 'ps:offStart') {
    start(m.tabId, m.streamId, m.fx).then(() => reply({ ok: true }), e => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (m?.type === 'ps:offFx') apply(m.tabId, m.fx);
  if (m?.type === 'ps:offStop') stop(m.tabId);
  return false;
});
