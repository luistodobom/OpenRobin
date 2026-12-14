// A short, soft two-note chime for new-post notifications, synthesized with Web Audio
// (no audio file, nothing downloaded). Runs where there is a DOM: Chrome's offscreen
// document, or Firefox's background page.
export async function chime() {
  const Ctx = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Ctx) return;
  const ctx = new Ctx();
  const t0 = ctx.currentTime + 0.02;
  for (const [freq, at] of [[880, 0], [1318.5, 0.12]]) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, t0 + at);
    g.gain.linearRampToValueAtTime(0.18, t0 + at + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + at + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + at); o.stop(t0 + at + 0.65);
  }
  await new Promise(r => setTimeout(r, 900));
  await ctx.close();
}
