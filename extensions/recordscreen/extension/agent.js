// In-page tools for a recording, injected into the recorded tab with chrome.scripting:
//   • the countdown;
//   • a small control bar: elapsed time, pause/resume, stop & save, cancel, drawing tools,
//     mouse emphasis (click rings, spotlight), collapse;
//   • a drawing layer (pen, highlighter, rectangle, arrow, eraser, clear);
//   • the camera bubble (tab recordings), an extension iframe so camera access stays with
//     the extension and never with the website.
// Everything lives in one closed shadow root on <html>; restore() removes it all and puts
// the page back exactly as it was.
(() => {
  if (window.__rsAgent) return;
  const api = window.__rsAgent = {};
  const host = document.createElement('recordscreen-ui');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'closed' });
  const ICON = {
    pause: '<path d="M9 5.5v13M15 5.5v13"/>',
    play: '<path d="M7 4.5v15l12-7.5z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    pen: '<path d="M3 17c2-5.6 4-10 6.2-10 2.6 0-.6 11 2.8 11 2.8 0 3.6-9 6.4-9 1.6 0 2.4 1.8 2.6 3.8"/>',
    highlight: '<path d="m9 11-5 5v4h4l5-5"/><path d="m9 11 4-4 4 4-4 4z"/><path d="m13 7 3-3 4 4-3 3"/>',
    rect: '<rect x="4" y="5" width="16" height="14" rx="1.5"/>',
    arrow: '<path d="M5 19 19 5M10 5h9v9"/>',
    eraser: '<path d="m7 20-3.5-3.5a1.5 1.5 0 0 1 0-2.1L13.4 4.5a1.5 1.5 0 0 1 2.1 0l4 4a1.5 1.5 0 0 1 0 2.1L11 19.1"/><path d="M7 20h13M9 11l5 5"/>',
    clear: '<path d="M6 6l12 12M18 6 6 18"/>',
    spotlight: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
    click: '<path d="m9 9 10 4-4 1.5L13.5 19z"/><path d="M5.5 5.5 4 4M9 4V2M4 9H2M13 5.5 14.5 4M5.5 13 4 14.5"/>',
    collapse: '<path d="m15 6-6 6 6 6"/>',
    expand: '<path d="m9 6 6 6-6 6"/>',
    camera: '<rect x="2.5" y="6" width="13" height="12" rx="2"/><path d="m15.5 10.5 6-3.5v10l-6-3.5"/>',
  };
  const svg = n => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[n]}</svg>`;
  root.innerHTML = `<style>
    :host { color-scheme: light dark; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .count { position: fixed; inset: 0; display: grid; place-items: center; background: rgba(0,0,0,.35); pointer-events: auto;
      font: 500 120px/1 system-ui, sans-serif; color: #fff; text-shadow: 0 2px 12px rgba(0,0,0,.4); }
    .count small { display: block; font-size: 15px; font-weight: 400; text-align: center; margin-top: 16px; opacity: .9; }
    .count .cancel { margin-top: 20px; font: 500 13px system-ui; color: #fff; background: rgba(255,255,255,.15); border: 1px solid rgba(255,255,255,.5); border-radius: 18px; height: 36px; padding: 0 16px; cursor: pointer; }
    canvas.draw { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; }
    canvas.draw.on { pointer-events: auto; cursor: crosshair; }
    canvas.draw.erase { cursor: cell; }
    .bar { position: fixed; left: 16px; bottom: 16px; display: flex; align-items: center; gap: 2px; padding: 4px; pointer-events: auto;
      background: #292a2d; color: #e3e3e3; border-radius: 22px; box-shadow: 0 2px 6px 2px rgba(0,0,0,.25), 0 1px 2px rgba(0,0,0,.4);
      font: 500 13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; user-select: none; touch-action: none; }
    .grip { width: 10px; align-self: stretch; cursor: grab; border-radius: 4px; margin-right: 2px;
      background: radial-gradient(circle, #8e918f 1px, transparent 1.4px) 0 0 / 5px 5px; opacity: .6; }
    .time { display: flex; align-items: center; gap: 6px; padding: 0 10px 0 6px; font-variant-numeric: tabular-nums; min-width: 64px; }
    .dot { width: 9px; height: 9px; border-radius: 50%; background: #f28b82; animation: blink 1.2s steps(1) infinite; }
    .paused .dot { background: #8e918f; animation: none; }
    @keyframes blink { 50% { opacity: .35; } }
    button { all: unset; width: 36px; height: 36px; display: grid; place-items: center; border-radius: 50%; cursor: pointer; color: inherit; position: relative; }
    button:hover { background: rgba(227,227,227,.1); }
    button:focus-visible { outline: 2px solid #a8c7fa; outline-offset: -2px; }
    button.on { background: #004a77; color: #c2e7ff; }
    button.stop { color: #f28b82; }
    svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; }
    .stop svg rect { fill: currentColor; }
    .sep { width: 1px; height: 20px; background: rgba(255,255,255,.15); margin: 0 4px; }
    .colors { display: flex; gap: 4px; padding: 0 4px; }
    .colors i { width: 16px; height: 16px; border-radius: 50%; cursor: pointer; box-shadow: inset 0 0 0 1px rgba(255,255,255,.3); }
    .colors i.on { box-shadow: 0 0 0 2px #292a2d, 0 0 0 4px #a8c7fa; }
    .collapsed .tools, .collapsed .colors, .collapsed .sep { display: none; }
    .ring { position: fixed; width: 36px; height: 36px; margin: -18px 0 0 -18px; border-radius: 50%; border: 3px solid #fbbc04;
      background: rgba(251,188,4,.25); pointer-events: none; animation: ring .5s ease-out forwards; }
    @keyframes ring { from { transform: scale(.3); opacity: 1; } to { transform: scale(1.4); opacity: 0; } }
    .spot { position: fixed; inset: 0; pointer-events: none; }
    .cam { position: fixed; width: 200px; height: 200px; border-radius: 50%; overflow: hidden; pointer-events: auto; cursor: grab;
      box-shadow: 0 2px 8px rgba(0,0,0,.35); background: #202124; touch-action: none; }
    .cam.rounded { border-radius: 16px; }
    .cam iframe { width: 100%; height: 100%; border: 0; pointer-events: none; display: block; }
    .cam .size { position: absolute; right: 6px; bottom: 6px; width: 16px; height: 16px; cursor: nwse-resize; }
    .cam.rounded .size { right: 2px; bottom: 2px; }
    .warn { position: fixed; left: 16px; bottom: 68px; max-width: 360px; padding: 10px 14px; border-radius: 8px; background: #e3e3e3; color: #1f1f1f;
      font: 13px/1.45 system-ui, sans-serif; box-shadow: 0 2px 6px rgba(0,0,0,.3); pointer-events: auto; }
    @media (prefers-reduced-motion: reduce) { .dot, .ring { animation: none; } }
  </style>
  <canvas class="draw"></canvas>
  <canvas class="spot" hidden></canvas>
  <div class="count" hidden><div><div class="n"></div><small>Recording starts…</small><div style="text-align:center"><button class="cancel">Cancel</button></div></div></div>
  <div class="cam" hidden><iframe allow="camera; microphone" title="Camera"></iframe><svg class="size" viewBox="0 0 16 16"><path d="M14 6v8H6M14 10v4h-4" stroke="#fff" stroke-width="1.5"/></svg></div>
  <div class="warn" hidden role="status"></div>
  <div class="bar" hidden role="toolbar" aria-label="Recording controls">
    <span class="grip" title="Move"></span>
    <span class="time" aria-live="off"><span class="dot"></span><span class="t">0:00</span></span>
    <button class="pause" title="Pause (Alt+Shift+Space)" aria-label="Pause">${svg('pause')}</button>
    <button class="stop" title="Stop and save (Alt+Shift+R)" aria-label="Stop and save">${svg('stop')}</button>
    <button class="cancelRec" title="Cancel and discard" aria-label="Cancel and discard">${svg('trash')}</button>
    <span class="sep"></span>
    <span class="tools" style="display:contents">
      <button data-tool="pen" title="Pen" aria-label="Pen">${svg('pen')}</button>
      <button data-tool="highlight" title="Highlighter" aria-label="Highlighter">${svg('highlight')}</button>
      <button data-tool="rect" title="Rectangle" aria-label="Rectangle">${svg('rect')}</button>
      <button data-tool="arrow" title="Arrow" aria-label="Arrow">${svg('arrow')}</button>
      <button data-tool="eraser" title="Eraser" aria-label="Eraser">${svg('eraser')}</button>
      <button class="clear" title="Clear drawings" aria-label="Clear drawings">${svg('clear')}</button>
      <span class="colors" role="group" aria-label="Colour"></span>
      <span class="sep"></span>
      <button class="clickRings" title="Highlight clicks" aria-label="Highlight clicks" aria-pressed="false">${svg('click')}</button>
      <button class="spotlight" title="Spotlight the cursor" aria-label="Spotlight the cursor" aria-pressed="false">${svg('spotlight')}</button>
      <button class="camToggle" title="Show or hide the camera" aria-label="Camera" hidden>${svg('camera')}</button>
    </span>
    <button class="collapse" title="Fewer tools" aria-label="Fewer tools">${svg('collapse')}</button>
  </div>`;
  const $ = s => root.querySelector(s);
  (document.documentElement || document.body).appendChild(host);

  // ------------------------------------------------------------ state
  let state = 'countdown', settings = {}, color = '#ef4444', tool = null;
  const shapes = []; let drawing = null;
  const COLORS = ['#ef4444', '#fbbc04', '#34a853', '#4285f4', '#ffffff', '#000000'];
  const send = cmd => chrome.runtime.sendMessage({ type: 'control', cmd }).catch(() => {});
  const fmt = s => { s = Math.max(0, s | 0); const h = s / 3600 | 0, m = (s / 60 | 0) % 60, x = s % 60; return (h ? `${h}:${String(m).padStart(2, '0')}` : m) + ':' + String(x).padStart(2, '0'); };

  // ------------------------------------------------------------ drawing layer
  const cv = $('canvas.draw'), g = cv.getContext('2d');
  function fit() {
    const d = devicePixelRatio || 1;
    cv.width = innerWidth * d; cv.height = innerHeight * d;
    g.setTransform(d, 0, 0, d, 0, 0); redraw();
    const sp = $('canvas.spot'); sp.width = innerWidth; sp.height = innerHeight;
  }
  function paint(s) {
    g.save();
    g.strokeStyle = s.color; g.lineCap = 'round'; g.lineJoin = 'round';
    if (s.type === 'pen' || s.type === 'highlight') {
      g.lineWidth = s.type === 'pen' ? 4 : 22; g.globalAlpha = s.type === 'pen' ? 1 : .35;
      if (s.type === 'highlight') g.globalCompositeOperation = 'multiply';
      g.beginPath(); s.pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke();
    } else if (s.type === 'rect') {
      g.lineWidth = 4; g.strokeRect(Math.min(s.x1, s.x2), Math.min(s.y1, s.y2), Math.abs(s.x2 - s.x1), Math.abs(s.y2 - s.y1));
    } else if (s.type === 'arrow') {
      g.lineWidth = 4; g.fillStyle = s.color;
      const a = Math.atan2(s.y2 - s.y1, s.x2 - s.x1), L = 18;
      g.beginPath(); g.moveTo(s.x1, s.y1); g.lineTo(s.x2 - Math.cos(a) * L * .6, s.y2 - Math.sin(a) * L * .6); g.stroke();
      g.beginPath(); g.moveTo(s.x2, s.y2);
      g.lineTo(s.x2 - L * Math.cos(a - .45), s.y2 - L * Math.sin(a - .45));
      g.lineTo(s.x2 - L * Math.cos(a + .45), s.y2 - L * Math.sin(a + .45)); g.closePath(); g.fill();
    }
    g.restore();
  }
  function redraw() { g.clearRect(0, 0, cv.width, cv.height); for (const s of shapes) paint(s); if (drawing) paint(drawing); }
  function near(s, x, y) {
    const d = 12;
    if (s.pts) return s.pts.some(([a, b]) => Math.hypot(a - x, b - y) < d + (s.type === 'highlight' ? 10 : 0));
    const x0 = Math.min(s.x1, s.x2), x1 = Math.max(s.x1, s.x2), y0 = Math.min(s.y1, s.y2), y1 = Math.max(s.y1, s.y2);
    if (s.type === 'rect') return x >= x0 - d && x <= x1 + d && y >= y0 - d && y <= y1 + d && !(x > x0 + d && x < x1 - d && y > y0 + d && y < y1 - d);
    const len = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) || 1;
    const t = Math.max(0, Math.min(1, ((x - s.x1) * (s.x2 - s.x1) + (y - s.y1) * (s.y2 - s.y1)) / (len * len)));
    return Math.hypot(x - (s.x1 + t * (s.x2 - s.x1)), y - (s.y1 + t * (s.y2 - s.y1))) < d;
  }
  cv.addEventListener('pointerdown', e => {
    if (!tool) return;
    e.preventDefault(); cv.setPointerCapture(e.pointerId);
    const x = e.clientX, y = e.clientY;
    if (tool === 'eraser') { const i = shapes.findLastIndex(s => near(s, x, y)); if (i >= 0) { shapes.splice(i, 1); redraw(); } drawing = { type: 'erasing' }; return; }
    drawing = tool === 'pen' || tool === 'highlight' ? { type: tool, color, pts: [[x, y]] } : { type: tool, color, x1: x, y1: y, x2: x, y2: y };
  });
  cv.addEventListener('pointermove', e => {
    if (!drawing) return;
    const x = e.clientX, y = e.clientY;
    if (drawing.type === 'erasing') { const i = shapes.findLastIndex(s => near(s, x, y)); if (i >= 0) { shapes.splice(i, 1); redraw(); } return; }
    if (drawing.pts) drawing.pts.push([x, y]); else { drawing.x2 = x; drawing.y2 = y; }
    redraw();
  });
  const endDraw = () => {
    if (drawing && drawing.type !== 'erasing' && (drawing.pts ? drawing.pts.length > 1 : Math.hypot(drawing.x2 - drawing.x1, drawing.y2 - drawing.y1) > 4)) shapes.push(drawing);
    drawing = null; redraw();
  };
  cv.addEventListener('pointerup', endDraw); cv.addEventListener('pointercancel', endDraw);
  function setTool(t) {
    tool = tool === t ? null : t;
    root.querySelectorAll('[data-tool]').forEach(b => { b.classList.toggle('on', b.dataset.tool === tool); b.setAttribute('aria-pressed', String(b.dataset.tool === tool)); });
    cv.classList.toggle('on', !!tool); cv.classList.toggle('erase', tool === 'eraser');
  }
  root.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $('.clear').onclick = () => { shapes.length = 0; redraw(); };
  const colors = $('.colors');
  for (const c of COLORS) {
    const i = document.createElement('i'); i.style.background = c; i.title = c; i.setAttribute('role', 'button'); i.tabIndex = 0;
    i.onclick = () => { color = c; colors.querySelectorAll('i').forEach(x => x.classList.toggle('on', x === i)); chrome.storage.sync.set({ penColor: c }).catch(() => {}); };
    i.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); i.click(); } };
    colors.appendChild(i);
  }
  addEventListener('resize', fit); fit();
  const onKey = e => { if (e.key === 'Escape' && tool) { setTool(tool); e.stopPropagation(); } };
  addEventListener('keydown', onKey, true);

  // ------------------------------------------------------------ mouse emphasis
  let rings = false, spot = false, mx = -999, my = -999;
  const onDown = e => {
    if (!rings || e.composedPath().includes(host)) return;
    const r = document.createElement('div'); r.className = 'ring'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    root.appendChild(r); setTimeout(() => r.remove(), 600);
  };
  const sp = $('canvas.spot'), sg = sp.getContext('2d');
  function paintSpot() {
    sg.clearRect(0, 0, sp.width, sp.height);
    if (!spot) return;
    sg.fillStyle = 'rgba(0,0,0,.45)'; sg.fillRect(0, 0, sp.width, sp.height);
    const grd = sg.createRadialGradient(mx, my, 50, mx, my, 90);
    grd.addColorStop(0, 'rgba(0,0,0,1)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
    sg.globalCompositeOperation = 'destination-out'; sg.fillStyle = grd;
    sg.beginPath(); sg.arc(mx, my, 90, 0, Math.PI * 2); sg.fill(); sg.globalCompositeOperation = 'source-over';
  }
  const onMove = e => { mx = e.clientX; my = e.clientY; if (spot) requestAnimationFrame(paintSpot); };
  addEventListener('pointerdown', onDown, true);
  addEventListener('pointermove', onMove, true);
  const toggle = (btn, on) => { btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); };
  $('.clickRings').onclick = () => { rings = !rings; toggle($('.clickRings'), rings); chrome.storage.sync.set({ clickRings: rings }).catch(() => {}); };
  $('.spotlight').onclick = () => { spot = !spot; toggle($('.spotlight'), spot); sp.hidden = !spot; paintSpot(); chrome.storage.sync.set({ spotlight: spot }).catch(() => {}); };

  // ------------------------------------------------------------ control bar
  const bar = $('.bar');
  $('.pause').onclick = () => send(state === 'paused' ? 'resume' : 'pause');
  $('.stop').onclick = () => send('stop');
  $('.cancelRec').onclick = () => { if (confirm('Discard this recording?')) send('cancel'); };
  $('.collapse').onclick = () => {
    const c = bar.classList.toggle('collapsed');
    $('.collapse').innerHTML = svg(c ? 'expand' : 'collapse');
    $('.collapse').title = c ? 'More tools' : 'Fewer tools';
    if (c && tool) setTool(tool);
  };
  $('.count .cancel').onclick = () => send('cancel');
  // Drag the bar by its grip.
  dragger($('.grip'), bar);
  function dragger(handle, el, onEnd) {
    handle.addEventListener('pointerdown', e => {
      e.preventDefault(); handle.setPointerCapture(e.pointerId);
      const r = el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
      const move = m => {
        const x = Math.max(0, Math.min(innerWidth - r.width, m.clientX - dx)), y = Math.max(0, Math.min(innerHeight - r.height, m.clientY - dy));
        Object.assign(el.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
      };
      const up = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); onEnd?.(); };
      handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up);
    });
  }
  function paintState(st, elapsed) {
    state = st;
    bar.classList.toggle('paused', st === 'paused');
    $('.t').textContent = st === 'saving' ? 'Saving…' : fmt(elapsed);
    $('.pause').innerHTML = svg(st === 'paused' ? 'play' : 'pause');
    $('.pause').title = st === 'paused' ? 'Resume (Alt+Shift+Space)' : 'Pause (Alt+Shift+Space)';
    $('.pause').setAttribute('aria-label', st === 'paused' ? 'Resume' : 'Pause');
    if (st === 'recording' || st === 'paused') $('.count').hidden = true;
  }

  // ------------------------------------------------------------ camera bubble
  const cam = $('.cam');
  const SIZES = { small: 140, medium: 200, large: 280 };
  function showCamera(s) {
    const size = SIZES[s.cameraSize] || 200;
    cam.classList.toggle('rounded', s.cameraShape === 'rounded');
    const [v, h] = (s.cameraCorner || 'bottom-left').split('-');
    Object.assign(cam.style, { width: size + 'px', height: size + 'px', [h]: '24px', [v]: v === 'bottom' ? '72px' : '24px' });
    $('.cam iframe').src = chrome.runtime.getURL(`pages/camera.html?mirror=${s.mirrorCamera ? 1 : 0}`);
    cam.hidden = false;
    $('.camToggle').hidden = false; toggle($('.camToggle'), true);
  }
  $('.camToggle').onclick = () => { cam.hidden = !cam.hidden; toggle($('.camToggle'), !cam.hidden); };
  dragger(cam, cam);
  $('.cam .size').addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
    const r = cam.getBoundingClientRect();
    const move = m => { const s = Math.max(96, Math.min(560, Math.max(m.clientX - r.left, m.clientY - r.top))); cam.style.width = cam.style.height = s + 'px'; };
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  });

  // ------------------------------------------------------------ messages
  let countdownTimer;
  const onMsg = msg => {
    if (msg.type === 'agent-init') {
      settings = msg.settings || {};
      color = settings.penColor || color;
      colors.querySelectorAll('i').forEach((x, i) => x.classList.toggle('on', COLORS[i] === color));
      rings = !!settings.clickRings; toggle($('.clickRings'), rings);
      spot = !!settings.spotlight; toggle($('.spotlight'), spot); sp.hidden = !spot;
      bar.hidden = !settings.showControls;
      if (msg.camera) showCamera(settings);
      if (msg.warning === 'micBlocked') { const w = $('.warn'); w.textContent = 'Microphone access is blocked, so this recording has no narration.'; w.hidden = false; setTimeout(() => { w.hidden = true; }, 6000); }
      if (msg.countdown > 0) {
        let n = msg.countdown; const c = $('.count'); c.hidden = false; $('.count .n').textContent = n;
        clearInterval(countdownTimer);
        countdownTimer = setInterval(() => { n--; if (n <= 0) { clearInterval(countdownTimer); c.hidden = true; } else $('.count .n').textContent = n; }, 1000);
        paintState('countdown', 0);
      } else paintState(msg.state || 'recording', msg.elapsed || 0);
    } else if (msg.type === 'rec-state') paintState(msg.state, msg.elapsed);
    else if (msg.type === 'agent-remove') restore();
  };
  chrome.runtime.onMessage.addListener(onMsg);

  function restore() {
    clearInterval(countdownTimer);
    chrome.runtime.onMessage.removeListener(onMsg);
    removeEventListener('resize', fit);
    removeEventListener('keydown', onKey, true);
    removeEventListener('pointerdown', onDown, true);
    removeEventListener('pointermove', onMove, true);
    $('.cam iframe').src = 'about:blank';
    host.remove();
    delete window.__rsAgent;
  }
  api.restore = restore;
  // Test hooks (the shadow root is closed).
  api.click = name => { const b = root.querySelector(`[data-tool="${name}"]`) || root.querySelector(`.bar .${name}`); b?.click(); return !!b; };
  api.rect = name => { const b = root.querySelector(`[data-tool="${name}"]`) || root.querySelector(`.bar .${name}`); const r = b?.getBoundingClientRect(); return r && { x: r.x, y: r.y, w: r.width, h: r.height }; };
  api.debug = () => ({ shapes: shapes.length, tool, rings, spot, bar: !bar.hidden, camera: !cam.hidden, state });
})();
