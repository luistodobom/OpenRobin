// ReWord content scripts share one namespace, RW (content scripts can't be ES modules).
// core.js: messaging, settings, the shadow-DOM layer all in-page UI lives in, and small helpers.
// Nothing here touches the page until the user types in a field, selects text or asks for a
// translation, and everything ReWord adds can be removed exactly (see page.js restore()).
(() => {
  if (globalThis.RW) return; // injected twice (e.g. after an extension reload)
  const RW = globalThis.RW = {};
  const api = globalThis.browser?.runtime?.id ? globalThis.browser : chrome;
  RW.api = api;

  // ------------------------------------------------------------ messaging
  RW.send = async (type, args = {}) => {
    let r;
    try { r = await api.runtime.sendMessage({ type, ...args }); } catch (e) { throw new Error(RW.dead() ? 'ReWord was updated. Reload the page to keep using it.' : e.message); }
    if (!r) throw new Error('No answer from ReWord.');
    if (!r.ok) { const e = new Error(r.error); e.name = r.name || 'Error'; throw e; }
    return r.result;
  };
  // Streams a long answer; onChunk(textSoFar). Returns { promise, cancel }.
  RW.stream = (op, args, onChunk) => {
    const port = api.runtime.connect({ name: 'stream' });
    let settle;
    const promise = new Promise((resolve, reject) => {
      settle = { resolve, reject };
      port.onMessage.addListener(m => {
        if (m.chunk != null) onChunk?.(m.chunk);
        else if (m.done) { resolve(m.result); port.disconnect(); }
        else if (m.error) { const e = new Error(m.error); e.name = m.name || 'Error'; reject(e); port.disconnect(); }
      });
      port.onDisconnect.addListener(() => reject(new DOMException('Cancelled', 'AbortError')));
    });
    port.postMessage({ op, args });
    return { promise, cancel: () => { try { port.disconnect(); } catch {} settle.reject(new DOMException('Cancelled', 'AbortError')); } };
  };
  RW.dead = () => { try { return !api.runtime?.id; } catch { return true; } };

  // ------------------------------------------------------------ settings
  RW.settings = {};
  RW.disabledSites = [];
  const SETTING_DEFAULTS = { checkEnabled: true, styleSuggestions: true, showButton: true, selectionBubble: true, targetLang: (navigator.language || 'en').split('-')[0], pageMode: 'bilingual', subtitles: true, dialect: 'en-US' };
  RW.ready = api.storage.sync.get(null).then(all => {
    RW.settings = { ...SETTING_DEFAULTS, ...all };
    RW.disabledSites = all.disabledSites || [];
  }).catch(() => { RW.settings = { ...SETTING_DEFAULTS }; });
  const listeners = new Set();
  RW.onSettings = fn => listeners.add(fn);
  api.storage.onChanged.addListener((c, area) => {
    if (area !== 'sync') return;
    for (const [k, v] of Object.entries(c)) {
      if (k === 'disabledSites') RW.disabledSites = v.newValue || [];
      else RW.settings[k] = v.newValue ?? SETTING_DEFAULTS[k];
    }
    listeners.forEach(fn => fn(c));
  });
  RW.host = location.hostname;
  RW.siteOn = () => !RW.disabledSites.includes(RW.host);

  // ------------------------------------------------------------ helpers
  RW.esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  RW.debounce = (fn, ms) => { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.cancel = () => clearTimeout(t); return d; };
  RW.raf = fn => { let q = false; return () => { if (q) return; q = true; requestAnimationFrame(() => { q = false; fn(); }); }; };
  let langNames;
  RW.langName = code => { try { langNames ||= new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }); const n = langNames.of(code === 'zh' ? 'zh-Hans' : code); return n[0].toLocaleUpperCase() + n.slice(1); } catch { return code; } };
  RW.LANGS = ['ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fil', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'lt', 'lv', 'mr', 'ms', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi', 'zh', 'zh-Hant'];
  RW.RTL = new Set(['ar', 'he', 'fa', 'ur']);
  RW.langOptions = sel => RW.LANGS.map(c => [c, RW.langName(c)]).sort((a, b) => a[1].localeCompare(b[1])).map(([c, n]) => `<option value="${c}"${c === sel ? ' selected' : ''}>${RW.esc(n)}</option>`).join('');
  RW.friendlyError = e => {
    const m = e?.message || String(e);
    if (e?.name === 'AbortError' || m === 'cancelled') return '';
    if (/needs-gesture|NotAllowed/i.test(m)) return 'The language model needs to be downloaded first. Open ReWord from the toolbar to set it up.';
    if (/unavailable|not available|no built-in/i.test(m)) return 'The on-device model isn’t available. Open ReWord from the toolbar for details.';
    if (/QuotaExceeded|too large|context/i.test(m)) return 'That text is too long for the on-device model. Try a shorter part.';
    return m;
  };

  // ------------------------------------------------------------ in-page layer
  // One fixed, full-viewport host with a shadow root. It never takes pointer events itself;
  // only cards and buttons inside do. Shown as a popover when possible so it sits in the top
  // layer, above the page's own stacking contexts.
  let host, root;
  RW.root = () => {
    if (root && host.isConnected) return root;
    host = document.createElement('reword-ui');
    host.setAttribute('data-reword', '');
    host.style.cssText = 'all:initial;position:fixed;inset:0;width:100vw;height:100vh;margin:0;padding:0;border:0;background:transparent;pointer-events:none;z-index:2147483647;overflow:visible;display:block;color-scheme:light dark';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="layer k" id="marks"></div><div class="layer k" id="ui"></div>`;
    document.documentElement.appendChild(host);
    RW.topLayer();
    return root;
  };
  RW.topLayer = () => {
    if (!host?.isConnected) return;
    if (host.showPopover) {
      try {
        if (!host.popover) host.popover = 'manual';
        if (host.matches(':popover-open')) host.hidePopover();
        host.showPopover();
      } catch {}
    }
  };
  RW.isOurs = el => !!el && (el === host || host?.contains?.(el) || el.closest?.('reword-ui'));
  RW.ui = () => RW.root().getElementById('ui');
  RW.marks = () => RW.root().getElementById('marks');

  // Position a floating element near a rect (viewport coords), flipping to stay on screen.
  RW.place = (el, rect, { gap = 6, prefer = 'below', align = 'start' } = {}) => {
    el.style.left = '0px'; el.style.top = '0px'; el.style.visibility = 'hidden';
    const w = el.offsetWidth, h = el.offsetHeight, vw = innerWidth, vh = innerHeight;
    let x = align === 'end' ? rect.right - w : rect.left;
    x = Math.max(8, Math.min(x, vw - w - 8));
    let y = prefer === 'above' ? rect.top - h - gap : rect.bottom + gap;
    if (prefer !== 'above' && y + h > vh - 8 && rect.top - h - gap > 8) y = rect.top - h - gap;
    if (prefer === 'above' && y < 8) y = rect.bottom + gap;
    y = Math.max(8, Math.min(y, vh - h - 8));
    el.style.left = `${Math.round(x)}px`; el.style.top = `${Math.round(y)}px`; el.style.visibility = '';
  };

  // Toast in the page (cr-toast style).
  RW.toast = (msg, ms = 3000) => {
    const t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    RW.ui().appendChild(t);
    setTimeout(() => t.remove(), ms);
    return t;
  };

  const I = {
    logo: '<path d="M5 19V5h7a4 4 0 0 1 0 8H5m6 0 6 6"/><path d="M17.5 3.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z" fill="currentColor"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    x: '<path d="M6 6l12 12M18 6 6 18"/>',
    more: '<circle cx="12" cy="5.5" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="12" cy="18.5" r=".9" fill="currentColor"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    translate: '<path d="M4 5h9M8.5 3v2M11 5c-1 4-3.5 7-7 9M6.5 9c1.2 2 3 3.6 5 4.5"/><path d="m13 21 4-9 4 9M14.5 18h5"/>',
    sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    book: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 21a2 2 0 0 1 2-2h13"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.4.9 1 .9 1.6V16h5.2v-.5c0-.6.3-1.2.9-1.6A6 6 0 0 0 12 3z"/>',
    send: '<path d="M4 12 20 4l-6 16-2.5-6.5z"/><path d="m11.5 13.5 3-3"/>',
    retry: '<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    power: '<path d="M12 3v9"/><path d="M6.3 7.3a8 8 0 1 0 11.4 0"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    back: '<path d="M15 6l-6 6 6 6"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  };
  RW.icon = (n, size = 20) => `<svg class="i" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${I[n] || ''}</svg>`;

  // Chrome Refresh 2023 tokens (same values as pages/ui.css), scoped to the shadow root.
  const CSS = `
:host { all: initial; }
.layer { position: fixed; inset: 0; pointer-events: none; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
.k {
  --bg:#fff; --surface:#fff; --surface-2:#f2f2f2; --surface-3:#e1e3e1; --field:#e9eef6; --border:#e3e3e3; --border-strong:#c7c7c7; --outline:#747775;
  --text:#1f1f1f; --text-2:#444746; --accent:#0b57d0; --accent-text:#fff; --accent-soft:#d3e3fd; --accent-soft-text:#041e49;
  --hover:rgba(31,31,31,.08); --pressed:rgba(31,31,31,.12); --danger:#b3261e; --ok:#146c2e; --style:#0b57d0;
  --shadow:0 2px 6px 2px rgba(0,0,0,.15),0 1px 2px 0 rgba(0,0,0,.3);
  font: 13px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: var(--text);
  -webkit-font-smoothing: antialiased; text-align: left; letter-spacing: normal; text-transform: none; font-style: normal; font-weight: 400;
}
@media (prefers-color-scheme: dark) { .k {
  --bg:#202124; --surface:#292a2d; --surface-2:#303134; --surface-3:#444746; --field:#303134; --border:rgba(255,255,255,.1); --border-strong:#757575; --outline:#8e918f;
  --text:#e3e3e3; --text-2:#c4c7c5; --accent:#a8c7fa; --accent-text:#062e6f; --accent-soft:#004a77; --accent-soft-text:#c2e7ff;
  --hover:rgba(227,227,227,.08); --pressed:rgba(227,227,227,.12); --danger:#f2b8b5; --ok:#6dd58c; --style:#a8c7fa;
  --shadow:0 2px 6px 2px rgba(0,0,0,.3),0 1px 2px 0 rgba(0,0,0,.5);
} }
svg.i { flex: none; stroke: currentColor; fill: none; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; display: block; }
button { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* underlines */
.mark { position: fixed; height: 2px; border-radius: 1px; pointer-events: none; background: #d93025; opacity: .9; }
.mark.style { background: #1a73e8; }
.mark.hot { height: 3px; opacity: 1; }
.markbg { position: fixed; pointer-events: none; background: rgba(217,48,37,.12); border-radius: 2px; }
.markbg.style { background: rgba(26,115,232,.12); }

/* floating surfaces */
.pop { position: fixed; pointer-events: auto; background: var(--surface); border-radius: 12px; box-shadow: var(--shadow); color: var(--text); }
.card { width: 320px; padding: 12px 12px 8px; }
.card .cat { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-2); margin: 0 0 6px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #d93025; flex: none; }
.dot.style { background: #1a73e8; }
.fix { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px; margin: 0 0 4px; font-size: 15px; }
.fix del { color: var(--text-2); text-decoration-color: var(--danger); }
.fix .new { border: 0; background: var(--accent-soft); color: var(--accent-soft-text); font-weight: 500; font-size: 15px; padding: 2px 8px; border-radius: 6px; cursor: pointer; text-align: left; }
.fix .new:hover { filter: brightness(.96); }
.why { margin: 0 0 8px; color: var(--text-2); font-size: 12px; }
.acts { display: flex; gap: 4px; align-items: center; flex-wrap: wrap; }
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 14px; border-radius: 16px; border: 1px solid var(--border-strong); background: transparent; color: var(--accent); font: 500 13px system-ui, sans-serif; cursor: pointer; white-space: nowrap; }
.btn:hover { background: var(--hover); }
.btn.primary { background: var(--accent); color: var(--accent-text); border-color: transparent; }
.btn.tonal { background: var(--accent-soft); color: var(--accent-soft-text); border-color: transparent; }
.btn.ghost { border-color: transparent; }
.btn.small { height: 28px; padding: 0 10px; font-size: 12px; }
.btn[disabled] { opacity: .38; pointer-events: none; }
.ib { width: 32px; height: 32px; border: 0; border-radius: 50%; background: transparent; color: var(--text-2); display: inline-grid; place-items: center; cursor: pointer; flex: none; }
.ib:hover { background: var(--hover); }
.ib svg.i { width: 18px; height: 18px; }

/* corner button */
.fab { position: fixed; pointer-events: auto; width: 26px; height: 26px; border-radius: 50%; border: 0; padding: 0; cursor: pointer;
  background: var(--surface); color: var(--accent); box-shadow: 0 1px 3px rgba(0,0,0,.3); display: grid; place-items: center; font: 600 12px system-ui, sans-serif; transition: transform .1s; }
.fab:hover { transform: scale(1.08); }
.fab svg.i { width: 16px; height: 16px; stroke-width: 2.2; }
.fab.count { background: #d93025; color: #fff; }
.fab.count.style { background: #1a73e8; }
.fab.ok { color: var(--ok); }
.fab.busy::after { content: ""; position: absolute; inset: -2px; border-radius: 50%; border: 2px solid transparent; border-top-color: var(--accent); animation: spin .8s linear infinite; }
.fab.off { color: var(--text-2); }
@keyframes spin { to { transform: rotate(360deg); } }

/* panel */
.panel { width: 380px; max-height: min(560px, calc(100vh - 16px)); display: flex; flex-direction: column; overflow: hidden; }
.ph { display: flex; align-items: center; gap: 8px; padding: 8px 8px 4px 16px; min-height: 48px; }
.ph h2 { margin: 0; font-size: 15px; font-weight: 500; flex: 1; display: flex; align-items: center; gap: 8px; }
.ph h2 .n { font-size: 12px; color: var(--text-2); font-weight: 400; }
.pb { overflow: auto; padding: 0 16px 12px; flex: 1; }
.sec { margin: 8px 0 12px; }
.sec h3 { margin: 0 0 6px; font-size: 12px; font-weight: 500; color: var(--text-2); display: flex; align-items: center; justify-content: space-between; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { height: 28px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--border-strong); background: transparent; color: var(--text); font: 500 12px system-ui, sans-serif; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.chip:hover { background: var(--hover); }
.chip.on { background: var(--accent-soft); color: var(--accent-soft-text); border-color: transparent; }
.sug { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px; border-radius: 8px; cursor: pointer; border: 1px solid var(--border); margin-bottom: 6px; }
.sug:hover { background: var(--hover); }
.sug .t { flex: 1; min-width: 0; }
.sug .t small { display: block; color: var(--text-2); font-size: 12px; }
.sug del { color: var(--text-2); }
.sug b { font-weight: 500; }
.sug .dot { margin-top: 6px; }
.empty { color: var(--text-2); padding: 8px 0; display: flex; align-items: center; gap: 8px; }
.empty svg.i { color: var(--ok); }
.ask { display: flex; align-items: center; gap: 4px; height: 40px; border-radius: 20px; background: var(--field); padding: 0 4px 0 14px; }
.ask input { flex: 1; min-width: 0; height: 100%; border: 0; background: transparent; color: var(--text); font: 13px system-ui, sans-serif; outline: none; }
.ask:focus-within { box-shadow: inset 0 0 0 2px var(--accent); }
.result { border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; margin-top: 8px; }
.result .out { white-space: pre-wrap; max-height: 220px; overflow: auto; font-size: 13px; }
.result .out.wait { color: var(--text-2); }
.result .acts { margin-top: 8px; }
.tone { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.tag { height: 22px; padding: 0 8px; border-radius: 11px; background: var(--surface-2); color: var(--text); font-size: 12px; display: inline-flex; align-items: center; }
.muted { color: var(--text-2); }
.small { font-size: 12px; }
.menu { position: fixed; pointer-events: auto; min-width: 220px; padding: 8px 0; background: var(--surface); border-radius: 8px; box-shadow: var(--shadow); }
.menu button { display: flex; width: 100%; align-items: center; gap: 12px; min-height: 36px; padding: 6px 16px; border: 0; background: transparent; color: var(--text); font: 13px system-ui, sans-serif; cursor: pointer; text-align: left; }
.menu button:hover, .menu button:focus-visible { background: var(--hover); outline: none; }
.menu button svg.i { color: var(--text-2); width: 18px; height: 18px; }
.menu .sep { height: 1px; background: var(--border); margin: 8px 0; }
select.sel { height: 28px; border-radius: 8px; border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); font: 12px system-ui, sans-serif; padding: 0 6px; max-width: 160px; }

/* selection bubble */
.bub { position: fixed; pointer-events: auto; display: flex; align-items: center; gap: 2px; padding: 3px; border-radius: 18px; background: var(--surface); box-shadow: var(--shadow); }
.bub .ib { width: 30px; height: 30px; color: var(--accent); }
.bub .lbl { border: 0; background: transparent; color: var(--text); font: 500 12px system-ui, sans-serif; height: 30px; padding: 0 10px; border-radius: 15px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
.bub .lbl:hover { background: var(--hover); }
.bub .lbl svg.i { width: 16px; height: 16px; color: var(--accent); }
.sheet { width: 360px; padding: 4px 4px 10px; }
.tabs { display: flex; gap: 2px; padding: 4px 4px 0; align-items: center; }
.tab { height: 30px; padding: 0 12px; border: 0; border-radius: 15px; background: transparent; color: var(--text-2); font: 500 12px system-ui, sans-serif; cursor: pointer; }
.tab:hover { background: var(--hover); }
.tab.on { background: var(--accent-soft); color: var(--accent-soft-text); }
.sheet .body { padding: 8px 12px 0; }
.sheet .out { white-space: pre-wrap; font-size: 14px; max-height: 300px; overflow: auto; }
.sheet .src { color: var(--text-2); font-size: 12px; margin-top: 6px; max-height: 60px; overflow: hidden; }
.def .pos { font-style: italic; color: var(--text-2); font-size: 12px; }
.def .syn { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px; }

/* page-translation bar */
.bar { position: fixed; top: 12px; right: 12px; pointer-events: auto; display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 14px; border-radius: 22px; background: var(--surface); box-shadow: var(--shadow); max-width: calc(100vw - 24px); }
.bar .msg { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar .prog { width: 64px; height: 4px; border-radius: 2px; background: var(--surface-3); overflow: hidden; }
.bar .prog i { display: block; height: 100%; width: 0; background: var(--accent); transition: width .2s; }

.toast { position: fixed; left: 24px; bottom: 24px; pointer-events: auto; background: #303030; color: #f2f2f2; padding: 12px 16px; border-radius: 8px; box-shadow: var(--shadow); font: 13px system-ui, sans-serif; max-width: 420px; }
@media (prefers-color-scheme: dark) { .toast { background: #e3e3e3; color: #1f1f1f; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
@media (forced-colors: active) { .pop, .bub, .bar, .menu, .fab { border: 1px solid CanvasText; } .mark { background: Highlight; } }
`;

  // Close floating UI on Escape or a click elsewhere. Each opener registers a closer.
  const closers = new Set();
  RW.onDismiss = fn => { closers.add(fn); return () => closers.delete(fn); };
  RW.dismissAll = except => closers.forEach(fn => fn !== except && fn());
  addEventListener('keydown', e => { if (e.key === 'Escape' && closers.size) RW.dismissAll(); }, true);
  addEventListener('mousedown', e => { if (!RW.isOurs(e.composedPath()[0]) && !RW.isOurs(e.target)) RW.dismissAll(); }, true);

  // Messages from the background (context menu, shortcuts, popup).
  RW.handlers = {};
  api.runtime.onMessage.addListener((msg, _s, reply) => {
    const h = RW.handlers[msg?.type];
    if (!h) return false;
    Promise.resolve(h(msg)).then(r => reply(r ?? null), e => reply({ error: e.message }));
    return true;
  });
})();
