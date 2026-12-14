// The preview tab: shows the page on one or more devices.
import { hydrateIcons, icon, toast } from './icons.js';
import { getSettings, setSettings, getLayout, setLayout } from '../lib/settings.js';
import { DEVICES, GROUPS, RESPONSIVE, DEFAULT_DEVICE, OS_INFO, findDevice, uaFor, canRotate, customToDevice } from '../lib/devices.js';
import { frameGeometry, frameSVG, screenChrome } from '../lib/frames.js';
import { BROWSER, BROWSER_NAME, EXT_ORIGIN, CAN_RECORD } from '../lib/platform.js';
import { captureDevices } from './capture.js';
import { Recorder } from './recorder.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);

let S = await getSettings();
let layout = await getLayout();
const params = new URLSearchParams(location.search);
let currentURL = params.get('url') || '';
let access = false, mainWorld = true, headerRules = true;

// ---------------------------------------------------------------- background connection
// The port tells the background this tab is a preview (it then sends the device's user agent
// and lets framed sites display); its rules are removed when the port closes.
let port, attachSeq = 0;
const attachWaiters = new Map();
function connect() {
  port = chrome.runtime.connect({ name: 'preview' });
  port.onMessage.addListener(m => {
    if (m.type === 'attached') {
      access = m.access; mainWorld = m.main; headerRules = m.dnr;
      attachWaiters.get(m.id)?.(m); attachWaiters.delete(m.id);
    }
  });
  port.onDisconnect.addListener(() => { void chrome.runtime.lastError; setTimeout(() => { connect(); attach(); }, 100); });
}
connect();
setInterval(() => { try { port.postMessage({ type: 'ping' }); } catch {} }, 20000);

/** Header user agent for the tab: the first device's (one per tab is all the browser allows). */
function headerDevice() {
  const inst = instances.find(i => uaFor(i.dev)) || instances[0];
  if (!inst) return null;
  const ua = uaFor(inst.dev);
  const info = OS_INFO[inst.dev.os];
  return ua ? { ua, mobile: info?.mobile, chPlatform: info?.chPlatform } : null;
}
function attach() {
  const id = ++attachSeq;
  return new Promise(res => {
    attachWaiters.set(id, res);
    try { port.postMessage({ type: 'attach', id, device: headerDevice() }); } catch { res({}); }
  });
}

// ---------------------------------------------------------------- device instances
let uid = 0;
const instances = [];
let active = null;

