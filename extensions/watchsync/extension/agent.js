// WatchSync in-page agent (content script, injected on demand into the top frame).
//
// It does three things and nothing else:
//   1. Shows the party sidebar: an <iframe> of pages/party.html docked to the right. The page
//      is narrowed so the sidebar covers nothing. The iframe is an extension page, so the site
//      can't read the chat; it also holds the peer connections (see party.js).
//   2. Finds the main <video> and reports what the viewer does with it (play, pause, seek,
//      speed, buffering), and applies what the party decides.
//   3. Shows reactions and (when the sidebar is hidden or in fullscreen) chat bubbles over the
//      video.
// Everything it adds lives in two shadow roots and one <style>, and teardown() removes them.
(() => {
  if (window.__watchsync) { window.__watchsync.reveal(); return; }

  const W_DEFAULT = 340, W_MIN = 280, W_MAX = 560;
  const Z = '2147483646';
  const state = {
    tabId: null, port: null, width: W_DEFAULT, open: true, unread: 0,
    video: null, lastUrl: location.href, pending: [], blocked: false, buffering: false, bufTimer: 0,
  };
  const api = window.__watchsync = { reveal: () => setOpen(true), teardown, toParty: m => post(m) };

  // ------------------------------------------------------------------ sidebar
  const host = document.createElement('watchsync-sidebar');
  host.style.cssText = `all:initial;position:fixed;top:0;right:0;bottom:0;z-index:${Z};display:block;`;
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    :host { color-scheme: light dark; }
    .wrap { position: fixed; top: 0; right: 0; height: 100vh; display: flex; transition: transform .18s ease; box-shadow: 0 0 0 1px rgba(0,0,0,.12); }
    .wrap.closed { transform: translateX(100%); box-shadow: none; }
    iframe { border: 0; height: 100%; width: 100%; display: block; background: #fff; }
    @media (prefers-color-scheme: dark) { iframe { background: #202124; } .wrap { box-shadow: 0 0 0 1px rgba(255,255,255,.1); } }
    .grip { position: absolute; left: -3px; top: 0; bottom: 0; width: 6px; cursor: col-resize; z-index: 1; }
    .shield { position: fixed; inset: 0; cursor: col-resize; display: none; }
    .shield.on { display: block; }
    @media (prefers-reduced-motion: reduce) { .wrap { transition: none; } }
  </style><div class="shield"></div><div class="wrap"><div class="grip" title="Drag to resize"></div></div>`;
  const wrap = root.querySelector('.wrap'), shield = root.querySelector('.shield'), grip = root.querySelector('.grip');
  const frame = document.createElement('iframe');
  frame.allow = 'camera; microphone; autoplay; clipboard-write; fullscreen; picture-in-picture; display-capture';
  frame.title = 'WatchSync party';

  // Narrow the page so the sidebar sits beside it, not over it.
  const squeeze = document.createElement('style');
  squeeze.id = 'watchsync-squeeze';
  function layout() {
    wrap.style.width = `${state.width}px`;
    wrap.classList.toggle('closed', !state.open);
    host.style.width = state.open ? `${state.width}px` : '0';
    squeeze.textContent = state.open && !document.fullscreenElement
      ? `html { width: calc(100% - ${state.width}px) !important; min-width: 0 !important; position: relative !important; }` : '';
    pill.hidden = state.open || !!document.fullscreenElement && !isOverlayable();
    paintPill();
    dispatchEvent(new Event('resize'));
  }
  function setOpen(open) {
    state.open = open;
    if (open) state.unread = 0;
    layout();
    post({ t: 'sidebar', open });
  }
  // Drag the left edge to resize.
  grip.addEventListener('pointerdown', e => {
    e.preventDefault(); shield.classList.add('on');
    const move = ev => { state.width = Math.round(Math.min(W_MAX, Math.max(W_MIN, innerWidth - ev.clientX))); layout(); };
    const up = () => { shield.classList.remove('on'); removeEventListener('pointermove', move, true); removeEventListener('pointerup', up, true); chrome.storage.local.set({ sidebarWidth: state.width }).catch(() => {}); };
    addEventListener('pointermove', move, true); addEventListener('pointerup', up, true);
  });

  // ------------------------------------------------------------------ overlay (reactions, bubbles, reopen pill)
  // Kept in its own element so it can move into the fullscreen element (moving the iframe
  // would reload it and drop the call).
  const ov = document.createElement('watchsync-overlay');
  ov.style.cssText = `all:initial;position:fixed;inset:0;z-index:${Z};pointer-events:none;display:block;font:13px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;`;
  const oroot = ov.attachShadow({ mode: 'closed' });
  oroot.innerHTML = `<style>
    :host { font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .react { position: fixed; font-size: 34px; pointer-events: none; animation: rise 3.2s ease-out forwards; text-align: center; filter: drop-shadow(0 2px 4px rgba(0,0,0,.35)); }
    .react small { display: block; font-size: 11px; font-weight: 500; color: #fff; background: rgba(0,0,0,.6); border-radius: 8px; padding: 0 6px; margin-top: 2px; white-space: nowrap; }
    @keyframes rise { 0% { transform: translateY(0) scale(.6); opacity: 0; } 10% { transform: translateY(-20px) scale(1.1); opacity: 1; } 80% { opacity: 1; } 100% { transform: translateY(-260px) scale(1); opacity: 0; } }
    .bubbles { position: fixed; right: 24px; bottom: 96px; width: 300px; display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
    .bubble { background: rgba(32,33,36,.9); color: #e3e3e3; border-radius: 12px; padding: 8px 12px; max-width: 300px; box-shadow: 0 2px 6px rgba(0,0,0,.3); animation: fade 6s forwards; overflow-wrap: anywhere; }
    .bubble b { font-weight: 600; margin-right: 6px; }
    .bubble.note { background: rgba(32,33,36,.78); font-size: 12px; color: #c4c7c5; }
    @keyframes fade { 0% { opacity: 0; transform: translateY(6px); } 5% { opacity: 1; transform: none; } 85% { opacity: 1; } 100% { opacity: 0; } }
    .pill { position: fixed; right: 0; top: 50%; transform: translateY(-50%); pointer-events: auto; display: flex; align-items: center; gap: 6px;
      height: 40px; padding: 0 12px 0 10px; border: 0; border-radius: 20px 0 0 20px; background: #0b57d0; color: #fff; font: 500 13px system-ui, sans-serif; cursor: pointer; box-shadow: 0 2px 6px rgba(0,0,0,.3); }
    .pill:hover { filter: brightness(1.08); }
    .pill:focus-visible { outline: 2px solid #fff; outline-offset: -4px; }
    .pill[hidden] { display: none; }
    .pill svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; }
    .pill span:empty { display: none; }
    .pill span { min-width: 18px; height: 18px; border-radius: 9px; background: #fff; color: #0b57d0; font-size: 11px; display: grid; place-items: center; padding: 0 5px; }
    @media (prefers-color-scheme: dark) { .pill { background: #a8c7fa; color: #062e6f; } .pill span { background: #062e6f; color: #a8c7fa; } }
    @media (prefers-reduced-motion: reduce) { .react { animation-duration: 2s; animation-name: fade; } }
  </style><div class="bubbles" aria-live="polite"></div>
  <button class="pill" hidden title="Show WatchSync chat" aria-label="Show WatchSync chat"><svg viewBox="0 0 24 24"><path d="M4 5h16v11H9l-5 4z"/></svg><span></span></button>`;
  const bubbles = oroot.querySelector('.bubbles'), pill = oroot.querySelector('.pill');
  pill.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); setOpen(true); });
  function paintPill() { pill.querySelector('span').textContent = state.unread ? String(Math.min(99, state.unread)) : ''; }
  // Where overlays can be drawn: the fullscreen element, unless that is a bare <video> (which
  // can't have children); otherwise the document.
  function isOverlayable() { const f = document.fullscreenElement; return !f || f.tagName !== 'VIDEO'; }
  function placeOverlay() {
    const f = document.fullscreenElement;
    const parent = f && f.tagName !== 'VIDEO' && f.tagName !== 'IFRAME' ? f : document.documentElement;
    if (ov.parentNode !== parent) parent.appendChild(ov);
    layout();
  }
  document.addEventListener('fullscreenchange', () => { placeOverlay(); post({ t: 'fullscreen', on: !!document.fullscreenElement }); });

  function react(emoji, name) {
    const v = state.video?.getBoundingClientRect();
    const box = v && v.width > 100 ? v : { left: 0, top: 0, right: innerWidth - (state.open ? state.width : 0), bottom: innerHeight, width: innerWidth, height: innerHeight };
    const el = document.createElement('div');
    el.className = 'react';
    el.textContent = emoji;
    if (name) { const s = document.createElement('small'); s.textContent = name; el.appendChild(s); }
    const x = box.right - 90 - Math.random() * Math.min(160, box.width / 3);
    el.style.left = `${Math.max(box.left + 10, x)}px`;
    el.style.top = `${Math.min(innerHeight - 90, box.bottom - 110)}px`;
    oroot.appendChild(el);
    setTimeout(() => el.remove(), 3300);
  }
  function bubble(name, text, note) {
    const b = document.createElement('div');
    b.className = 'bubble' + (note ? ' note' : '');
    if (name) { const n = document.createElement('b'); n.textContent = name; b.appendChild(n); }
    b.appendChild(document.createTextNode(text));
    bubbles.appendChild(b);
    while (bubbles.children.length > 4) bubbles.firstChild.remove();
    setTimeout(() => b.remove(), 6100);
  }

  // ------------------------------------------------------------------ the video
  // The main video: the largest visible one that has media, looking into open shadow roots
  // and same-origin frames too.
  function allVideos() {
    const out = [];
    const walk = (rootNode, depth) => {
      if (depth > 6) return;
      for (const v of rootNode.querySelectorAll('video')) out.push(v);
      for (const el of rootNode.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot, depth + 1);
    };
    walk(document, 0);
    for (const f of document.querySelectorAll('iframe')) {
      try { if (f.contentDocument) for (const v of f.contentDocument.querySelectorAll('video')) out.push(v); } catch {}
    }
    return out;
  }
  function score(v) {
    const r = v.getBoundingClientRect();
    const area = Math.max(0, r.width) * Math.max(0, r.height);
    if (area < 120 * 70) return 0;
    const has = v.readyState > 0 || v.currentSrc || v.src;
    return area * (has ? 1 : 0.01) * (v.duration > 30 || v.duration === Infinity ? 2 : 1);
  }
  function pickVideo() {
    let best = null, bestScore = 0;
    for (const v of allVideos()) { const s = score(v); if (s > bestScore) { best = v; bestScore = s; } }
    if (best !== state.video) bind(best);
  }
  const EVENTS = ['play', 'pause', 'seeking', 'ratechange', 'waiting', 'playing', 'canplay', 'loadedmetadata'];
  function bind(v) {
    if (state.video) for (const e of EVENTS) state.video.removeEventListener(e, onVideo);
    state.video = v;
    if (v) for (const e of EVENTS) v.addEventListener(e, onVideo);
    report();
  }

  // Site specifics, kept small:
  //  • Netflix's and YouTube's players don't accept currentTime being set directly; seek through
  //    their own player API (site-main.js, injected in the page's world).
  //  • YouTube: ignore the video while an ad plays.
  const isNetflix = /(^|\.)netflix\.com$/.test(location.hostname);
  const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname);
  function inAd() {
    if (isYouTube) return !!document.querySelector('#movie_player.ad-showing, .html5-video-player.ad-showing');
    return false;
  }
  function seekTo(v, t) {
    if (isNetflix || isYouTube) { window.dispatchEvent(new CustomEvent('watchsync-seek', { detail: Math.round(t * 1000) })); return; }
    v.currentTime = t;
  }

  // Changes we make ourselves are not reported back as the viewer's actions.
  function expect(type, ms = 1500) { state.pending.push({ type, until: Date.now() + ms }); }
  function consume(type) {
    const now = Date.now();
    state.pending = state.pending.filter(p => p.until > now);
    const i = state.pending.findIndex(p => p.type === type);
    if (i >= 0) { state.pending.splice(i, 1); return true; }
    return false;
  }
  function snapshot() {
    const v = state.video;
    if (!v) return { hasVideo: false };
    return { hasVideo: true, time: v.currentTime, paused: v.paused, rate: v.playbackRate, duration: Number.isFinite(v.duration) ? v.duration : null, ready: v.readyState >= 3, ad: inAd() };
  }
  function onVideo(e) {
    const v = e.target;
    if (v !== state.video) return;
    const snap = snapshot();
    switch (e.type) {
      case 'play': case 'pause': case 'ratechange':
        if (consume(e.type)) return;
        if (snap.ad) return;
        if (e.type === 'play') state.blocked = false;
        return post({ t: 'user', ev: e.type, ...snap });
      // 'seeking', not 'seeked': some players (YouTube while paused) never finish a seek
      // until playback resumes, but currentTime already holds the target.
      case 'seeking':
        if (consume('seeking')) return;
        if (snap.ad) return;
        return post({ t: 'user', ev: 'seek', ...snap });
      case 'waiting':
        clearTimeout(state.bufTimer);
        // Only long stalls count (seeking always stalls briefly).
        state.bufTimer = setTimeout(() => { if (state.video?.readyState < 3 && !state.video.paused) { state.buffering = true; post({ t: 'buffering', on: true, ...snapshot() }); } }, 1500);
        return;
      case 'playing': case 'canplay':
        clearTimeout(state.bufTimer);
        if (state.buffering) { state.buffering = false; post({ t: 'buffering', on: false, ...snap }); }
        return;
      case 'loadedmetadata': return report();
    }
  }
  async function apply({ paused, time, rate, tolerance = 1 }) {
    const v = state.video;
    if (!v || inAd()) return post({ t: 'applied', ok: false });
    if (typeof rate === 'number' && Math.abs(v.playbackRate - rate) > 0.01) { expect('ratechange'); v.playbackRate = rate; }
    if (typeof time === 'number' && Number.isFinite(time) && Math.abs(v.currentTime - time) > tolerance) { expect('seeking', 4000); seekTo(v, time); }
    if (paused && !v.paused) { expect('pause'); v.pause(); }
    if (!paused && v.paused) {
      expect('play');
      try { await v.play(); state.blocked = false; } catch (err) {
        consume('play');
        if (err?.name === 'NotAllowedError') { state.blocked = true; post({ t: 'blocked' }); }
      }
    }
    post({ t: 'applied', ok: true, ...snapshot() });
  }
  function report() { post({ t: 'status', url: location.href, title: document.title, ...snapshot(), blocked: state.blocked }); }

  // ------------------------------------------------------------------ talking to the sidebar
  function post(msg) { if (state.ready) try { state.port.postMessage(msg); } catch {} }
  function onPartyMessage(m) {
    switch (m.t) {
      case 'ready': state.ready = true; return report();
      case 'apply': return apply(m);
      case 'status': return report();
      case 'react': return react(m.emoji, m.name);
      case 'bubble':
        if (!state.open || document.fullscreenElement) { bubble(m.name, m.text, m.note); if (!m.note) { state.unread++; paintPill(); } }
        return;
      case 'open': return setOpen(m.open);
      case 'fullscreen':
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen?.().catch(() => post({ t: 'fullscreen', on: false, failed: true }));
        return;
      case 'teardown': return teardown();
    }
  }
  // Private channel to the sidebar: a MessageChannel whose port is posted to the frame's own
  // (extension) origin with a per-party secret, so the page can neither read it nor pose as us.
  // (Firefox gives extension frames inside pages no tabs.connect, so this is the portable way.)
  const EXT_ORIGIN = new URL(chrome.runtime.getURL('')).origin;
  function connect() {
    if (state.dead || !frame.contentWindow) return;
    clearTimeout(state.connTimer);
    try { state.port?.close(); } catch {}
    const ch = new MessageChannel();
    state.port = ch.port1; state.ready = false;
    ch.port1.onmessage = e => onPartyMessage(e.data || {});
    try { frame.contentWindow.postMessage({ watchsync: state.nonce }, EXT_ORIGIN, [ch.port2]); } catch {}
    // The frame may still be loading: offer again until it answers.
    state.connTimer = setTimeout(() => { if (!state.ready) connect(); }, 600);
  }

  const timers = [];
  function teardown() {
    timers.forEach(clearInterval);
    state.dead = true;
    clearTimeout(state.connTimer);
    try { state.port?.close(); } catch {}
    bind(null);
    host.remove(); ov.remove(); squeeze.remove();
    delete window.__watchsync;
    dispatchEvent(new Event('resize'));
  }

  // ------------------------------------------------------------------ start
  (async () => {
    const [who, stored] = await Promise.all([
      chrome.runtime.sendMessage({ op: 'whoami' }),
      chrome.storage.local.get({ sidebarWidth: W_DEFAULT }).catch(() => ({ sidebarWidth: W_DEFAULT })),
    ]);
    const tabId = who?.result?.tabId;
    state.nonce = who?.result?.nonce;
    if (tabId == null || !state.nonce) return teardown();
    state.tabId = tabId;
    state.width = Math.min(W_MAX, Math.max(W_MIN, stored.sidebarWidth || W_DEFAULT));
    const def = await chrome.runtime.sendMessage({ op: 'sidebarDefault' }).catch(() => null);
    state.open = def?.result?.open !== false;
    frame.src = chrome.runtime.getURL(`pages/party.html?tab=${tabId}`);
    frame.addEventListener('load', connect); // also after the frame is re-inserted (reloads)
    wrap.appendChild(frame);
    document.documentElement.appendChild(host);
    (document.head || document.documentElement).appendChild(squeeze);
    placeOverlay();
    pickVideo();
    timers.push(setInterval(() => {
      if (!host.isConnected) document.documentElement.appendChild(host); // SPA re-render removed us
      if (!squeeze.isConnected) (document.head || document.documentElement).appendChild(squeeze);
      if (!ov.isConnected) placeOverlay();
      pickVideo();
      if (location.href !== state.lastUrl) { state.lastUrl = location.href; report(); }
    }, 1000));
    timers.push(setInterval(report, 2000));
  })();
})();
