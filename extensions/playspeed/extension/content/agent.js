// PlaySpeed content script: runs in every frame (and in the extension's own player page).
//
//  • finds <video> and <audio> elements and applies speed, pitch and sound settings to them;
//  • draws the speed overlay on each video (− 1.25× +); clicking the readout opens the full
//    panel (pages/panel.html) in an iframe next to it;
//  • handles the in-page keyboard shortcuts and Shift + wheel;
//  • runs A–B loops, the practice ramp, markers and saved loops;
//  • talks to panels (the toolbar popup and the in-page panel) over a port.
//
// Audio: the browser's own time-stretch changes speed (preservesPitch). Pitch, the equalizer,
// the vocal reducer and the volume boost need Web Audio, so a media element is only routed
// through an AudioContext when one of those is in use and the browser allows it (same-origin
// or CORS media, not DRM). dsp.js does the pitch shifting.
(() => {
  if (globalThis.__playspeedAgent) return;
  const D = globalThis.PS_DEFAULTS;
  const IS_TOP = window === window.top;
  const EXT_PAGE = /-extension:$/.test(location.protocol);
  const IN_PRIVATE = !!chrome.extension?.inIncognitoContext;
  const HOST = EXT_PAGE ? '' : location.hostname.replace(/^www\./, '');

  let S = JSON.parse(JSON.stringify(D));
  let ready = false;
  let disabled = false;

  // ------------------------------------------------------------------ state
  const st = {
    speed: 1, keepPitch: true, semis: 0, cents: 0, tuning: 440,
    eq: { low: 0, mid: 0, high: 0 }, vocal: 0, volume: 1,
    loop: { on: false, a: null, b: null },
    ramp: { on: false, start: 0.7, step: 0.05, target: 1, repeats: 1 },
    markers: [], clips: [], notes: '',
    tabAudio: false,
  };
  const MIN_SPEED = 0.07, MAX_SPEED = 16;
  const round2 = v => Math.round(v * 100) / 100;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const now = () => performance.now();

  const medias = new Map(); // element -> record
  let primary = null;
  let songKey = null;
  const ports = new Set();
  let ident = null; // { tabId, frameId } from the background

  // ------------------------------------------------------------------ media discovery
  function adopt(el) {
    if (!(el instanceof HTMLMediaElement) || medias.has(el)) return;
    const rec = { el, srcAt: now(), fights: [], last: null, ov: null, graph: null };
    medias.set(el, rec);
    el.addEventListener('ratechange', () => onRate(rec));
    el.addEventListener('loadstart', () => onSource(rec));
    el.addEventListener('play', () => { pickPrimary(); hello(); if (graphNeeded()) ensureGraph(rec); });
    el.addEventListener('pause', () => { hello(); pushTime(); });
    el.addEventListener('timeupdate', () => tickSaved(rec));
    el.addEventListener('loadedmetadata', () => { if (graphNeeded() && !disabled) ensureGraph(rec); if (el === primary) pushState(); });
    if (!disabled) applyRate(rec);
    if (el instanceof HTMLVideoElement && !disabled) makeOverlay(rec);
    pickPrimary();
    if (graphNeeded() && !disabled) ensureGraph(rec);
    hello();
  }
  function scan(root = document) {
    for (const el of root.querySelectorAll('video, audio')) adopt(el);
  }
  // Open shadow roots (some players live in web components).
  function scanShadows() {
    let n = 0;
    const walk = root => {
      for (const el of root.querySelectorAll('*')) {
        if (++n > 5000) return;
        if (el.shadowRoot) { scan(el.shadowRoot); walk(el.shadowRoot); }
      }
    };
    walk(document);
  }
  function prune() {
    for (const [el, rec] of medias) {
      if (!el.isConnected) { rec.ov?.host.remove(); medias.delete(el); if (primary === el) primary = null; }
    }
  }
  function score(el) {
    const r = el.getBoundingClientRect();
    const area = el instanceof HTMLVideoElement ? r.width * r.height : 0;
    return (!el.paused ? 1e9 : 0) + (el.readyState > 0 ? 1e8 : 0) + area;
  }
  function pickPrimary() {
    prune();
    let best = null, bs = -1;
    for (const el of medias.keys()) { const s = score(el); if (s > bs) { bs = s; best = el; } }
    if (best !== primary) { primary = best; checkSong(); pushState(); }
  }

  // ------------------------------------------------------------------ registration
  let helloTimer = 0;
  function hello() {
    clearTimeout(helloTimer);
    helloTimer = setTimeout(() => {
      if (EXT_PAGE && !chrome.runtime?.id) return;
      const els = [...medias.keys()];
      const info = {
        type: 'ps:hello', count: els.length,
        playing: els.some(e => !e.paused),
        score: els.length ? Math.max(...els.map(score)) : 0,
        top: IS_TOP,
      };
      try {
        chrome.runtime.sendMessage(info).then(r => { if (r) ident = r; }).catch(() => {});
      } catch { /* extension reloaded */ }
    }, 150);
  }

  // ------------------------------------------------------------------ speed
  function preserve(el, on) {
    try { el.preservesPitch = on; } catch {}
    if ('mozPreservesPitch' in el) try { el.mozPreservesPitch = on; } catch {}
    if ('webkitPreservesPitch' in el) try { el.webkitPreservesPitch = on; } catch {}
  }
  function applyRate(rec) {
    const el = rec.el;
    preserve(el, st.keepPitch);
    if (Math.abs(el.playbackRate - st.speed) > 1e-3) {
      rec.setting = true;
      try { el.playbackRate = st.speed; } catch { /* outside the browser's range */ }
    }
  }
  function onRate(rec) {
    if (disabled) return;
    const el = rec.el;
    if (rec.setting) { rec.setting = false; if (Math.abs(el.playbackRate - st.speed) < 1e-3) return; }
    if (Math.abs(el.playbackRate - st.speed) < 1e-3) return;
    // Sites often reset the speed when a new video starts; put ours back. Otherwise the user
    // changed it with the site's own menu, so follow it.
    const t = now();
    rec.fights = rec.fights.filter(x => t - x < 3000);
    if (t - rec.srcAt < 2500 && S.keepAcross && rec.fights.length < 6) {
      rec.fights.push(t);
      applyRate(rec);
      return;
    }
    st.speed = round2(el.playbackRate);
    for (const r of medias.values()) if (r !== rec) applyRate(r);
    changed('speed');
  }
  function onSource(rec) {
    rec.srcAt = now();
    rec.fights = [];
    if (disabled) return;
    if (!S.keepAcross && st.speed !== 1) { st.speed = 1; }
    applyRate(rec);
    if (rec.graph) routeGraph(rec);
    setTimeout(() => { pickPrimary(); checkSong(); }, 50);
  }
  function setSpeed(v, { flash = true } = {}) {
    st.speed = round2(clamp(v, MIN_SPEED, MAX_SPEED));
    for (const rec of medias.values()) applyRate(rec);
    changed('speed', flash);
  }
  function stepSpeed(dir) {
    const step = S.step || 0.25;
    // Snap to the step grid so 1.1 + 0.25 gives 1.25, not 1.35.
    const v = dir > 0 ? Math.floor(st.speed / step + 1e-6) * step + step : Math.ceil(st.speed / step - 1e-6) * step - step;
    setSpeed(v < MIN_SPEED ? Math.max(MIN_SPEED, st.speed / 2) : v);
  }

  // ------------------------------------------------------------------ song (per-video data)
  function songKeyFor() {
    if (EXT_PAGE) return globalThis.psPlayerKey || null;
    let u;
    try { u = new URL(location.href); } catch { return null; }
    const h = u.hostname.replace(/^(www|m|music)\./, '');
    if (/(^|\.)youtube(-nocookie)?\.com$/.test(h)) {
      const id = u.searchParams.get('v') || (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/) || [])[1];
      if (id) return `yt:${id}`;
    }
    if (h === 'youtu.be') return `yt:${u.pathname.slice(1)}`;
    const drop = /^(utm_|fbclid|gclid|si$|t$|start$|feature$|ref$|autoplay$)/;
    const q = [...u.searchParams].filter(([k]) => !drop.test(k)).sort().map(([k, v]) => `${k}=${v}`).join('&');
    return `${h}${u.pathname.replace(/\/$/, '')}${q ? `?${q}` : ''}`;
  }
  const memStore = new Map(); // private windows: nothing is written to disk
  async function loadKey(k) {
    if (IN_PRIVATE) return memStore.get(k) || null;
    try { return (await chrome.storage.local.get(k))[k] || null; } catch { return null; }
  }
  async function saveKey(k, v) {
    if (IN_PRIVATE) { if (v) memStore.set(k, v); else memStore.delete(k); return; }
    try { if (v) await chrome.storage.local.set({ [k]: v }); else await chrome.storage.local.remove(k); } catch {}
  }
  let loadingSong = null;
  async function checkSong() {
    const k = songKeyFor();
    if (!k || k === songKey) return;
    songKey = k;
    const p = loadingSong = (async () => {
      const [v, site] = await Promise.all([loadKey(`v:${k}`), S.remember === 'site' && HOST ? loadKey(`site:${HOST}`) : null]);
      if (songKey !== k) return;
      st.markers = v?.markers || [];
      st.clips = v?.clips || [];
      st.notes = v?.notes || '';
      st.loop = v?.loop ? { ...v.loop, on: false } : { on: false, a: null, b: null };
      if (S.remember === 'video' && v?.play) Object.assign(st, pickPlay(v.play));
      else if (S.remember === 'site' && site) Object.assign(st, pickPlay(site));
      else if (!S.keepAcross) Object.assign(st, { speed: 1, semis: 0, cents: 0 });
      for (const rec of medias.values()) applyRate(rec);
      applyFx();
      pushState();
      renderOverlays();
    })();
    await p;
  }
  const PLAY_KEYS = ['speed', 'keepPitch', 'semis', 'cents', 'tuning', 'eq', 'vocal', 'volume'];
  const pickPlay = o => Object.fromEntries(PLAY_KEYS.filter(k => o[k] != null).map(k => [k, o[k]]));
  let saveTimer = 0;
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      if (!songKey) return;
      const hasData = st.markers.length || st.clips.length || st.notes || st.loop.a != null;
      const v = hasData || S.remember === 'video' ? {
        markers: st.markers, clips: st.clips, notes: st.notes,
        loop: { a: st.loop.a, b: st.loop.b },
        title: titleOf(), at: Date.now(),
        ...(S.remember === 'video' ? { play: pickPlay(st) } : {}),
      } : null;
      await saveKey(`v:${songKey}`, v);
      if (S.remember === 'site' && HOST) await saveKey(`site:${HOST}`, pickPlay(st));
    }, 400);
  }
  function titleOf() {
    if (EXT_PAGE) return globalThis.psPlayerTitle || 'Local file';
    const t = (document.title || '').replace(/^\(\d+\)\s*/, '').replace(/\s*[-–|]\s*YouTube$/, '').trim();
    return t || HOST;
  }

  // ------------------------------------------------------------------ audio effects
  let actx = null, workletOK = null, gestureWait = false;
  const pitchRatio = () => 2 ** ((st.semis + st.cents / 100) / 12) * (440 / (st.tuning || 440));
  const procNeeded = () => Math.abs(pitchRatio() - 1) > 1e-4 || st.vocal > 0;
  const graphNeeded = () => !st.tabAudio && (procNeeded() || st.eq.low || st.eq.mid || st.eq.high || st.volume !== 1);
  // Why an element's sound can't go through Web Audio (the browser would output silence):
  // DRM, or a response from another origin without CORS. Same-origin URLs can still redirect
  // to another host (CDNs), so before routing one, checkTaint() makes sure.
  function blocked(el) {
    if (el.mediaKeys) return 'protected';
    const rec = medias.get(el);
    if (rec?.taint && rec.taint.src === el.currentSrc && rec.taint.v) return rec.taint.v;
    if (el.srcObject) return null;
    const src = el.currentSrc || el.src;
    if (!src || /^(blob|data|mediastream):/.test(src)) return null;
    if (el.crossOrigin != null) return null; // CORS was required, or the media wouldn't load
    try { if (new URL(src, location.href).origin === location.origin) return null; } catch {}
    return 'cors';
  }
  async function checkTaint(rec) {
    const el = rec.el, src = el.currentSrc;
    if (!src || !/^https?:/.test(src) || el.crossOrigin != null) return null;
    if (rec.taint?.src === src) return rec.taint.v;
    let v = null;
    if (el instanceof HTMLVideoElement && el.readyState >= 2 && el.videoWidth) {
      // A frame from another origin taints a canvas.
      try {
        const c = document.createElement('canvas'); c.width = c.height = 1;
        const g = c.getContext('2d'); g.drawImage(el, 0, 0, 1, 1); g.getImageData(0, 0, 1, 1);
      } catch { v = 'cors'; }
    } else {
      // Ask the server (same origin) whether the URL redirects; a redirect may leave the origin.
      try {
        let r = await fetch(src, { method: 'HEAD', redirect: 'manual', credentials: 'include', cache: 'force-cache' });
        if (r.status === 405 || r.status === 501) r = await fetch(src, { headers: { Range: 'bytes=0-0' }, redirect: 'manual', credentials: 'include' });
        if (r.type === 'opaqueredirect') v = 'cors';
      } catch { v = 'cors'; }
    }
    rec.taint = { src, v };
    return v;
  }
  function fxStatus() {
    const el = primary;
    if (st.tabAudio) return { ok: true, mode: 'tab' };
    if (!el) return { ok: false, reason: 'none' };
    const rec = medias.get(el);
    if (rec?.graph) return { ok: true, mode: rec.graph.mode };
    const b = blocked(el);
    if (b) return { ok: false, reason: b };
    if (gestureWait) return { ok: false, reason: 'gesture' };
    return { ok: true, mode: 'idle' };
  }
  async function ensureGraph(rec) {
    if (rec.graph || rec.building || blocked(rec.el)) return;
    // Wait until the element knows its source: routing an element whose source later turns out
    // to be cross-origin without CORS would silence it (and can't be undone).
    if (!rec.el.currentSrc && !rec.el.srcObject) return;
    rec.building = true;
    try {
      if (await checkTaint(rec)) return;
      actx ||= new AudioContext({ latencyHint: 'playback' });
      if (actx.state !== 'running') { try { await Promise.race([actx.resume(), new Promise(r => setTimeout(r, 400))]); } catch {} }
      if (actx.state !== 'running') {
        // The browser only starts audio after the user has interacted with the page. Never
        // route the element before that, or it would go silent.
        if (!gestureWait) {
          gestureWait = true;
          const go = () => {
            removeEventListener('pointerdown', go, true); removeEventListener('keydown', go, true);
            actx.resume().finally(() => { gestureWait = false; applyFx(); pushState(); });
          };
          addEventListener('pointerdown', go, true); addEventListener('keydown', go, true);
          pushState();
        }
        return;
      }
      if (workletOK === null) {
        try { await actx.audioWorklet.addModule(chrome.runtime.getURL('content/dsp.js')); workletOK = true; } catch { workletOK = false; }
      }
      const src = actx.createMediaElementSource(rec.el);
      let proc, setParams, mode;
      if (workletOK) {
        proc = new AudioWorkletNode(actx, 'playspeed');
        setParams = p => proc.port.postMessage(p);
        mode = 'worklet';
      } else {
        // Fallback: the same DSP on the main thread.
        const dsp = new globalThis.PSDsp(actx.sampleRate);
        proc = actx.createScriptProcessor(2048, 2, 2);
        proc.onaudioprocess = e => {
          const ins = [], outs = [];
          for (let c = 0; c < e.inputBuffer.numberOfChannels; c++) ins.push(e.inputBuffer.getChannelData(c));
          for (let c = 0; c < e.outputBuffer.numberOfChannels; c++) outs.push(e.outputBuffer.getChannelData(c));
          dsp.process(ins, outs);
        };
        setParams = p => dsp.set(p);
        mode = 'script';
      }
      const low = actx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 250;
      const mid = actx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.8;
      const high = actx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 4000;
      const gain = actx.createGain();
      low.connect(mid); mid.connect(high); high.connect(gain); gain.connect(actx.destination);
      rec.graph = { src, proc, setParams, low, mid, high, gain, mode, routed: null };
      if (globalThis.psTestBridge) { rec.graph.an = actx.createAnalyser(); rec.graph.an.fftSize = 16384; gain.connect(rec.graph.an); }
      routeGraph(rec);
    } catch (e) {
      rec.graph = null;
    } finally {
      rec.building = false;
      pushState();
    }
  }
  function routeGraph(rec) {
    const g = rec.graph; if (!g) return;
    const t = actx.currentTime;
    const p = procNeeded() && !st.tabAudio;
    g.setParams({ ratio: st.tabAudio ? 1 : pitchRatio(), vocal: st.tabAudio ? 0 : st.vocal });
    const tabNeutral = st.tabAudio;
    g.low.gain.setTargetAtTime(tabNeutral ? 0 : st.eq.low, t, 0.02);
    g.mid.gain.setTargetAtTime(tabNeutral ? 0 : st.eq.mid, t, 0.02);
    g.high.gain.setTargetAtTime(tabNeutral ? 0 : st.eq.high, t, 0.02);
    g.gain.gain.setTargetAtTime(tabNeutral ? 1 : st.volume, t, 0.02);
    if (g.routed === p) return;
    try { g.src.disconnect(); } catch {}
    try { g.proc.disconnect(); } catch {}
    if (p) { g.src.connect(g.proc); g.proc.connect(g.low); } else g.src.connect(g.low);
    g.routed = p;
  }
  function applyFx() {
    if (st.tabAudio) {
      try {
        chrome.runtime.sendMessage({ type: 'ps:tabfx', fx: { ratio: pitchRatio(), vocal: st.vocal, eq: st.eq, volume: st.volume } }).catch(() => {});
      } catch {}
    }
    for (const rec of medias.values()) {
      if (rec.graph) routeGraph(rec);
      else if (graphNeeded() && !disabled) ensureGraph(rec);
    }
  }

  // ------------------------------------------------------------------ loops, ramp, markers
  let loopTimer = 0;
  let rampAt = null;
  function syncLoopTimer() {
    const want = st.loop.on && st.loop.a != null && st.loop.b != null && st.loop.b > st.loop.a;
    if (want && !loopTimer) loopTimer = setInterval(loopTick, 25);
    if (!want && loopTimer) { clearInterval(loopTimer); loopTimer = 0; }
  }
  function loopTick() {
    const el = primary; if (!el || el.paused) return;
    const { a, b } = st.loop;
    const t = el.currentTime;
    if (t >= b - 0.01 && t - b < 1 + st.speed * 0.1) {
      el.currentTime = a;
      if (st.ramp.on) {
        rampAt = rampAt == null ? st.ramp.start : rampAt;
        const next = Math.min(st.ramp.target, round2(rampAt + st.ramp.step));
        rampAt = next;
        setSpeed(next);
      }
    }
  }
  const curTime = () => primary ? primary.currentTime : 0;
  function setLoop(a, b, on = st.loop.on) {
    if (a != null && b != null && b < a) [a, b] = [b, a];
    if (a != null && b != null && b - a < 0.05) b = a + 0.05;
    st.loop = { on, a, b };
    syncLoopTimer();
    changed('loop');
    saveSoon();
  }
  function startRamp() {
    rampAt = st.ramp.start;
    setSpeed(st.ramp.start);
    if (primary && st.loop.a != null) primary.currentTime = st.loop.a;
  }
  const uid = () => Math.random().toString(36).slice(2, 10);
  function addMarker(t = curTime(), name) {
    const m = { id: uid(), t: Math.round(t * 100) / 100, name: name || `Marker ${st.markers.length + 1}` };
    st.markers = [...st.markers, m].sort((x, y) => x.t - y.t);
    changed('markers'); saveSoon();
    return m;
  }

  // ------------------------------------------------------------------ actions
  function act(name, arg = {}) {
    const el = primary;
    switch (name) {
      case 'faster': stepSpeed(1); break;
      case 'slower': stepSpeed(-1); break;
      case 'reset': setSpeed(1); break;
      case 'pitchUp': st.semis = clamp(st.semis + 1, -12, 12); changed('pitch'); applyFx(); break;
      case 'pitchDown': st.semis = clamp(st.semis - 1, -12, 12); changed('pitch'); applyFx(); break;
      case 'loopA': setLoop(curTime(), st.loop.b != null && st.loop.b > curTime() ? st.loop.b : null, st.loop.b != null && st.loop.b > curTime()); break;
      case 'loopB': {
        const t = curTime();
        if (st.loop.a == null || t <= st.loop.a) setLoop(Math.max(0, t - 5), t, true); else setLoop(st.loop.a, t, true);
        break;
      }
      case 'loopToggle':
        if (st.loop.a == null || st.loop.b == null) { const t = curTime(); setLoop(Math.max(0, t - 5), t + 5, true); } else setLoop(st.loop.a, st.loop.b, !st.loop.on);
        break;
      case 'setLoop': setLoop(arg.a ?? st.loop.a, arg.b ?? st.loop.b, arg.on ?? st.loop.on); break;
      case 'clearLoop': setLoop(null, null, false); break;
      case 'marker': addMarker(); break;
      case 'markerRename': st.markers = st.markers.map(m => m.id === arg.id ? { ...m, name: String(arg.name).slice(0, 80) } : m); changed('markers'); saveSoon(); break;
      case 'markerMove': st.markers = st.markers.map(m => m.id === arg.id ? { ...m, t: Math.max(0, arg.t) } : m).sort((x, y) => x.t - y.t); changed('markers'); saveSoon(); break;
      case 'markerDelete': st.markers = st.markers.filter(m => m.id !== arg.id); changed('markers'); saveSoon(); break;
      case 'markerGo': { const m = st.markers.find(x => x.id === arg.id); if (m && el) el.currentTime = m.t; break; }
      case 'loopMarker': { // loop from this marker to the next one
        const i = st.markers.findIndex(x => x.id === arg.id);
        if (i < 0 || !el) break;
        const a = st.markers[i].t, b = st.markers[i + 1]?.t ?? el.duration;
        if (isFinite(b)) { setLoop(a, b, true); el.currentTime = a; }
        break;
      }
      case 'clipSave': {
        if (st.loop.a == null || st.loop.b == null) break;
        const c = { id: uid(), name: arg.name || `Loop ${st.clips.length + 1}`, a: st.loop.a, b: st.loop.b, speed: st.speed, semis: st.semis, cents: st.cents };
        st.clips = [...st.clips, c];
        changed('clips'); saveSoon();
        break;
      }
      case 'clipLoad': {
        const c = st.clips.find(x => x.id === arg.id); if (!c) break;
        st.semis = c.semis; st.cents = c.cents || 0;
        setSpeed(c.speed);
        setLoop(c.a, c.b, true);
        if (el) el.currentTime = c.a;
        applyFx();
        break;
      }
      case 'clipRename': st.clips = st.clips.map(c => c.id === arg.id ? { ...c, name: String(arg.name).slice(0, 80) } : c); changed('clips'); saveSoon(); break;
      case 'clipDelete': st.clips = st.clips.filter(c => c.id !== arg.id); changed('clips'); saveSoon(); break;
      case 'seek': if (el && isFinite(arg.t)) el.currentTime = clamp(arg.t, 0, el.duration || arg.t); break;
      case 'skip': if (el) el.currentTime = clamp(el.currentTime + arg.by, 0, el.duration || Infinity); break;
      case 'rewind': if (el) el.currentTime = Math.max(0, el.currentTime - (S.seekStep || 5)); break;
      case 'advance': if (el) el.currentTime = Math.min(el.duration || Infinity, el.currentTime + (S.seekStep || 5)); break;
      case 'playPause': if (el) { if (el.paused) el.play().catch(() => {}); else el.pause(); } break;
      case 'resetAll':
        Object.assign(st, { semis: 0, cents: 0, tuning: 440, eq: { low: 0, mid: 0, high: 0 }, vocal: 0, volume: 1, keepPitch: true });
        st.ramp.on = false;
        setLoop(st.loop.a, st.loop.b, false);
        setSpeed(1);
        applyFx();
        changed('all');
        break;
      case 'resetSound':
        Object.assign(st, { eq: { low: 0, mid: 0, high: 0 }, vocal: 0, volume: 1 });
        applyFx(); changed('sound');
        break;
      case 'panel': togglePanel(); break;
      case 'closePanel': closePanel(); break;
      case 'tabAudio': st.tabAudio = !!arg.on; applyFx(); changed('fx'); break;
      case 'tabAudioOff': st.tabAudio = false; applyFx(); changed('fx'); break;
      case 'disableSite': setDisabled(!!arg.off, true); break;
    }
    pushState();
  }
  // Patches from the panel: { speed, keepPitch, semis, cents, tuning, eq, vocal, volume, ramp, notes }
  function patch(p) {
    if ('speed' in p) setSpeed(Number(p.speed), { flash: false });
    if ('keepPitch' in p) { st.keepPitch = !!p.keepPitch; for (const rec of medias.values()) applyRate(rec); }
    for (const k of ['semis', 'cents', 'tuning', 'vocal', 'volume']) if (k in p) st[k] = Number(p[k]);
    st.semis = clamp(st.semis, -12, 12); st.cents = clamp(st.cents, -50, 50);
    st.tuning = clamp(st.tuning, 400, 480); st.vocal = clamp(st.vocal, 0, 1); st.volume = clamp(st.volume, 0, 3);
    if (p.eq) st.eq = { ...st.eq, ...p.eq };
    if (p.ramp) {
      const was = st.ramp.on;
      st.ramp = { ...st.ramp, ...p.ramp };
      if (st.ramp.on && !was) startRamp();
    }
    if ('notes' in p) { st.notes = String(p.notes).slice(0, 20000); saveSoon(); }
    if (['semis', 'cents', 'tuning', 'eq', 'vocal', 'volume'].some(k => k in p)) applyFx();
    changed('patch', 'speed' in p || 'semis' in p);
    pushState();
  }

  // Something the user sees changed: refresh the overlay, panels and remembered values.
  function changed(what, flash = true) {
    if (flash) flashOverlay();
    renderOverlays();
    pushStateSoon();
    if (['speed', 'pitch', 'patch', 'all', 'sound'].includes(what) && S.remember !== 'off') saveSoon();
  }

  // ------------------------------------------------------------------ keyboard + wheel
  function keyName(e) {
    let k = e.key;
    if (!k || ['Shift', 'Control', 'Alt', 'Meta', 'Dead', 'Unidentified'].includes(k)) return '';
    // With modifiers, use the physical key for letters and digits (Alt+A gives "å" on a Mac).
    if (e.altKey || e.ctrlKey || e.metaKey) {
      if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
      else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
    }
    if (k === ' ') k = 'Space';
    if (k.length === 1) k = k.toUpperCase();
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey && (k.length > 1 || /^[A-Z0-9]$/.test(k))) mods.push('Shift');
    if (e.metaKey) mods.push('Meta');
    return [...mods, k].join('+');
  }
  function editable(e) {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    if (!t || !(t instanceof Element)) return false;
    if (t.isContentEditable) return true;
    const tag = t.tagName;
    if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if (tag === 'INPUT') return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color', 'file', 'image'].includes(t.type);
    return t.getAttribute?.('role') === 'textbox' || t.getAttribute?.('role') === 'combobox';
  }
  addEventListener('keydown', e => {
    if (!ready || disabled || !medias.size || e.defaultPrevented && !e.isTrusted) return;
    if (editable(e)) return;
    if (e.key === 'Escape' && panel) { closePanel(); return; }
    const name = keyName(e);
    if (!name) return;
    const action = Object.keys(S.keys).find(a => S.keys[a] && S.keys[a].toUpperCase() === name.toUpperCase());
    if (!action) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    act(action);
  }, true);

  let wheelAcc = 0, wheelAt = 0;
  addEventListener('wheel', e => {
    if (!ready || disabled || !S.wheel || !e.shiftKey) return;
    const rec = videoAt(e.clientX, e.clientY);
    if (!rec) return;
    e.preventDefault();
    e.stopPropagation();
    const d = e.deltaY || e.deltaX;
    if (now() - wheelAt > 400) wheelAcc = 0;
    wheelAt = now();
    wheelAcc += e.deltaMode === 1 ? d * 33 : d;
    if (Math.abs(wheelAcc) >= 60) { act(wheelAcc < 0 ? 'faster' : 'slower'); wheelAcc = 0; }
  }, { capture: true, passive: false });
  function videoAt(x, y) {
    for (const rec of medias.values()) {
      if (!(rec.el instanceof HTMLVideoElement)) continue;
      const r = rec.el.getBoundingClientRect();
      if (r.width && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return rec;
    }
    return null;
  }

  // ------------------------------------------------------------------ overlay
  const OV_CSS = `
    :host { all: initial; }
    .bar {
      display: inline-flex; align-items: center; gap: 2px; height: 32px; padding: 0 4px;
      border-radius: 16px; background: rgba(28, 28, 28, .82); color: #fff;
      font: 500 13px/1 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 1px 3px rgba(0, 0, 0, .3); user-select: none; -webkit-user-select: none;
      transition: opacity .15s; transform-origin: top left; white-space: nowrap;
      backdrop-filter: blur(6px);
    }
    .bar.hide { opacity: 0; pointer-events: none; }
    button {
      all: unset; box-sizing: border-box; height: 26px; min-width: 26px; border-radius: 13px; display: inline-grid; place-items: center;
      cursor: pointer; color: inherit; font: inherit;
    }
    button:hover { background: rgba(255, 255, 255, .16); }
    button:active { background: rgba(255, 255, 255, .24); }
    button:focus-visible { outline: 2px solid #a8c7fa; outline-offset: 0; }
    .val { padding: 0 8px; font-variant-numeric: tabular-nums; min-width: 52px; }
    .tag { display: inline-flex; align-items: center; gap: 4px; padding: 0 6px; height: 20px; border-radius: 10px; background: rgba(168, 199, 250, .22); color: #d3e3fd; font-size: 11px; }
    .tag[hidden] { display: none; }
    svg { width: 16px; height: 16px; stroke: currentColor; fill: none; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    @media (forced-colors: active) { .bar { border: 1px solid CanvasText; } }
    @media (prefers-reduced-motion: reduce) { .bar { transition: none; } }
  `;
  const SVG = {
    minus: '<svg viewBox="0 0 24 24"><path d="M6 12h12"/></svg>',
    plus: '<svg viewBox="0 0 24 24"><path d="M12 6v12M6 12h12"/></svg>',
    loop: '<svg viewBox="0 0 24 24" style="width:13px;height:13px"><path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/></svg>',
  };
  const fmtSpeed = v => `${(Math.round(v * 100) / 100).toFixed(2)}×`;
  const fmtSemis = () => {
    const tot = st.semis + st.cents / 100;
    if (Math.abs(tot) < 0.005) return '';
    const s = st.cents ? tot.toFixed(2).replace(/\.?0+$/, '') : String(st.semis);
    return `${tot > 0 ? '+' : ''}${s} st`;
  };
  function makeOverlay(rec) {
    if (rec.ov || S.overlayMode === 'off') return;
    const host = document.createElement('playspeed-overlay');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483646;top:0;left:0;display:none;';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${OV_CSS}</style>
      <div class="bar hide" part="bar">
        <button class="minus" title="Slower" aria-label="Slower">${SVG.minus}</button>
        <button class="val" title="Speed — click for pitch, loops and more" aria-haspopup="dialog"></button>
        <button class="plus" title="Faster" aria-label="Faster">${SVG.plus}</button>
        <span class="tag pitch" hidden></span>
        <span class="tag loop" hidden title="Loop on">${SVG.loop}A–B</span>
      </div>`;
    const bar = root.querySelector('.bar');
    // Keep clicks away from the player underneath (which would pause or seek).
    for (const ev of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu', 'touchstart', 'touchend']) {
      host.addEventListener(ev, e => e.stopPropagation());
    }
    root.querySelector('.minus').addEventListener('click', () => act('slower'));
    root.querySelector('.plus').addEventListener('click', () => act('faster'));
    root.querySelector('.val').addEventListener('click', e => { if (e.altKey) act('reset'); else togglePanel(rec); });
    host.addEventListener('pointerenter', () => { rec.overOv = true; layout(); });
    host.addEventListener('pointerleave', () => { rec.overOv = false; layout(); });
    host.addEventListener('wheel', e => {
      e.preventDefault(); e.stopPropagation();
      if (now() - wheelAt > 400) wheelAcc = 0;
      wheelAt = now(); wheelAcc += e.deltaY || e.deltaX;
      if (Math.abs(wheelAcc) >= 60) { act(wheelAcc < 0 ? 'faster' : 'slower'); wheelAcc = 0; }
    }, { passive: false });
    rec.ov = { host, root, bar, val: root.querySelector('.val'), pitch: root.querySelector('.pitch'), loop: root.querySelector('.loop') };
    mount(rec);
    renderOverlay(rec);
    layout();
  }
  function mount(rec) {
    const fs = document.fullscreenElement || document.webkitFullscreenElement;
    const parent = fs && fs !== rec.el && fs.contains(rec.el) ? fs : document.documentElement;
    if (rec.ov.host.parentNode !== parent) parent.appendChild(rec.ov.host);
    if (panel && panel.rec === rec && panel.host.parentNode !== parent) parent.appendChild(panel.host);
  }
  function renderOverlay(rec) {
    const ov = rec.ov; if (!ov) return;
    ov.val.textContent = fmtSpeed(st.speed);
    const p = fmtSemis();
    ov.pitch.hidden = !p; ov.pitch.textContent = p;
    ov.loop.hidden = !(st.loop.on && st.loop.a != null && st.loop.b != null);
    const scale = { small: 0.85, normal: 1, large: 1.25 }[S.overlaySize] || 1;
    ov.bar.style.transform = scale === 1 ? '' : `scale(${scale})`;
  }
  function renderOverlays() { for (const rec of medias.values()) renderOverlay(rec); }
  function removeOverlays() { for (const rec of medias.values()) { rec.ov?.host.remove(); rec.ov = null; } closePanel(); }

  let flashUntil = 0, pointer = { x: -1, y: -1, at: 0 };
  function flashOverlay() { flashUntil = now() + 1500; layout(); setTimeout(layout, 1550); }
  let layoutQueued = false;
  function layout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => { layoutQueued = false; doLayout(); });
  }
  // The media the pointer is over: the topmost one, so a player hidden behind another
  // (a lightbox over an inline player) doesn't get an overlay too.
  function mediaUnderPointer() {
    if (pointer.x < 0) return null;
    try {
      for (const n of document.elementsFromPoint(pointer.x, pointer.y)) if (medias.has(n)) return n;
    } catch {}
    return null;
  }
  const hasSource = el => !!(el.currentSrc || el.src || el.srcObject || el.readyState);
  function doLayout() {
    const t = now();
    const under = mediaUnderPointer();
    for (const rec of medias.values()) {
      const ov = rec.ov; if (!ov) continue;
      const r = rec.el.getBoundingClientRect();
      const fs = document.fullscreenElement || document.webkitFullscreenElement;
      const usable = r.width >= 160 && r.height >= 90 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth
        && fs !== rec.el && getComputedStyle(rec.el).visibility !== 'hidden' && (hasSource(rec.el) || rec.el === primary);
      if (!usable) { ov.host.style.display = 'none'; continue; }
      mount(rec);
      const inside = pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom
        && (!under || under === rec.el);
      const hovering = rec.overOv || (inside && (pointer.held || t - pointer.at < 2500));
      const mode = S.overlayMode;
      const show = mode === 'always' || (panel && panel.rec === rec) || (t < flashUntil && rec.el === primary)
        || (mode === 'hover' && hovering) || (mode === 'change' && rec.overOv);
      ov.host.style.display = 'block';
      ov.bar.classList.toggle('hide', !show);
      const w = ov.bar.offsetWidth * ({ small: 0.85, normal: 1, large: 1.25 }[S.overlaySize] || 1);
      const h = 32 * ({ small: 0.85, normal: 1, large: 1.25 }[S.overlaySize] || 1);
      const m = 10;
      const [v, hz] = S.overlayPos.split('-');
      const top = Math.max(0, v === 'bottom' ? r.bottom - h - m - 48 : r.top + m);
      const left = Math.max(0, hz === 'left' ? r.left + m : hz === 'right' ? r.right - w - m : r.left + (r.width - w) / 2);
      ov.host.style.top = `${Math.round(Math.min(top, innerHeight - h))}px`;
      ov.host.style.left = `${Math.round(Math.min(left, innerWidth - w))}px`;
      ov.rect = { top, left, w, h, v };
    }
    if (panel) placePanel();
  }
  addEventListener('pointermove', e => { pointer = { x: e.clientX, y: e.clientY, at: now() }; if (medias.size) layout(); }, { capture: true, passive: true });
  // Players often lay an iframe (ads, click catchers) over the video; inside it this document
  // gets no pointer moves, so count the pointer as resting where it entered the iframe.
  addEventListener('pointerover', e => { if (e.target?.tagName === 'IFRAME' && medias.size) { pointer = { x: e.clientX, y: e.clientY, at: now(), held: true }; layout(); } }, { capture: true, passive: true });
  addEventListener('pointerout', e => { if (e.target?.tagName === 'IFRAME' && pointer.held) { pointer = { ...pointer, held: false, at: now() }; layout(); } }, { capture: true, passive: true });
  addEventListener('scroll', () => medias.size && layout(), { capture: true, passive: true });
  addEventListener('resize', () => medias.size && layout(), { passive: true });
  document.addEventListener('fullscreenchange', () => layout());
  document.addEventListener('webkitfullscreenchange', () => layout());
  setInterval(() => { if (medias.size) { prune(); layout(); } }, 700);

  // ------------------------------------------------------------------ in-page panel
  let panel = null;
  function togglePanel(rec) {
    rec ||= medias.get(primary) || [...medias.values()].find(r => r.ov);
    if (panel) { const same = panel.rec === rec; closePanel(); if (same) return; }
    if (!rec?.ov) return;
    if (EXT_PAGE) { globalThis.psFocusPanel?.(); return; }
    if (!ident) { hello(); setTimeout(() => ident && togglePanel(rec), 300); return; }
    primary = rec.el;
    const host = document.createElement('playspeed-panel');
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647;top:0;left:0;width:360px;height:420px;border-radius:12px;overflow:hidden;'
      + 'box-shadow:0 2px 6px 2px rgba(0,0,0,.15),0 1px 2px 0 rgba(0,0,0,.3);background:transparent;color-scheme:normal;';
    const frame = document.createElement('iframe');
    frame.src = chrome.runtime.getURL(`pages/panel.html?embed=1&tab=${ident.tabId}&frame=${ident.frameId}`);
    frame.style.cssText = 'all:initial;display:block;width:100%;height:100%;border:0;background:transparent;';
    frame.setAttribute('allow', '');
    frame.title = 'PlaySpeed';
    host.appendChild(frame);
    for (const ev of ['pointerdown', 'mousedown', 'click', 'dblclick', 'wheel', 'keydown', 'touchstart']) host.addEventListener(ev, e => e.stopPropagation());
    panel = { host, frame, rec, h: 420 };
    mount(rec);
    (panel.host.parentNode || document.documentElement).appendChild(host);
    layout();
    setTimeout(() => addEventListener('pointerdown', outside, true), 0);
  }
  function outside(e) {
    if (!panel) return;
    const path = e.composedPath();
    if (path.includes(panel.host) || path.includes(panel.rec.ov?.host)) return;
    closePanel();
  }
  function closePanel() {
    if (!panel) return;
    removeEventListener('pointerdown', outside, true);
    panel.host.remove();
    panel = null;
    layout();
  }
  function placePanel() {
    const ov = panel.rec.ov;
    if (!ov?.rect || ov.host.style.display === 'none') { panel.host.style.display = 'none'; return; }
    panel.host.style.display = 'block';
    const W = 360, H = Math.min(panel.h, innerHeight - 16);
    const { top, left, h, v } = ov.rect;
    let y = v === 'bottom' ? top - H - 8 : top + h + 8;
    y = clamp(y, 8, Math.max(8, innerHeight - H - 8));
    const x = clamp(left, 8, Math.max(8, innerWidth - W - 8));
    Object.assign(panel.host.style, { top: `${Math.round(y)}px`, left: `${Math.round(x)}px`, width: `${W}px`, height: `${H}px` });
  }

  // ------------------------------------------------------------------ panel ports
  function snapshot() {
    const el = primary;
    return {
      speed: st.speed, keepPitch: st.keepPitch, semis: st.semis, cents: st.cents, tuning: st.tuning,
      eq: st.eq, vocal: st.vocal, volume: st.volume, loop: st.loop, ramp: st.ramp,
      markers: st.markers, clips: st.clips, notes: st.notes, tabAudio: st.tabAudio,
      title: titleOf(), site: HOST, key: songKey, isVideo: el instanceof HTMLVideoElement,
      duration: el && isFinite(el.duration) ? el.duration : 0,
      time: el ? el.currentTime : 0, paused: el ? el.paused : true,
      hasMedia: !!el, fx: fxStatus(), disabled, private: IN_PRIVATE, embedded: !IS_TOP,
    };
  }
  function pushState() {
    if (!ports.size) return;
    const s = snapshot();
    for (const p of ports) try { p.postMessage({ type: 'state', s }); } catch {}
  }
  let pushTimer = 0;
  function pushStateSoon() { clearTimeout(pushTimer); pushTimer = setTimeout(pushState, 30); }
  function pushTime() {
    if (!ports.size) return;
    const el = primary;
    const m = { type: 'time', t: el ? el.currentTime : 0, d: el && isFinite(el.duration) ? el.duration : 0, paused: el ? el.paused : true, speed: st.speed };
    for (const p of ports) try { p.postMessage(m); } catch {}
  }
  setInterval(pushTime, 200);
  function onPort(port) {
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.onMessage.addListener(m => {
      if (m.cmd === 'get') port.postMessage({ type: 'state', s: snapshot() });
      else if (m.cmd === 'set') patch(m.patch || {});
      else if (m.cmd === 'act') act(m.name, m.arg);
      else if (m.cmd === 'height' && panel) { panel.h = clamp(m.h, 200, 640); placePanel(); }
    });
    port.postMessage({ type: 'state', s: snapshot() });
  }
  chrome.runtime.onConnect.addListener(port => {
    if (EXT_PAGE) {
      // The player page: popups and its own panel connect with runtime.connect, by tab id.
      if (port.name !== `ps-panel:${globalThis.psTabId}`) return;
    } else if (port.name !== 'ps-panel') return;
    onPort(port);
  });
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (m?.type === 'ps:cmd') { if (m.name === 'tabAudioOff' || (!disabled && medias.size)) act(m.name); reply(true); }
    else if (m?.type === 'ps:probe') reply({ count: medias.size, playing: [...medias.keys()].some(e => !e.paused) });
    return false;
  });

  // ------------------------------------------------------------------ time saved
  let savedAcc = 0;
  function tickSaved(rec) {
    const el = rec.el, t = now();
    if (el.paused || el !== primary) { rec.last = null; return; }
    if (rec.last) {
      const media = el.currentTime - rec.last.ct, wall = (t - rec.last.t) / 1000;
      if (media > 0 && media < 5 * MAX_SPEED && wall > 0 && wall < 5) savedAcc += Math.max(0, media - wall);
    }
    rec.last = { ct: el.currentTime, t };
  }
  setInterval(async () => {
    if (savedAcc < 1 || IN_PRIVATE) return;
    const add = savedAcc; savedAcc = 0;
    try { const { timeSaved = 0 } = await chrome.storage.local.get('timeSaved'); await chrome.storage.local.set({ timeSaved: timeSaved + add }); } catch {}
  }, 15000);

  // ------------------------------------------------------------------ settings + site toggle
  function setDisabled(off, persist) {
    disabled = off;
    if (off) {
      removeOverlays();
      for (const rec of medias.values()) { rec.setting = true; try { rec.el.playbackRate = 1; preserve(rec.el, true); } catch {} if (rec.graph) { st.tabAudio = false; const keep = { ...st }; Object.assign(st, { semis: 0, cents: 0, tuning: 440, vocal: 0, volume: 1, eq: { low: 0, mid: 0, high: 0 } }); routeGraph(rec); Object.assign(st, keep); } }
      if (loopTimer) { clearInterval(loopTimer); loopTimer = 0; }
    } else {
      for (const rec of medias.values()) { applyRate(rec); if (rec.el instanceof HTMLVideoElement) makeOverlay(rec); }
      applyFx(); syncLoopTimer();
    }
    if (persist && HOST) {
      const list = new Set(S.disabledSites || []);
      if (off) list.add(HOST); else list.delete(HOST);
      S.disabledSites = [...list];
      chrome.storage.sync.set({ disabledSites: S.disabledSites }).catch(() => {});
    }
    pushState();
  }
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'sync') return;
    for (const [k, { newValue }] of Object.entries(c)) S[k] = newValue === undefined ? D[k] : newValue;
    S.keys = { ...D.keys, ...(S.keys || {}) };
    if (c.disabledSites && HOST) {
      const off = (S.disabledSites || []).includes(HOST);
      if (off !== disabled) setDisabled(off, false);
    }
    if (c.overlayMode) {
      if (S.overlayMode === 'off') removeOverlays();
      else if (!disabled) for (const rec of medias.values()) if (rec.el instanceof HTMLVideoElement) makeOverlay(rec);
    }
    renderOverlays(); layout();
  });

  // ------------------------------------------------------------------ start
  async function start() {
    try {
      const got = await chrome.storage.sync.get(null);
      S = { ...S, ...got, keys: { ...D.keys, ...(got.keys || {}) } };
    } catch {}
    if (!IS_TOP && !EXT_PAGE && S.allFrames === false) return;
    st.keepPitch = S.keepPitch !== false;
    disabled = !!HOST && (S.disabledSites || []).includes(HOST);
    ready = true;
    globalThis.__playspeedAgent = true;
    scan();
    new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (n.matches('video, audio')) adopt(n);
        else if (n.firstElementChild) for (const el of n.querySelectorAll('video, audio')) adopt(el);
      }
    }).observe(document.documentElement || document, { childList: true, subtree: true });
    for (const ev of ['play', 'loadstart', 'loadedmetadata']) {
      document.addEventListener(ev, e => adopt(e.target), true);
    }
    scanShadows();
    let n = 0;
    const iv = setInterval(() => { scanShadows(); if (++n > 10) clearInterval(iv); }, 3000);
    // YouTube and other single-page apps change videos without reloading.
    addEventListener('yt-navigate-finish', () => setTimeout(checkSong, 100));
    addEventListener('popstate', () => setTimeout(checkSong, 100));
  }
  globalThis.__playspeedAgent = true;
  // Test hook (the agent's world is isolated from the page's scripts).
  globalThis.psAgent = {
    snapshot, act, patch, keyName, get settings() { return S; },
    // Loudest frequency at the output, for tests (only when the test bridge is loaded).
    peak() {
      const g = medias.get(primary)?.graph; if (!g?.an) return null;
      const d = new Float32Array(g.an.frequencyBinCount); g.an.getFloatFrequencyData(d);
      let bi = 0; for (let i = 1; i < d.length; i++) if (d[i] > d[bi]) bi = i;
      return { hz: bi * actx.sampleRate / g.an.fftSize, db: isFinite(d[bi]) ? d[bi] : -999, mode: g.mode, routed: g.routed, src: (primary.currentSrc || '').slice(0, 60), co: primary.crossOrigin };
    },
    overlays() { return [...medias.values()].filter(r => r.ov).map(r => ({ shown: r.ov.host.style.display !== 'none' && !r.ov.bar.classList.contains('hide'), text: r.ov.val.textContent, pitch: r.ov.pitch.hidden ? '' : r.ov.pitch.textContent, loop: !r.ov.loop.hidden, rect: r.ov.host.getBoundingClientRect().toJSON(), parts: [...r.ov.root.querySelectorAll('button')].map(b => ({ cls: b.className, ...b.getBoundingClientRect().toJSON() })) })); },
    media: () => [...medias.values()].map(r => ({ primary: r.el === primary, tag: r.el.tagName, src: (r.el.currentSrc || '').slice(0, 50), muted: r.el.muted, vol: r.el.volume, paused: r.el.paused, t: r.el.currentTime, ready: r.el.readyState, graph: r.graph?.mode || null, routed: r.graph?.routed, co: r.el.crossOrigin, actx: actx?.state })),
    play: () => { const el = primary; if (!el) return false; el.muted = false; return Promise.race([el.play().then(() => true, () => false), new Promise(r => setTimeout(() => r(false), 4000))]); },
    videoRect: () => { const v = primary instanceof HTMLVideoElement ? primary : [...medias.keys()].filter(e => e instanceof HTMLVideoElement).sort((a, b) => b.clientWidth - a.clientWidth)[0]; return v ? v.getBoundingClientRect().toJSON() : null; },
    rates: () => [...medias.keys()].map(e => e.playbackRate),
    panelOpen: () => !!panel,
    ident: () => ident,
  };
  start();
})();