// Small files nearly every site has. One of them only has to load in the frame.
const BOOT_FILES = ['/robots.txt', '/favicon.ico'];
// Addresses that may only work once (sign-in handovers): never loaded a second time.
const ONE_TIME = /[?&#](code|state|tok|token|ticket|nonce|assertion|saml\w*|\w+_token)=/i;
const originOf = u => { try { return new URL(u).origin; } catch { return ''; } };

class Device {
  constructor(spec) {
    this.uid = ++uid;
    this.id = spec.id;
    this.landscape = !!spec.landscape;
    this.rw = spec.w || RESPONSIVE.w; this.rh = spec.h || RESPONSIVE.h; // responsive size
    this.url = '';
    this.title = '';
    this.colors = { themeColor: '', background: '' };
    this.el = document.createElement('div');
    this.el.className = 'dev';
    this.el.dataset.uid = this.uid;
    this.resolve();
  }
  resolve() {
    const d = findDevice(this.id, S.customDevices) || findDevice(DEFAULT_DEVICE);
    this.id = d.id;
    this.dev = d.id === 'responsive' ? { ...RESPONSIVE, w: this.rw, h: this.rh } : d;
    if (!canRotate(this.dev)) this.landscape = false;
  }
  spec() { return { id: this.id, landscape: this.landscape, ...(this.id === 'responsive' ? { w: this.rw, h: this.rh } : {}) }; }
  get touch() { return S.touch && this.dev.type !== 'desktop'; }
  config() {
    const d = this.dev, info = OS_INFO[d.os];
    const c = { id: this.uid, touch: this.touch, hideScrollbars: S.hideScrollbars && d.type !== 'desktop', dpr: d.dpr,
      sw: this.landscape ? d.h : d.w, sh: this.landscape ? d.w : d.h };
    const ua = uaFor(d);
    if (ua) Object.assign(c, { ua, platform: info?.platform, vendor: info?.vendor, mobile: info?.mobile, chPlatform: info?.chPlatform });
    return c;
  }

  render() {
    const d = this.dev;
    const g = this.geo = frameGeometry(d, this.landscape, S.frame);
    const ch = this.chrome = screenChrome(d, this.landscape, S);
    const sw = this.landscape ? d.h : d.w, sh = this.landscape ? d.w : d.h;
    const resp = d.id === 'responsive';
    const typeIcon = { phone: 'phone', tablet: 'tablet', desktop: 'laptop', watch: 'watch', responsive: 'responsive' }[d.type];
    this.el.innerHTML = `
      <div class="dev-head">
        <button class="name" data-a="pick" title="Change device" aria-haspopup="menu">${icon(typeIcon)}<span>${esc(d.name)}</span>${icon('chevron')}</button>
        <span class="dims">${resp ? `<input type="number" min="200" max="3840" value="${sw}" data-a="w" aria-label="Width"> × <input type="number" min="200" max="3840" value="${sh}" data-a="h" aria-label="Height">` : `${sw} × ${sh}`}</span>
        ${canRotate(d) ? `<button class="btn icon" data-a="rotate" title="Rotate" aria-label="Rotate">${icon('rotate')}</button>` : ''}
        <button class="btn icon" data-a="shot" title="Screenshot" aria-label="Screenshot" aria-haspopup="menu">${icon('camera')}</button>
        ${CAN_RECORD ? `<button class="btn icon" data-a="record" title="Record video" aria-label="Record video">${icon('record')}</button>` : ''}
        ${instances.length > 1 ? `<button class="btn icon" data-a="close" title="Remove" aria-label="Remove device">${icon('x')}</button>` : ''}
      </div>
      <div class="dev-stage">
        <div class="dev-body${S.frame && d.frame !== 'none' ? '' : ' no-frame'}" style="width:${g.W}px;height:${g.H}px">
          ${frameSVG(g, 'under')}
          <div class="screen" style="left:${g.screen.x}px;top:${g.screen.y}px;width:${g.screen.w}px;height:${g.screen.h}px;border-radius:${g.screen.r}px">
            ${this.statusBarHTML()}
            ${this.topBarHTML()}
            <div class="viewport">${ch.insetL ? `<div class="inset" style="width:${ch.insetL}px"></div>` : ''}<div class="slot" style="flex:1;min-width:0;display:flex;position:relative"></div>${ch.insetR ? `<div class="inset" style="width:${ch.insetR}px"></div>` : ''}</div>
            ${this.bottomBarHTML()}
            ${ch.nav ? `<div class="nav-gesture" style="height:${ch.nav}px"><i></i></div>` : ''}
            ${ch.home && !ch.bottom ? '<i class="home-ind"></i>' : ''}
            <div class="kb" aria-hidden="true"></div>
          </div>
          ${frameSVG(g, 'over')}
          ${resp ? '<div class="rz e" data-rz="e"></div><div class="rz s" data-rz="s"></div><div class="rz se" data-rz="se"></div>' : ''}
        </div>
      </div>`;
    this.head = this.el.querySelector('.dev-head');
    this.stageEl = this.el.querySelector('.dev-stage');
    this.body = this.el.querySelector('.dev-body');
    this.screen = this.el.querySelector('.screen');
    this.slot = this.el.querySelector('.slot');
    this.kb = this.el.querySelector('.kb');
    this.el.classList.toggle('active', this === active && instances.length > 1);
    this.makeFrame();
    this.paintColors();
    this.tick();
  }

  /** boot: { url, n } opens the page through the site's n-th boot file (see content/frame.js). */
  makeFrame(url = this.url || currentURL, boot = null, keep = false) {
    clearTimeout(this.loadTimer);
    if (!boot && !keep) { this.bootTried = ''; this.viaWorker = false; this.reloaded = new Set(); this.moved = new Map(); }
    this.boot = boot;
    this.fresh = true; // nothing clicked or typed in it yet: safe to load again
    this.slot.querySelector('iframe')?.remove();
    this.slot.querySelector('.msg')?.remove();
    this.loaded = false;
    if (!access || !url) {
      if (!url && access) this.message('<b>Enter a web address</b><p>Type the address of the page you want to preview in the bar above. Local servers like <code>localhost:3000</code> work too.</p>');
      return;
    }
    const f = document.createElement('iframe');
    // The page's window name carries the device settings to the device script (content/).
    const name = 'mobilepreview:' + JSON.stringify(this.config());
    f.name = boot ? 'mobilepreview:' + JSON.stringify({ id: this.uid, boot: { url, name } }) : name;
    f.setAttribute('sandbox', 'allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts allow-downloads allow-pointer-lock allow-presentation allow-orientation-lock allow-storage-access-by-user-activation');
    f.setAttribute('allow', 'autoplay; fullscreen; clipboard-write; encrypted-media; picture-in-picture; web-share; accelerometer; gyroscope');
    f.title = this.dev.name;
    f.src = boot ? new URL(BOOT_FILES[boot.n], url).href : url;
    this.url = url;
    f.addEventListener('load', () => {
      // The device script says hello from every page it runs in. No hello: the browser showed
      // an error page (refused to frame it, no connection) or a page scripts can't run in.
      if (this.iframe === f) this.checkLoaded();
    });
    this.slot.appendChild(f);
    this.iframe = f;
  }
  checkLoaded() {
    clearTimeout(this.loadTimer);
    // The script runs before the page loads, so half a second without a hello is enough to try
    // another way; the error message waits longer.
    if (!this.loaded) this.loadTimer = setTimeout(() => this.retry(), 500);
  }
  /** The page didn't show. The usual reason is the site's service worker: go around it. */
  async retry(url = this.url) {
    const f = this.iframe;
    const n = this.boot ? this.boot.n + 1 : 0;
    if (this.boot?.ok) return this.failed();
    if (n < BOOT_FILES.length && /^https?:/.test(url) && (this.boot || this.bootTried !== url)) {
      // The boot file has to come from where the address ends up after redirects.
      let end = url;
      if (!this.boot) {
        const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000);
        end = await fetch(url, { credentials: 'include', signal: stop.signal }).then(r => r.url, () => url);
        clearTimeout(t); stop.abort();
        if (this.iframe !== f || this.loaded) return;
      }
      this.bootTried = url;
      return this.makeFrame(end, { n });
    }
    // No boot file worked, but the page does show through the site's service worker: use that.
    if (this.viaWorker && this.boot) return this.makeFrame(url, null, true);
    this.loadTimer = setTimeout(() => { if (!this.loaded && this.iframe === f) this.failed(); }, 2500);
  }
  /** The window of the device's page: the frame, or the <object> inside its boot page. */
  get win() {
    const w = this.iframe?.contentWindow;
    if (!this.boot) return w;
    // Reading [0] of another site's window throws while it has no frames.
    return w?.length ? w[0] : null;
  }
  message(html, buttons = []) {
    this.slot.querySelector('.msg')?.remove();
    const m = document.createElement('div');
    m.className = 'msg';
    m.innerHTML = `${html}${buttons.length ? `<div class="btns">${buttons.map((b, i) => `<button class="btn${i ? '' : ' primary'}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div>` : ''}`;
    m.addEventListener('click', e => { const b = e.target.closest('button[data-i]'); if (b) buttons[+b.dataset.i].run(); });
    this.slot.appendChild(m);
  }
  failed() {
    const url = this.url;
    let host = ''; try { host = new URL(url).host; } catch {}
    for (const h of this.el.querySelectorAll('.host')) h.textContent = host;
    const why = headerRules
      ? `${esc(host || 'This page')} didn’t load here. It may be offline, need a sign-in that blocks embedding, or be a page ${BROWSER_NAME} doesn’t let extensions show.`
      : `${esc(host || 'This site')} doesn’t allow being shown inside another page, and ${BROWSER_NAME} doesn’t let MobilePreview lift that.`;
    this.message(`<b>Can’t show this page</b><p>${why}</p>`, [
      { label: 'Try again', run: () => this.makeFrame(url) },
      { label: 'Open in a tab', run: () => chrome.tabs.create({ url }) },
    ]);
  }
  post(type, extra = {}) {
    try { this.win?.postMessage({ mobilepreviewCmd: 1, type, ...extra }, '*'); } catch {}
  }
  go(url) {
    if (!url) return;
    let sameSite = !this.boot;
    try { sameSite ||= new URL(url).origin === new URL(this.url).origin; } catch {}
    if (this.loaded && this.iframe && sameSite) this.post('go', { url });
    else this.makeFrame(url);
    this.url = url;
  }

  // ---------------------------------------------------------------- screen chrome
  statusBarHTML() {
    const ch = this.chrome;
    if (!ch.status) return '';
    const cls = `sb ${ch.kind}${this.dev.frame === 'notch' ? ' notch' : ''}${this.dev.frame === 'home' ? ' home' : ''}`;
    const sig = '<svg width="17" height="11" viewBox="0 0 17 11"><rect x="0" y="7" width="3" height="4" rx="1"/><rect x="4.5" y="5" width="3" height="6" rx="1"/><rect x="9" y="2.5" width="3" height="8.5" rx="1"/><rect x="13.5" y="0" width="3" height="11" rx="1"/></svg>';
    const wifi = '<svg width="15" height="11" viewBox="0 0 15 11"><path d="M7.5 2.3c2.2 0 4.2.8 5.7 2.2l1.2-1.2A9.9 9.9 0 0 0 7.5.6 9.9 9.9 0 0 0 .6 3.3l1.2 1.2a8.2 8.2 0 0 1 5.7-2.2zm0 3.3c1.3 0 2.5.5 3.4 1.3l1.2-1.2a6.6 6.6 0 0 0-9.2 0l1.2 1.2c.9-.8 2.1-1.3 3.4-1.3zm0 3.3c.4 0 .8.2 1.1.4L7.5 10.5 6.4 9.3c.3-.2.7-.4 1.1-.4z"/></svg>';
    const batt = ch.kind === 'android' || ch.kind === 'androidtab'
      ? '<svg width="9" height="14" viewBox="0 0 9 14"><rect x="2.5" y="0" width="4" height="2" rx=".5"/><rect x="0" y="1.5" width="9" height="12.5" rx="1.5"/></svg>'
      : '<svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".4"/><rect x="2" y="2" width="17" height="9" rx="2"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2z" opacity=".4"/></svg>';
    if (this.dev.frame === 'home') return `<div class="${cls}" style="height:${ch.status}px"><span class="icons">${sig}${wifi}</span><span class="time"></span><span class="icons">${batt}</span></div>`;
    const left = ch.kind === 'ipados' ? '<span><span class="time"></span>&nbsp; <span class="date"></span></span>' : '<span class="time"></span>';
    return `<div class="${cls}" style="height:${ch.status}px">${left}<span class="icons">${sig}${wifi}${batt}</span></div>`;
  }
  topBarHTML() {
    const ch = this.chrome;
    if (!ch.top) return '';
    const lock = '<svg viewBox="0 0 24 24"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8.5a3 3 0 0 1 6 0V11"/></svg>';
    const host = '<span class="host"></span>';
    const reload = '<svg viewBox="0 0 24 24"><path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.5v4h-4"/></svg>';
    const back = '<svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>', fwd = '<svg viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>';
    const share = '<svg viewBox="0 0 24 24"><path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M8 11H6v10h12V11h-2"/></svg>';
    const plus = '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>';
    const tabs = '<svg viewBox="0 0 24 24"><rect x="4" y="7" width="13" height="13" rx="2"/><path d="M8 4h10a2 2 0 0 1 2 2v10"/></svg>';
    const dots = '<svg viewBox="0 0 24 24"><circle cx="12" cy="5.5" r=".8" fill="currentColor"/><circle cx="12" cy="12" r=".8" fill="currentColor"/><circle cx="12" cy="18.5" r=".8" fill="currentColor"/></svg>';
    const homeI = '<svg viewBox="0 0 24 24"><path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/></svg>';
    let inner;
    switch (ch.kind) {
      case 'ios': inner = `<div class="pill">${lock}${host}</div>`; return `<div class="bb ios-top" style="height:${ch.top}px">${inner}</div>`;
      case 'android': case 'androidtab': inner = `${homeI}<div class="pill">${lock}${host}</div><span class="tabs">1</span>${dots}`; return `<div class="bb android" style="height:${ch.top}px">${inner}</div>`;
      case 'ipados': inner = `${back}${fwd}<div class="pill">${lock}${host}${reload}</div>${share}${plus}${tabs}`; return `<div class="bb ipados" style="height:${ch.top}px">${inner}</div>`;
      default: inner = `<span class="dots"><i></i><i></i><i></i></span>${back}${fwd}${reload}<div class="pill">${lock}${host}</div>`; return `<div class="bb desktop" style="height:${ch.top}px">${inner}</div>`;
    }
  }
  bottomBarHTML() {
    const ch = this.chrome;
    if (!ch.bottom) return '';
    const back = '<svg viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg>';
    const dots = '<svg viewBox="0 0 24 24"><circle cx="5.5" cy="12" r=".8" fill="currentColor"/><circle cx="12" cy="12" r=".8" fill="currentColor"/><circle cx="18.5" cy="12" r=".8" fill="currentColor"/></svg>';
    const lock = '<svg viewBox="0 0 24 24"><rect x="6" y="11" width="12" height="9" rx="2"/><path d="M9 11V8.5a3 3 0 0 1 6 0V11"/></svg>';
    return `<div class="bb ios-bottom" style="height:${ch.bottom}px"><div class="row">${back}<div class="pill">${lock}<span class="host"></span></div>${dots}</div>${ch.home ? '<i class="home-ind"></i>' : ''}</div>`;
  }
  tick() {
    const t = this.el.querySelector('.sb .time');
    if (!t) return;
    const n = new Date();
    t.textContent = this.chrome.kind === 'android' || this.chrome.kind === 'androidtab'
      ? n.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '')
      : n.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
    const d = this.el.querySelector('.sb .date');
    if (d) d.textContent = n.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  }
  paintColors() {
    // Status bar and system areas take the page's theme colour (or its background), like phones do.
    const c = this.colors.themeColor || this.colors.background || '';
    const s = this.screen;
    if (!s) return;
    if (c) {
      s.style.setProperty('--status-bg', c);
      s.style.setProperty('--status-fg', isDark(c) ? '#fff' : '#000');
    }
    // System navigation areas follow the page background.
    const bg = this.colors.background;
    if (bg) { s.style.setProperty('--page-bg', bg); s.style.setProperty('--page-fg', isDark(bg) ? '#fff' : '#000'); }
    let host = '';
    try { const u = new URL(this.url); host = u.protocol === 'file:' ? u.pathname.split('/').pop() : u.hostname.replace(/^www\./, ''); } catch {}
    for (const h of this.el.querySelectorAll('.host')) h.textContent = host;
  }

  // ---------------------------------------------------------------- on-screen keyboard
  keyboard(show, inputType = 'text') {
    if (!S.keyboard || this.dev.type === 'desktop' || this.dev.type === 'watch' || this.dev.type === 'responsive') show = false;
    if (!show) { this.kb.classList.remove('open'); return; }
    const numeric = /^(number|tel|numeric|decimal)$/.test(inputType);
    const android = this.dev.os === 'android' || this.dev.os === 'androidtab';
    const tablet = this.dev.type === 'tablet';
    const land = this.landscape;
    const kh = tablet ? 56 : land ? 34 : 42;
    this.kb.className = `kb${android ? ' android' : ''}${numeric ? ' num' : ''}`;
    this.kb.style.setProperty('--kh', `${numeric ? kh + 4 : kh}px`);
    this.kb.style.setProperty('--kgap', `${land ? 6 : tablet ? 10 : 11}px`);
    this.kb.style.setProperty('--kmax', tablet ? '90px' : '64px');
    this.kb.style.setProperty('--kbottom', `${this.chrome.home ? (land ? 22 : 34) : android ? 22 : 8}px`);
    this.kbMode = numeric ? 'num' : 'abc';
    this.kbShift = false;
    this.paintKeyboard();
    this.kb.classList.add('open');
    // Keep the text field visible above the keyboard, like phones do.
    const vp = this.screen.querySelector('.viewport');
    const covered = vp.offsetTop + vp.offsetHeight - (this.screen.offsetHeight - this.kb.offsetHeight);
    if (covered > 0) this.post('reveal', { covered });
  }
  paintKeyboard() {
    const rows = {
      abc: ['qwertyuiop', 'asdfghjkl', ['⇧', ...'zxcvbnm', '⌫'], ['123', ',', 'space', '.', 'return']],
      sym: ['1234567890', '-/:;()$&@"', ['#+=', ...'.,?!\'', '⌫'], ['ABC', ',', 'space', '.', 'return']],
      sym2: ['[]{}#%^*+=', '_\\|~<>€£¥•', ['123', ...'.,?!\'', '⌫'], ['ABC', ',', 'space', '.', 'return']],
      num: ['123', '456', '789', ['.', '0', '⌫']],
    }[this.kbMode];
    const label = k => k === 'space' ? (this.dev.os.startsWith('android') ? '' : 'space') : k === 'return' ? (this.dev.os.startsWith('android') ? '↵' : 'return') : this.kbShift && k.length === 1 ? k.toUpperCase() : k;
    const cls = k => ['⇧', '⌫', '123', 'ABC', '#+='].includes(k) ? 'mod' : k === 'space' ? 'space' : k === 'return' ? 'ret' : '';
    this.kb.innerHTML = rows.map(r => `<div class="krow">${[...(typeof r === 'string' ? r : r)].map(k => `<button type="button" tabindex="-1" data-k="${esc(k)}" class="${cls(k)}${k === '⇧' && this.kbShift ? ' on' : ''}">${esc(label(k))}</button>`).join('')}</div>`).join('');
  }
  keyPress(k) {
    switch (k) {
      case '⇧': this.kbShift = !this.kbShift; return this.paintKeyboard();
      case '123': this.kbMode = 'sym'; return this.paintKeyboard();
      case '#+=': this.kbMode = 'sym2'; return this.paintKeyboard();
      case 'ABC': this.kbMode = 'abc'; return this.paintKeyboard();
      case '⌫': return this.post('key', { key: 'Backspace' });
      case 'space': return this.post('key', { key: ' ' });
      case 'return': return this.post('key', { key: 'Enter' });
    }
    this.post('key', { key: this.kbShift ? k.toUpperCase() : k });
    if (this.kbShift) { this.kbShift = false; this.paintKeyboard(); }
  }
}

function isDark(color) {
  const c = document.createElement('canvas').getContext('2d');
  c.fillStyle = '#fff'; c.fillStyle = color;
  const v = c.fillStyle;
  let r, g, b;
  if (v.startsWith('#')) { r = parseInt(v.slice(1, 3), 16); g = parseInt(v.slice(3, 5), 16); b = parseInt(v.slice(5, 7), 16); }
  else [r, g, b] = (v.match(/[\d.]+/g) || [255, 255, 255]).map(Number);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 140;
}

// ---------------------------------------------------------------- layout
const devicesEl = $('devices'), stage = $('stage');
const GAP = 32, HEAD = 42, HEAD_W = 284; // HEAD_W: narrowest a device's title bar gets
const slotW = (i, s) => Math.max(Math.round(i.geo.W * s), HEAD_W);
/** Best zoom to fit every device in the tab, and how many devices go on each row. */
function fitLayout() {
  const presenting = document.body.classList.contains('presenting');
  const head = presenting ? 0 : HEAD;
  const W = stage.clientWidth - 48, H = stage.clientHeight - 48;
  const n = instances.length;
  let best = { s: 0, per: n };
  for (let rows = 1; rows <= n; rows++) {
    const per = Math.ceil(n / rows);
    let s = 1;
    // Title bars have a minimum width, so solve for the zoom a few times.
    for (let k = 0; k < 4; k++) {
      let t = 4, rowsH = 0;
      for (let r = 0; r < rows; r++) {
        const row = instances.slice(r * per, (r + 1) * per);
        if (!row.length) continue;
        const fixed = presenting ? 0 : row.reduce((a, i) => a + Math.max(0, HEAD_W - i.geo.W * s), 0);
        t = Math.min(t, (W - GAP * (row.length - 1) - fixed) / row.reduce((a, i) => a + (presenting || i.geo.W * s >= HEAD_W ? i.geo.W : 0), 0.0001));
        rowsH += Math.max(...row.map(i => i.geo.H));
      }
      s = Math.min(t, (H - rows * head - (rows - 1) * GAP) / rowsH);
    }
    if (s > best.s + 1e-6) best = { s, per };
  }
  return { s: Math.max(0.05, Math.min(1, best.s)), per: best.per };
}
function applyLayout(scale) {
  let per = 0;
  if (scale == null) {
    if (layout.zoom === 'fit') ({ s: scale, per } = fitLayout());
    else scale = +layout.zoom;
  }
  const presenting = document.body.classList.contains('presenting');
  for (const i of instances) {
    const w = Math.round(i.geo.W * scale), h = Math.round(i.geo.H * scale);
    i.stageEl.style.width = `${w}px`; i.stageEl.style.height = `${h}px`;
    i.body.style.transform = `scale(${scale})`;
    i.el.style.width = `${presenting ? w : slotW(i, scale)}px`;
    // Hide the size label when it would squeeze the name (Responsive's size inputs need less room).
    i.el.classList.toggle('narrow', w < (i.dev.type === 'responsive' ? 300 : 350));
    i.scale = scale;
  }
  // Make the rows wrap where the fit was computed.
  let maxRow = 0;
  if (per) for (let k = 0; k < instances.length; k += per) {
    const row = instances.slice(k, k + per);
    maxRow = Math.max(maxRow, row.reduce((a, i) => a + (presenting ? Math.round(i.geo.W * scale) : slotW(i, scale)), 0) + GAP * (row.length - 1));
  }
  devicesEl.style.maxWidth = per ? `${maxRow + 48 + 2}px` : '';
}
new ResizeObserver(() => applyLayout()).observe(stage);

function renderAll() {
  devicesEl.replaceChildren(...instances.map(i => i.el));
  for (const i of instances) i.render();
  applyLayout();
}
function save() {
  layout.devices = instances.map(i => i.spec());
  setLayout(layout);
}
function setActive(inst) {
  if (active === inst) return;
  active = inst;
  for (const i of instances) i.el.classList.toggle('active', i === active && instances.length > 1);
  if (inst?.url) showURL(inst.url);
}

async function addDevice(id) {
  const inst = new Device({ id });
  inst.url = active?.url || currentURL;
  instances.push(inst);
  renderAll();
  save();
  await attach(); // header user agent may change with the first device
  inst.el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  setActive(inst);
}
async function replaceDevice(inst, id) {
  const url = inst.url;
  inst.id = id; inst.resolve(); inst.url = url;
  if (instances.indexOf(inst) === 0) await attach();
  inst.render(); applyLayout(); save();
}
function removeDevice(inst) {
  if (instances.length < 2) return;
  instances.splice(instances.indexOf(inst), 1);
  if (active === inst) active = instances[0];
  renderAll(); save(); attach();
}

// ---------------------------------------------------------------- messages from framed pages
const leaders = new Map(); // inst -> time until which its next page load leads the others
window.addEventListener('message', e => {
  const m = e.data;
  if (!m || m.mobilepreview !== 1) return;
  // A page that is unloading may no longer be its frame's window: fall back to the device id.
  const inst = instances.find(i => i.iframe && (i.win === e.source || i.iframe.contentWindow === e.source))
    || (m.type === 'leaving' ? instances.find(i => i.uid === m.id) : null);
  if (!inst) return;
  switch (m.type) {
    case 'boot':
      if (!inst.boot) break;
      inst.boot.ok = true;
      clearTimeout(inst.loadTimer);
      inst.loadTimer = setTimeout(() => { if (!inst.loaded) inst.failed(); }, 20000);
      break;
    case 'boot-load':
      if (!inst.loaded) { clearTimeout(inst.loadTimer); inst.loadTimer = setTimeout(() => { if (!inst.loaded) inst.failed(); }, m.error ? 500 : 2500); }
      break;
    case 'cookies-late': {
      const o = new URL(inst.url).origin;
      if (inst.fresh && !inst.reloaded.has(o) && !ONE_TIME.test(inst.url)) {
        inst.reloaded.add(o);
        // Opened again from here, not with the page's own reload, so it still is an ordinary visit.
        if (inst.boot) inst.post('reload'); else inst.makeFrame(inst.url, null, true);
      }
      break;
    }
    case 'hello': {
      if (m.viaWorker && inst.fresh && !inst.boot && inst.bootTried !== m.url && !ONE_TIME.test(m.url)) {
        inst.bootTried = m.url; inst.viaWorker = true;
        inst.makeFrame(m.url, { n: 0 });
        break;
      }
      // The page moved to another site than its boot page's (twitter.com to x.com, by script).
      // In there it would be a third party without its session: start over on its own site.
      const o = originOf(m.url);
      if (inst.boot && /^http/.test(o) && o !== originOf(inst.iframe.src) && !ONE_TIME.test(m.url)
        && performance.now() - (inst.moved.get(o) ?? -1e9) > 5000) { // two sites sending you back and forth
        inst.moved.set(o, performance.now());
        inst.makeFrame(m.url, { n: 0 });
        break;
      }
      inst.page = m.page;
      inst.loaded = true;
      clearTimeout(inst.loadTimer);
      inst.slot.querySelector('.msg')?.remove();
      inst.url = m.url;
      inst.colors = { themeColor: '', background: '' };
      inst.keyboard(false);
      if ((leaders.get(inst) || 0) > performance.now()) { leaders.delete(inst); follow(inst, m.url); }
      if (inst === active || instances.length === 1) showURL(m.url);
      inst.paintColors();
      break;
    }
    case 'state': {
      inst.loaded = true;
      const changed = inst.url !== m.url;
      inst.url = m.url; inst.title = m.title;
      inst.colors = { themeColor: m.themeColor, background: m.background };
      inst.paintColors();
      if (inst === active || instances.length === 1) { showURL(m.url); document.title = m.title ? `${m.title} · MobilePreview` : 'MobilePreview'; }
      if (changed && m.gesture) { setActive(inst); follow(inst, m.url); }
      break;
    }
    case 'leaving':
      if (m.page === inst.page) { // not a late message from the page before
        inst.loaded = false;
        if (m.to) inst.url = m.to;
      }
      if (m.gesture) inst.fresh = false;
      if (m.gesture) { leaders.set(inst, performance.now() + 15000); setActive(inst); }
      break;
    case 'scroll':
      if (S.syncScroll) for (const o of instances) if (o !== inst) o.post('scroll', { x: m.x, y: m.y });
      break;
    case 'focus':
      inst.keyboard(m.editable, m.inputType);
      if (m.editable) setActive(inst);
      break;
  }
});
function follow(leader, url) {
  if (!S.syncNav) return;
  for (const o of instances) if (o !== leader && o.url !== url) o.go(url);
}

// ---------------------------------------------------------------- address bar & navigation
const urlInput = $('url');
function showURL(u) {
  if (document.activeElement === urlInput) return;
  urlInput.value = u && u !== 'about:blank' ? u : '';
  $('lead').innerHTML = icon(/^https:/.test(u) ? 'lock' : 'globe');
  currentURL = u;
  const p = new URL(location.href);
  if (u && p.searchParams.get('url') !== u) { p.searchParams.set('url', u); history.replaceState(null, '', p); }
}
function normalize(text) {
  const t = text.trim();
  if (!t) return '';
  if (/^[a-z][a-z0-9+.-]*:/i.test(t) && !/^localhost:\d/i.test(t)) return t;
  if (/^(localhost|127\.0\.0\.1|\[::1\]|[\w-]+\.local)(:\d+)?(\/|$)/i.test(t) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/|$)/.test(t)) return `http://${t}`;
  if (/\s/.test(t) || !/\.[a-z]{2,}(:\d+)?(\/|$|\?|#)/i.test(t)) return `https://duckduckgo.com/?q=${encodeURIComponent(t)}`;
  return `https://${t}`;
}
$('omnibox').addEventListener('submit', e => {
  e.preventDefault();
  const u = normalize(urlInput.value);
  if (!u) return;
  urlInput.blur();
  currentURL = u;
  showURL(u);
  for (const i of (S.syncNav ? instances : [active || instances[0]])) i.makeFrame(u);
});
urlInput.addEventListener('focus', () => urlInput.select());
urlInput.addEventListener('keydown', e => { if (e.key === 'Escape') { urlInput.blur(); showURL(active?.url || currentURL); } });
const targets = () => (S.syncNav ? instances : [active || instances[0]]);
$('back').onclick = () => targets().forEach(i => i.post('back'));
$('forward').onclick = () => targets().forEach(i => i.post('forward'));
$('reload').onclick = () => targets().forEach(i => (i.loaded ? i.post('reload') : i.makeFrame(i.url || currentURL)));

// ---------------------------------------------------------------- device header actions
devicesEl.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  const inst = instances.find(i => i.el.contains(e.target));
  if (!inst) return;
  setActive(inst);
  if (!b) return;
  switch (b.dataset.a) {
    case 'pick': openPicker(b, id => replaceDevice(inst, id), inst.id); break;
    case 'rotate': inst.landscape = !inst.landscape; inst.render(); applyLayout(); save(); break;
    case 'close': removeDevice(inst); break;
    case 'shot': openShotMenu(b, [inst]); break;
    case 'record': recorder.active ? recorder.stop() : recorder.start(inst); break;
  }
});
devicesEl.addEventListener('change', e => {
  const a = e.target.dataset.a;
  if (a !== 'w' && a !== 'h') return;
  const inst = instances.find(i => i.el.contains(e.target));
  const v = Math.max(200, Math.min(3840, Math.round(+e.target.value) || 400));
  if ((a === 'w') !== inst.landscape) inst.rw = v; else inst.rh = v;
  inst.resolve(); inst.render(); applyLayout(); save();
});
// Keys of the on-screen keyboard: keep the focus in the page's text field.
devicesEl.addEventListener('mousedown', e => {
  const k = e.target.closest('.kb button');
  if (!k) return;
  e.preventDefault();
  instances.find(i => i.el.contains(k))?.keyPress(k.dataset.k);
});

// Responsive device: drag the handles to resize.
devicesEl.addEventListener('pointerdown', e => {
  const h = e.target.closest('.rz');
  if (!h) return;
  e.preventDefault();
  const inst = instances.find(i => i.el.contains(h));
  const kind = h.dataset.rz;
  const x0 = e.clientX, y0 = e.clientY;
  const w0 = inst.landscape ? inst.rh : inst.rw, h0 = inst.landscape ? inst.rw : inst.rh;
  const shield = document.createElement('div');
  shield.className = 'drag-shield';
  shield.style.cursor = getComputedStyle(h).cursor;
  document.body.appendChild(shield);
  h.classList.add('on');
  const fixed = inst.scale; // keep the zoom while dragging, re-fit afterwards
  const move = ev => {
    const s = inst.scale || 1;
    const nw = kind.includes('e') ? Math.max(200, Math.min(3840, Math.round(w0 + (ev.clientX - x0) / s))) : w0;
    const nh = kind.includes('s') ? Math.max(200, Math.min(3840, Math.round(h0 + (ev.clientY - y0) / s))) : h0;
    if (inst.landscape) { inst.rw = nh; inst.rh = nw; } else { inst.rw = nw; inst.rh = nh; }
    inst.resolve();
    // Resize in place without reloading the page.
    const g = inst.geo = frameGeometry(inst.dev, inst.landscape, S.frame);
    inst.body.style.width = `${g.W}px`; inst.body.style.height = `${g.H}px`;
    Object.assign(inst.screen.style, { width: `${g.screen.w}px`, height: `${g.screen.h}px` });
    const [wi, hi] = inst.head.querySelectorAll('.dims input');
    wi.value = nw; hi.value = nh;
    applyLayout(fixed);
  };
  const up = () => {
    shield.remove(); h.classList.remove('on');
    removeEventListener('pointermove', move); removeEventListener('pointerup', up);
    applyLayout(); save();
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
});

// Which device was used last (for the address bar and single-device actions).
addEventListener('blur', () => setTimeout(() => {
  const f = document.activeElement;
  if (f?.tagName === 'IFRAME') setActive(instances.find(i => i.iframe === f));
}, 0));

// ---------------------------------------------------------------- menus
let openMenu = null;
function closeMenu() {
  if (!openMenu) return;
  openMenu.menu.classList.remove('open');
  openMenu.anchor?.setAttribute('aria-expanded', 'false');
  const a = openMenu.anchor; openMenu = null;
  // Give the focus back to the button that opened the menu (if it's still in the page).
  if (a?.isConnected && document.activeElement !== urlInput) a.focus({ preventScroll: true });
}
function showMenu(menu, anchor) {
  if (openMenu?.menu === menu) return closeMenu();
  closeMenu();
  menu.classList.add('open');
  const r = anchor.getBoundingClientRect();
  const mw = menu.offsetWidth, mh = menu.offsetHeight;
  let left = Math.min(innerWidth - mw - 8, Math.max(8, r.right - mw));
  if (r.left + mw < innerWidth - 8 && anchor.closest('.dev-head')) left = r.left;
  const top = r.bottom + 4 + mh > innerHeight - 8 ? Math.max(8, r.top - mh - 4) : r.bottom + 4;
  menu.style.left = `${left}px`; menu.style.top = `${top}px`;
  anchor.setAttribute('aria-expanded', 'true');
  openMenu = { menu, anchor };
  const first = menu.querySelector('input, .item');
  first?.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', e => { if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.anchor.contains(e.target)) closeMenu(); }, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (openMenu) { closeMenu(); return; }
    if (document.body.classList.contains('presenting')) setPresenting(false);
  }
  if (openMenu && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    const items = [...openMenu.menu.querySelectorAll('.item:not([hidden])')];
    if (!items.length) return;
    e.preventDefault();
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
});
addEventListener('blur', closeMenu);

// Device picker (add / change device)
const picker = $('picker'), pickerList = $('pickerList'), pickerQ = $('pickerQ');
let pickCb = null, pickCur = null;
function catalogue() {
  const custom = (S.customDevices || []).map(customToDevice);
  return [
    ...GROUPS.map(g => ({ label: g.label, items: DEVICES.filter(d => d.type === g.type) })),
    ...(custom.length ? [{ label: 'Your devices', items: custom }] : []),
    { label: 'Other', items: [RESPONSIVE] },
  ];
}
function paintPicker() {
  const q = pickerQ.value.trim().toLowerCase();
  const html = catalogue().map(g => {
    const items = g.items.filter(d => !q || d.name.toLowerCase().includes(q) || `${d.w}x${d.h}`.includes(q.replace(/\s|×/g, 'x')));
    if (!items.length) return '';
    return `<h3>${esc(g.label)}</h3>${items.map(d => `<button class="item${d.id === pickCur ? ' cur' : ''}" role="menuitem" data-id="${esc(d.id)}"><span>${esc(d.name)}</span><span class="d">${d.id === 'responsive' ? 'Drag to resize' : `${d.w} × ${d.h}`}</span></button>`).join('')}`;
  }).join('');
  pickerList.innerHTML = html || '<div class="empty">No devices match.</div>';
}
function openPicker(anchor, cb, cur = null) {
  pickCb = cb; pickCur = cur; pickerQ.value = '';
  paintPicker();
  showMenu(picker, anchor);
  pickerQ.focus();
  pickerList.querySelector('.cur')?.scrollIntoView({ block: 'center' });
}
pickerQ.addEventListener('input', paintPicker);
pickerQ.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); pickerList.querySelector('.item')?.click(); } });
pickerList.addEventListener('click', e => {
  const it = e.target.closest('.item'); if (!it) return;
  const cb = pickCb; closeMenu(); cb?.(it.dataset.id);
});
$('addBtn').onclick = e => openPicker(e.currentTarget, id => addDevice(id));

