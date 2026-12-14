// Device script, isolated world. Runs in every frame while a preview tab is open, but only
// does something in a page shown as a device inside MobilePreview: the child of the
// preview page (or the <object> in our boot page there, see below), whose window name carries
// the device settings ("mobilepreview:{json}").
//
//  • touch emulation: drag to scroll with inertia, touch events, no click after a drag,
//    a round touch cursor, (pointer: coarse) / (hover: none) style rules;
//  • overlay scrollbars like on phones;
//  • tells the preview page the URL, title and colours, scroll position and text focus;
//  • follows the preview's commands: back, forward, reload, go to URL, scroll, type a key.
(() => {
  if (window.top === window) return;
  // The device page is the preview's child, or the <object> in our boot page there.
  if (window.parent !== window.top && window.parent.parent !== window.top) return;
  const NAME = 'mobilepreview:';
  if (!window.name.startsWith(NAME)) return;
  let cfg;
  try { cfg = JSON.parse(window.name.slice(NAME.length)); } catch { return; }
  const EXT = chrome.runtime.getURL('').replace(/\/$/, '');
  // Chrome and Safari can confirm who the parent is; Firefox has no ancestorOrigins.
  const ao = location.ancestorOrigins;
  if (ao?.length && ao[ao.length - 1] !== EXT) return;
  if (window.__mobilePreview) return;
  window.__mobilePreview = true;

  const post = msg => { try { top.postMessage({ mobilepreview: 1, id: cfg.id, ...msg }, EXT); } catch {} };
  const root = document.documentElement;

  // ---------------------------------------------------------------- boot page
  // A site's service worker can answer page loads itself, and then the header rules that let the
  // page be framed and send the device's user agent never apply. Browsers don't use service
  // workers for <object>, so for those sites the preview opens a small file of the same site
  // here and the device page goes in an <object> in its place.
  if (cfg.boot) {
    if (window.parent !== window.top) return;
    window.stop();
    const o = document.createElement('object');
    o.type = 'text/html';
    o.name = cfg.boot.name;
    o.data = cfg.boot.url;
    o.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;display:block';
    o.addEventListener('load', () => post({ type: 'boot-load' }));
    o.addEventListener('error', () => post({ type: 'boot-load', error: true }));
    const body = document.createElement('body');
    body.style.cssText = 'margin:0;overflow:hidden;background:#fff';
    body.append(o);
    root.replaceChildren(document.createElement('head'), body);
    post({ type: 'boot' });
    return;
  }

  const now = () => performance.now();
  let lastGesture = -1e9;
  const gesture = e => { if (e.isTrusted) lastGesture = now(); };
  addEventListener('pointerdown', gesture, true);
  addEventListener('keydown', gesture, true);
  const recentGesture = () => now() - lastGesture < 2500;

  // ---------------------------------------------------------------- styles
  const style = document.createElement('style');
  style.textContent = `
html.mp-noscroll, html.mp-noscroll * { scrollbar-width: none !important; }
html.mp-noscroll::-webkit-scrollbar, html.mp-noscroll *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
html.mp-touch, html.mp-touch * { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Ccircle cx='14' cy='14' r='11' fill='rgba(128,128,128,.35)' stroke='rgba(255,255,255,.9)' stroke-width='1.5'/%3E%3C/svg%3E") 14 14, pointer !important; }
html.mp-touch.mp-pressed, html.mp-touch.mp-pressed * { cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='28' height='28'%3E%3Ccircle cx='14' cy='14' r='9' fill='rgba(90,90,90,.5)' stroke='rgba(255,255,255,.9)' stroke-width='1.5'/%3E%3C/svg%3E") 14 14, pointer !important; }
html.mp-dragging, html.mp-dragging * { user-select: none !important; -webkit-user-select: none !important; }`;
  const applyClasses = () => {
    root.classList.toggle('mp-noscroll', !!cfg.hideScrollbars);
    root.classList.toggle('mp-touch', !!cfg.touch);
  };
  const addStyle = () => { if (!style.isConnected) (document.head || root).appendChild(style); applyClasses(); };
  addStyle();
  document.addEventListener('DOMContentLoaded', addStyle);
  // Some pages replace <html> classes when they boot; put ours back.
  new MutationObserver(() => { if (root.classList.contains('mp-touch') !== !!cfg.touch || root.classList.contains('mp-noscroll') !== !!cfg.hideScrollbars) applyClasses(); })
    .observe(root, { attributes: true, attributeFilter: ['class'] });

  // ---------------------------------------------------------------- touch-only style rules
  // Page scripts see (pointer: coarse) through frame-main.js; style sheets are rewritten here
  // where the browser lets us read them (same-origin or CORS-enabled sheets).
  const T = '(min-width: 0px)', F = '(max-width: 0.001px)';
  const MQ = /\(\s*(any-)?(hover|pointer)\s*(?::\s*([a-z-]+)\s*)?\)/gi;
  const rewriteQuery = q => q.replace(MQ, (m, any, f, v) => {
    v = (v || '').toLowerCase(); f = f.toLowerCase();
    if (f === 'hover') return v === 'none' ? T : F;
    return v === 'coarse' || v === '' ? T : F;
  });
  const done = new WeakSet();
  function rewriteRules(rules) {
    for (const r of rules) {
      if (r.media && r.cssRules && !done.has(r)) {
        done.add(r);
        const t = r.media.mediaText;
        if (MQ.test(t)) { MQ.lastIndex = 0; try { r.media.mediaText = rewriteQuery(t); } catch {} }
        MQ.lastIndex = 0;
      }
      if (r.cssRules) rewriteRules(r.cssRules);
    }
  }
  function rewriteSheets() {
    if (!cfg.touch) return;
    for (const s of document.styleSheets) {
      let rules; try { rules = s.cssRules; } catch { continue; }
      rewriteRules(rules);
      // <link media="(hover: hover)">
      try { if (s.media?.mediaText && MQ.test(s.media.mediaText)) { MQ.lastIndex = 0; s.media.mediaText = rewriteQuery(s.media.mediaText); } MQ.lastIndex = 0; } catch {}
    }
  }
  let sheetTimer;
  const scheduleSheets = () => { clearTimeout(sheetTimer); sheetTimer = setTimeout(rewriteSheets, 60); };
  document.addEventListener('DOMContentLoaded', () => {
    rewriteSheets();
    new MutationObserver(ms => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeName === 'STYLE' || n.nodeName === 'LINK') return scheduleSheets(); })
      .observe(document, { childList: true, subtree: true });
  });
  addEventListener('load', () => { rewriteSheets(); report(); }, true);

  // ---------------------------------------------------------------- touch emulation
  const HAS_TOUCH_EVENTS = typeof Touch === 'function' && typeof TouchEvent === 'function';
  let drag = null, inertia = 0, suppressClick = false;

  function scrollable(el, axis) {
    const se = document.scrollingElement || root;
    for (; el && el !== document; el = el.parentElement || el.getRootNode?.().host) {
      if (el === se) break; // (a body that scrolls on its own is still found below)
      if (el.nodeType !== 1) continue;
      const cs = getComputedStyle(el);
      const ov = axis === 'y' ? cs.overflowY : cs.overflowX;
      const room = axis === 'y' ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
      if (room > 1 && /(auto|scroll|overlay)/.test(ov)) return el;
    }
    return se;
  }
  function touchEvent(type, e) {
    if (!HAS_TOUCH_EVENTS || !drag) return false;
    try {
      const t = new Touch({ identifier: 1, target: drag.target, clientX: e.clientX, clientY: e.clientY, screenX: e.screenX, screenY: e.screenY, pageX: e.pageX, pageY: e.pageY, radiusX: 11, radiusY: 11, force: 1 });
      const list = type === 'touchend' ? [] : [t];
      const ev = new TouchEvent(type, { touches: list, targetTouches: list, changedTouches: [t], bubbles: true, cancelable: true, composed: true, view: window });
      return !drag.target.dispatchEvent(ev); // true = the page called preventDefault()
    } catch { return false; }
  }
  const stopInertia = () => { cancelAnimationFrame(inertia); inertia = 0; };
  // 'instant' overrides pages that set scroll-behavior: smooth (each drag step would restart
  // a smooth scroll and barely move).
  const jump = (el, dx, dy) => el.scrollBy({ left: dx, top: dy, behavior: 'instant' });
  function dragScroll(sc, dx, dy) {
    const before = sc.scrollTop, beforeX = sc.scrollLeft;
    jump(sc, dx, dy);
    // Reached the end of an inner scroller: carry on with the page (like scroll chaining).
    const se = document.scrollingElement || root;
    if (sc !== se && sc.scrollTop === before && sc.scrollLeft === beforeX) jump(se, dx, dy);
  }

  addEventListener('mousedown', e => {
    if (!cfg.touch || e.button !== 0 || !e.isTrusted) return;
    stopInertia();
    drag = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moved: false, target: e.target, scroller: null, samples: [], blocked: false };
    root.classList.add('mp-pressed');
    drag.blocked = touchEvent('touchstart', e);
  }, true);

  addEventListener('mousemove', e => {
    if (!drag) return;
    if (!(e.buttons & 1)) return end(e);
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) {
      drag.moved = true;
      const tag = drag.target.nodeName;
      // Dragging inside a text field selects text, like a long-press would.
      if (tag === 'INPUT' || tag === 'TEXTAREA' || drag.target.isContentEditable || drag.target.nodeName === 'SELECT') { drag.blocked = true; }
      else {
        root.classList.add('mp-dragging');
        getSelection()?.removeAllRanges();
        const axis = Math.abs(e.clientY - drag.y0) >= Math.abs(e.clientX - drag.x0) ? 'y' : 'x';
        drag.scroller = scrollable(drag.target, axis);
      }
    }
    const prevented = touchEvent('touchmove', e);
    if (prevented) drag.blocked = true;
    if (drag.moved && !drag.blocked && drag.scroller) {
      dragScroll(drag.scroller, -dx, -dy);
      drag.samples.push({ t: now(), dx, dy });
      if (drag.samples.length > 8) drag.samples.shift();
    }
  }, true);

  function end(e) {
    if (!drag) return;
    const d = drag;
    touchEvent('touchend', e);
    drag = null;
    root.classList.remove('mp-pressed', 'mp-dragging');
    if (!d.moved) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    if (d.blocked || !d.scroller) return;
    // Fling: velocity over the last ~100 ms, decaying like a phone's scroll.
    const t = now(), recent = d.samples.filter(s => t - s.t < 100);
    if (!recent.length) return;
    const span = Math.max(16, t - recent[0].t);
    let vx = -recent.reduce((a, s) => a + s.dx, 0) / span, vy = -recent.reduce((a, s) => a + s.dy, 0) / span;
    const sc = d.scroller;
    let last = 0;
    const step = ts => {
      const dt = last ? Math.min(32, ts - last) : 16; last = ts;
      const decay = Math.pow(0.9965, dt);
      vx *= decay; vy *= decay;
      if (Math.abs(vx) < 0.02 && Math.abs(vy) < 0.02) { inertia = 0; return; }
      dragScroll(sc, vx * dt, vy * dt);
      inertia = requestAnimationFrame(step);
    };
    inertia = requestAnimationFrame(step);
  }
  addEventListener('mouseup', e => { if (e.button === 0) end(e); }, true);
  addEventListener('blur', () => { if (drag?.target) { drag = null; root.classList.remove('mp-pressed', 'mp-dragging'); } });
  addEventListener('click', e => { if (suppressClick) { e.preventDefault(); e.stopImmediatePropagation(); suppressClick = false; } }, true);
  addEventListener('dragstart', e => { if (cfg.touch && drag) e.preventDefault(); }, true);
  addEventListener('wheel', stopInertia, { passive: true, capture: true });

  // ---------------------------------------------------------------- links that open new tabs
  // On a phone they'd open a new tab and you'd keep browsing in it; here they stay in the device.
  addEventListener('click', e => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.composedPath().find(n => n.nodeName === 'A');
    if (!a || !/^_(blank|new)$/i.test(a.target || '') || a.hasAttribute('download')) return;
    if (!/^https?:/i.test(a.href)) return;
    e.preventDefault();
    lastGesture = now();
    location.href = a.href;
  });

  // ---------------------------------------------------------------- reporting to the preview
  function pageColor() {
    const meta = [...document.querySelectorAll('meta[name="theme-color"]')].find(m => !m.media || matchMedia(m.media).matches);
    const body = document.body ? getComputedStyle(document.body).backgroundColor : '';
    const html = getComputedStyle(root).backgroundColor;
    const solid = c => c && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(c) ? c : '';
    return { themeColor: meta?.content || '', background: solid(html) || solid(body) || 'rgb(255, 255, 255)' };
  }
  let lastHref = location.href;
  function report(extra = {}) {
    post({ type: 'state', url: location.href, title: document.title, ...pageColor(), ...extra });
  }
  // Answered by the site's service worker, so without the device's user agent.
  const viaWorker = (performance.getEntriesByType('navigation')[0]?.workerStart || 0) > 0;
  const page = Math.random();
  post({ type: 'hello', url: location.href, viaWorker, page });

  // Cookies for frame-main.js's document.cookie.
  const JAR = '__mobilepreview_cookies';
  let jar = null, writes = 0;
  try { jar = sessionStorage.getItem(JAR); } catch {}
  const ask = msg => chrome.runtime.sendMessage(msg).catch(() => null);
  const setJar = (text, first) => {
    if (text == null || writes || text === jar) return;
    jar = text;
    let kept = false;
    try { sessionStorage.setItem(JAR, text); kept = true; } catch {}
    dispatchEvent(new CustomEvent('mobilepreview-cookies', { detail: text }));
    // Scripts that already ran saw no cookies: the preview reloads the page it just opened.
    if (first && kept) post({ type: 'cookies-late' });
  };
  const hadJar = jar != null;
  if (/^https?:/.test(location.protocol)) {
    ask({ type: 'mp-cookies' }).then(t => setJar(t, !hadJar && !!t));
    addEventListener('mobilepreview-cookie-set', async e => {
      writes++;
      const t = await ask({ type: 'mp-cookie-set', cookie: e.detail });
      writes--;
      setJar(t);
    });
    chrome.runtime.onMessage.addListener(m => { if (m?.type === 'mp-cookies-changed') ask({ type: 'mp-cookies' }).then(t => setJar(t)); });
  }
  document.addEventListener('DOMContentLoaded', () => report());
  // Single-page apps change the URL without loading: poll for it.
  setInterval(() => {
    if (location.href !== lastHref) { lastHref = location.href; report({ gesture: recentGesture() }); }
  }, 300);
  new MutationObserver(() => report()).observe(document.querySelector('title') || root, { childList: true, subtree: true, characterData: true });
  let goingTo = '';
  window.navigation?.addEventListener('navigate', e => { if (!e.hashChange && !e.downloadRequest) goingTo = e.destination.url; });
  addEventListener('pagehide', () => post({ type: 'leaving', gesture: recentGesture(), to: goingTo, page }));

  // Scroll position as a fraction, for synced scrolling.
  let applying = 0, scrollQueued = false;
  addEventListener('scroll', () => {
    if (now() < applying || scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      if (now() < applying) return;
      const se = document.scrollingElement || root;
      const my = se.scrollHeight - innerHeight, mx = se.scrollWidth - innerWidth;
      post({ type: 'scroll', y: my > 0 ? scrollY / my : 0, x: mx > 0 ? scrollX / mx : 0 });
    });
  }, { passive: true });

  // Text fields: show the on-screen keyboard.
  const editable = el => el && (el.isContentEditable || el.nodeName === 'TEXTAREA' || (el.nodeName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/i.test(el.type)));
  const deepActive = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
  let focusSent = false;
  const sendFocus = () => {
    const a = deepActive(), on = editable(a);
    if (on === focusSent && !on) return;
    focusSent = on;
    post({ type: 'focus', editable: on, inputType: on ? (a.getAttribute('inputmode') || a.type || 'text') : '', enterKey: on ? (a.getAttribute('enterkeyhint') || (a.form ? 'go' : '')) : '' });
  };
  addEventListener('focusin', sendFocus, true);
  addEventListener('focusout', () => setTimeout(sendFocus, 0), true);

  // ---------------------------------------------------------------- commands from the preview
  function typeKey(key) {
    const el = deepActive();
    if (!editable(el)) return;
    if (key === 'Backspace') { document.execCommand('delete', false); return; }
    if (key === 'Enter') {
      const opts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
      const ok = el.dispatchEvent(new KeyboardEvent('keydown', opts));
      el.dispatchEvent(new KeyboardEvent('keypress', opts));
      el.dispatchEvent(new KeyboardEvent('keyup', opts));
      if (!ok) return;
      if (el.nodeName === 'TEXTAREA' || el.isContentEditable) document.execCommand('insertLineBreak', false);
      else if (el.form) { try { el.form.requestSubmit(); } catch { el.form.submit(); } }
      return;
    }
    if (!document.execCommand('insertText', false, key)) {
      // Fallback for fields that refuse execCommand.
      const s = el.selectionStart ?? el.value.length, t = el.selectionEnd ?? s;
      el.value = el.value.slice(0, s) + key + el.value.slice(t);
      el.selectionStart = el.selectionEnd = s + key.length;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: key, inputType: 'insertText' }));
    }
  }

  addEventListener('message', e => {
    if (e.source !== top || e.origin !== EXT) return;
    const m = e.data;
    if (!m || m.mobilepreviewCmd !== 1) return;
    switch (m.type) {
      case 'back': lastGesture = now(); history.back(); break;
      case 'forward': lastGesture = now(); history.forward(); break;
      case 'reload': location.reload(); break;
      case 'go': if (m.url && m.url !== location.href) location.href = m.url; break;
      case 'scroll': {
        const se = document.scrollingElement || root;
        applying = now() + 120;
        stopInertia();
        scrollTo({ left: m.x * (se.scrollWidth - innerWidth), top: m.y * (se.scrollHeight - innerHeight), behavior: 'instant' });
        break;
      }
      case 'key': typeKey(m.key); break;
      case 'blur': deepActive()?.blur?.(); break;
      case 'reveal': {
        const el = deepActive();
        if (!editable(el)) break;
        const r = el.getBoundingClientRect(), limit = innerHeight - m.covered - 16;
        if (r.bottom > limit) window.scrollBy({ top: r.bottom - limit, behavior: 'smooth' });
        break;
      }
      case 'config': cfg = { ...cfg, ...m.cfg }; applyClasses(); rewriteSheets(); break;
      case 'ping': report(); break;
    }
  });
})();
