// Test only (see prompterHidden in run.mjs): a simulated screen for the offscreen document.
// Stripes, a white bar that grows along the bottom (so frames differ), and the teleprompter's
// window as a red rectangle with its two marks (lib/prompter-mask.js). As on a real Mac, the
// video is ahead of what the recorder is told: positions reach it 400 ms late.
(() => {
  const Real = BroadcastChannel, K = 2;
  let shown = { rect: null, flash: false, marks: null }, now = shown;
  const push = x => { const v = now = { ...now, ...x }; setTimeout(() => { shown = v; }, 80); };
  const spy = new Real('recordscreen-prompter');
  spy.onmessage = ({ data: m }) => {
    if (m.type === 'opening') push({ rect: { x: 40, y: 40, w: 520, h: 360 } }); // on screen before its script runs
    if (m.type === 'rect') push({ rect: m.rect });
    if (m.type === 'marks') push({ marks: m.marks });
    if (m.cmd === 'flash') push({ flash: m.on });
  };
  spy.postMessage({ to: 'prompter', cmd: 'where' });
  globalThis.BroadcastChannel = class extends Real {
    set onmessage(f) {
      super.onmessage = e => { if (e.data.type === 'rect') setTimeout(() => f(e), 400); else f(e); };
    }
    postMessage(m) { if (m.cmd === 'flash') push({ flash: m.on }); super.postMessage(m); }
  };
  navigator.mediaDevices.getDisplayMedia = async () => {
    const W = 1600 * K, H = 1000 * K, c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), t0 = performance.now();
    setInterval(() => {
      for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#205090' : '#40a060'; g.fillRect(i * W / 16, 0, W / 16 + 1, H); }
      const r = shown.rect;
      if (r && localStorage.fakeOnScreen) {
        g.fillStyle = '#ff0000'; g.fillRect(r.x * K, r.y * K, r.w * K, r.h * K);
        if (shown.flash) { g.fillStyle = '#ea33f7'; g.fillRect(r.x * K, (r.y + 28) * K, r.w * K, (r.h - 28) * K); }
        const mark = (cx, cy, colors) => [...colors].forEach((c, i) => { g.fillStyle = c === 'M' ? '#ea33f7' : '#75fb4c'; g.fillRect((cx - 24 + i * 8) * K, (cy - 4) * K, 8 * K, 8 * K); });
        if (shown.marks) { const { a, b } = shown.marks; mark(r.x + a.x, r.y + a.y, 'MGMGMG'); mark(r.x + r.w - b.x, r.y + r.h - b.y, 'MMGGMM'); }
      }
      g.fillStyle = '#000'; g.fillRect(0, H - 40, W, 40);
      g.fillStyle = '#fff'; g.fillRect(0, H - 40, (performance.now() - t0) / 15000 * W, 40);
    }, 25);
    const st = c.captureStream(30), t = st.getVideoTracks()[0], o = t.getSettings.bind(t);
    t.getSettings = () => ({ ...o(), displaySurface: 'monitor' });
    return st;
  };
})();