// Display menu: the display settings, saved for next time.
const DISPLAY = [
  ['frame', 'Device frame'],
  ['statusBar', 'Status bar'],
  ['browserBars', 'Browser address bar', 'Off: app mode, like an installed web app'],
  ['keyboard', 'On-screen keyboard'],
  ['touch', 'Touch emulation'],
  ['hideScrollbars', 'Hide scrollbars'],
];
function paintDisplayMenu() {
  $('displayMenu').innerHTML = DISPLAY.map(([k, l, sub]) => `<button class="item" role="menuitemcheckbox" aria-checked="${!!S[k]}" data-k="${k}"><span class="chk">${S[k] ? icon('check') : ''}</span><span class="grow">${l}${sub ? `<small>${sub}</small>` : ''}</span></button>`).join('')
    + `<div class="sep"></div><label class="item color"><span class="chk">${S.background ? icon('check') : ''}</span><span class="grow">Custom background</span><input type="color" id="bgColor" value="${S.background || '#e8eaed'}" aria-label="Background colour"></label>`
    + (S.background ? '<button class="item" data-k="bgReset"><span class="chk"></span>Follow browser theme</button>' : '');
}
$('displayBtn').onclick = e => { paintDisplayMenu(); showMenu($('displayMenu'), e.currentTarget); };
$('displayMenu').addEventListener('click', async e => {
  const it = e.target.closest('[data-k]'); if (!it) return;
  const k = it.dataset.k;
  if (k === 'bgReset') { await setSettings({ background: '' }); return; }
  await setSettings({ [k]: !S[k] });
});
$('displayMenu').addEventListener('input', e => { if (e.target.id === 'bgColor') applyBackground(e.target.value); });
$('displayMenu').addEventListener('change', e => { if (e.target.id === 'bgColor') setSettings({ background: e.target.value }); });
function applyBackground(c = S.background) {
  stage.classList.toggle('custom-bg', !!c);
  if (c) stage.style.setProperty('--custom-bg', c);
}

// Screenshot menus
function openShotMenu(anchor, list) {
  const m = $('shotMenu');
  const many = list.length > 1;
  const canCopy = typeof ClipboardItem !== 'undefined';
  m.innerHTML = `
    <button class="item" data-s="save">${icon('download')}<span class="grow">Save ${many ? 'all devices' : 'screenshot'}<small>${S.shotFrame ? 'With the device frame' : 'Screen only'}, ${S.shotFormat.toUpperCase()}</small></span></button>
    ${canCopy ? `<button class="item" data-s="copy">${icon('copy')}<span class="grow">Copy to clipboard</span></button>` : ''}
    <button class="item" data-s="alt">${icon('image')}<span class="grow">Save ${S.shotFrame ? 'screen only' : 'with frame'}</span></button>`;
  m.onclick = async e => {
    const it = e.target.closest('[data-s]'); if (!it) return;
    closeMenu();
    const opt = { frame: it.dataset.s === 'alt' ? !S.shotFrame : S.shotFrame, format: S.shotFormat, copy: it.dataset.s === 'copy' };
    await screenshot(list, opt);
  };
  showMenu(m, anchor);
}
$('shotAllBtn').onclick = e => openShotMenu(e.currentTarget, instances.length > 1 ? instances : [instances[0]]);

async function screenshot(list, opt) {
  if (!access) return toast('Allow MobilePreview to show websites first');
  const t = toast('Taking screenshot…', 0);
  try {
    const name = filename(list.length > 1 ? 'devices' : list[0].dev.name, opt.format === 'jpeg' ? 'jpg' : opt.format);
    const res = await captureDevices(list, { ...opt, onLayout: applyLayout, others: instances });
    if (opt.copy) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': res.png() })]);
      t.done('Copied to clipboard');
    } else {
      download(await res.blob(), name);
      t.done('Screenshot saved');
    }
  } catch (err) {
    console.error(err);
    t.done(/permission|activeTab|all_urls/i.test(err?.message) ? 'Can’t take screenshots without site access' : 'Couldn’t take the screenshot', 4000);
  }
}
function filename(what, ext) {
  let host = 'page';
  try { host = new URL(active?.url || currentURL).hostname.replace(/^www\./, '') || 'page'; } catch {}
  const d = new Date(), p = n => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}.${p(d.getSeconds())}`;
  return `${host} on ${what} ${stamp}.${ext}`.replace(/[\\/:*?"<>|]+/g, '-');
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// More menu
$('moreBtn').onclick = e => showMenu($('moreMenu'), e.currentTarget);
$('moreMenu').addEventListener('click', e => {
  const it = e.target.closest('[data-act]'); if (!it) return;
  closeMenu();
  switch (it.dataset.act) {
    case 'present': setPresenting(true); break;
    case 'fullscreen': document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => toast('Full screen isn’t available here')); break;
    case 'newtab': if (active?.url || currentURL) chrome.tabs.create({ url: active?.url || currentURL }); break;
    case 'settings': chrome.runtime.openOptionsPage(); break;
  }
});
if (!document.documentElement.requestFullscreen) $('moreMenu').querySelector('[data-act="fullscreen"]').hidden = true;
function setPresenting(on) {
  document.body.classList.toggle('presenting', on);
  $('presentHint').hidden = !on;
  if (on) { const h = $('presentHint'); h.style.animation = 'none'; h.offsetWidth; h.style.animation = ''; }
  applyLayout();
}

// Sync toggle and zoom
function paintSync() {
  const on = S.syncScroll && S.syncNav;
  $('syncBtn').setAttribute('aria-pressed', String(on));
  $('syncBtn').title = on ? 'Devices scroll and navigate together (click to unlink)' : 'Devices scroll and navigate separately (click to link)';
  $('syncBtn').hidden = instances.length < 2;
}
$('syncBtn').onclick = () => { const on = !(S.syncScroll && S.syncNav); setSettings({ syncScroll: on, syncNav: on }); };
$('zoom').value = String(layout.zoom);
$('zoom').onchange = e => { layout.zoom = e.target.value === 'fit' ? 'fit' : +e.target.value; applyLayout(); save(); };

// ---------------------------------------------------------------- recording
const recorder = new Recorder({
  bar: $('recbar'), time: $('recTime'), what: $('recWhat'), stopBtn: $('recStop'),
  settings: () => S, filename, download, toast,
  onState: rec => {
    for (const i of instances) {
      const b = i.head?.querySelector('[data-a="record"]');
      if (!b) continue;
      const me = rec && rec === i;
      b.classList.toggle('rec', me);
      b.innerHTML = icon(me ? 'stop' : 'record');
      b.title = me ? 'Stop recording' : 'Record video';
      b.disabled = !!rec && !me;
    }
  },
});

// ---------------------------------------------------------------- settings changes
chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== 'sync') return;
  const before = S;
  S = await getSettings();
  const changed = k => JSON.stringify(before[k]) !== JSON.stringify(S[k]);
  if (changed('background')) applyBackground();
  if (changed('syncScroll') || changed('syncNav')) paintSync();
  if (['frame', 'statusBar', 'browserBars', 'touch', 'hideScrollbars', 'customDevices'].some(changed)) {
    // Touch and scrollbars change what the page's own scripts see: reload them in place.
    for (const i of instances) { const url = i.url; i.resolve(); i.url = url; }
    renderAll();
  }
  if (changed('keyboard') && !S.keyboard) instances.forEach(i => i.keyboard(false));
  if (openMenu?.menu.id === 'displayMenu') paintDisplayMenu();
});

setInterval(() => instances.forEach(i => i.tick()), 15000);

// ---------------------------------------------------------------- permission & start
async function start() {
  const m = await attach();
  $('perm').hidden = !!m.access;
  if (!m.access) { $('permBtn').focus(); return; }
  renderAll();
  paintSync();
  if (!currentURL) urlInput.focus();
}
$('permBtn').onclick = async () => {
  const ok = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
  if (ok) start();
};
chrome.permissions.onAdded?.addListener(() => { if (!$('perm').hidden) start(); });

for (const spec of layout.devices) instances.push(new Device(spec));
active = instances[0];
applyBackground();
showURL(currentURL);
renderAll();
paintSync();
start();

// Test hook (Playwright drives this page directly; headless has no toolbar).
window.mobilePreview = {
  instances, addDevice, removeDevice, replaceDevice, screenshot, setPresenting, applyLayout, recorder,
  get access() { return access; }, get headerRules() { return headerRules; }, get mainWorld() { return mainWorld; },
  navigate: u => { urlInput.value = u; $('omnibox').requestSubmit(); },
  browser: BROWSER, origin: EXT_ORIGIN,
};
