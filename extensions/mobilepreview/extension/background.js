// MobilePreview background (service worker in Chrome, event page in Firefox and Safari).
//
//  • Opens the preview tab from the toolbar button, the right-click menu and the shortcut.
//  • While a preview tab is open (it keeps a runtime port connected), it
//      – registers the device script (content/frame*.js) that runs inside the framed pages,
//      – adds session header rules scoped to that tab only: the device's User-Agent, and
//        removing X-Frame-Options / CSP from framed pages so they can be displayed,
//      – lets device pages use document.cookie, so sites you're signed in to work.
//    Everything is removed when the last preview tab closes or navigates away.
import { initThemeIcon } from './lib/theme-icon.js';

initThemeIcon();

const PREVIEW = chrome.runtime.getURL('pages/preview.html');
const SCRIPT_IDS = ['mp-frame', 'mp-main'];

// ---------------------------------------------------------------- opening the preview
function previewURL(url) {
  const ok = /^(https?|file):/i.test(url || '');
  return ok ? `${PREVIEW}?url=${encodeURIComponent(url)}` : PREVIEW;
}

async function openPreview(url, tab) {
  // Clicking the button on a preview tab opens a fresh one with the same page.
  if (url?.startsWith(PREVIEW)) url = new URL(url).searchParams.get('url') || '';
  const opts = { url: previewURL(url) };
  if (tab && tab.index >= 0) { opts.index = tab.index + 1; opts.openerTabId = tab.id; if (tab.windowId >= 0) opts.windowId = tab.windowId; }
  try { return await chrome.tabs.create(opts); }
  catch { return chrome.tabs.create({ url: opts.url }); } // e.g. opener in another (split) profile
}
globalThis.mpOpenPreview = openPreview; // used by the tests (headless has no toolbar)

chrome.action.onClicked.addListener(tab => openPreview(tab.url, tab));
chrome.commands.onCommand.addListener((cmd, tab) => { if (cmd === 'open-preview') openPreview(tab?.url, tab); });

// Context menus are created on every start: Chrome's incognito instance ("split") never
// gets onInstalled.
function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'mp-page', title: 'Preview page on devices', contexts: ['page', 'frame'] });
    chrome.contextMenus.create({ id: 'mp-link', title: 'Preview link on devices', contexts: ['link'], targetUrlPatterns: ['http://*/*', 'https://*/*'] });
    void chrome.runtime.lastError;
  });
}
createMenus();
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'mp-link') openPreview(info.linkUrl, tab);
  else if (info.menuItemId === 'mp-page') openPreview(info.frameUrl && info.frameId ? info.frameUrl : info.pageUrl || tab?.url, tab);
});

// ---------------------------------------------------------------- device script
async function hasHostAccess() {
  return chrome.permissions.contains({ origins: ['<all_urls>'] }).catch(() => false);
}

let scriptsBusy = Promise.resolve();
function ensureScripts(on) {
  scriptsBusy = scriptsBusy.then(async () => {
    const reg = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
    const have = new Set(reg.map(s => s.id).filter(id => SCRIPT_IDS.includes(id)));
    if (!on) {
      if (have.size) await chrome.scripting.unregisterContentScripts({ ids: [...have] }).catch(() => {});
      return { main: false };
    }
    if (!(await hasHostAccess())) return { main: false };
    const base = { matches: ['<all_urls>'], allFrames: true, runAt: 'document_start', persistAcrossSessions: false };
    if (!have.has('mp-frame')) await chrome.scripting.registerContentScripts([{ ...base, id: 'mp-frame', js: ['content/frame.js'] }]).catch(e => console.warn('frame script', e));
    let main = have.has('mp-main');
    // Page-world overrides (navigator.userAgent, devicePixelRatio, matchMedia…). Browsers
    // without world: 'MAIN' for registered scripts skip them; the rest still works.
    if (!main) main = await chrome.scripting.registerContentScripts([{ ...base, id: 'mp-main', js: ['content/frame-main.js'], world: 'MAIN' }]).then(() => true, () => false);
    return { main };
  });
  return scriptsBusy;
}

// ---------------------------------------------------------------- header rules
// Session rules, found again by their tabIds condition (tab ids are too large to derive rule
// ids from). Changes are serialised so two tabs never pick the same ids.
let rulesBusy = Promise.resolve();
const dnr = () => chrome.declarativeNetRequest;
function withRules(fn) {
  rulesBusy = rulesBusy.then(fn, fn);
  return rulesBusy;
}

const VISIT_HEADERS = [
  { header: 'sec-fetch-dest', operation: 'set', value: 'document' },
  { header: 'sec-fetch-mode', operation: 'set', value: 'navigate' },
  { header: 'sec-fetch-site', operation: 'set', value: 'none' },
  { header: 'sec-fetch-user', operation: 'set', value: '?1' },
  { header: 'sec-fetch-storage-access', operation: 'remove' },
];

function setRules(tabId, dev) {
  return withRules(async () => {
    if (!dnr()?.updateSessionRules) return false;
    const rules = await dnr().getSessionRules();
    const mine = rules.filter(r => r.condition.tabIds?.includes(tabId)).map(r => r.id);
    let next = Math.max(0, ...rules.map(r => r.id).filter(id => !mine.includes(id))) + 1;
    const addRules = [{
      id: next++, priority: 1,
      condition: { tabIds: [tabId], resourceTypes: ['sub_frame', 'object'] },
      action: { type: 'modifyHeaders', responseHeaders: [
        { header: 'x-frame-options', operation: 'remove' },
        { header: 'content-security-policy', operation: 'remove' },
      ] },
    }, {
      // The pages the preview opens are ordinary visits: without this, sites see an embedded
      // frame (Sec-Fetch-Dest: iframe) and many then ignore your session. Only requests made by
      // the preview page itself; frames inside the sites keep their real headers.
      id: next++, priority: 1,
      condition: { tabIds: [tabId], resourceTypes: ['sub_frame'], initiatorDomains: [new URL(PREVIEW).host] },
      action: { type: 'modifyHeaders', requestHeaders: VISIT_HEADERS },
    }, {
      // Device pages loaded through <object> (see content/frame.js, "boot").
      id: next++, priority: 1,
      condition: { tabIds: [tabId], resourceTypes: ['object'] },
      action: { type: 'modifyHeaders', requestHeaders: VISIT_HEADERS },
    }];
    if (dev?.ua) {
      const requestHeaders = [{ header: 'user-agent', operation: 'set', value: dev.ua }];
      if (dev.chPlatform) {
        requestHeaders.push(
          { header: 'sec-ch-ua-mobile', operation: 'set', value: dev.mobile ? '?1' : '?0' },
          { header: 'sec-ch-ua-platform', operation: 'set', value: `"${dev.chPlatform}"` },
        );
      } else {
        // Safari (iPhone/iPad) sends no client hints.
        for (const h of ['sec-ch-ua', 'sec-ch-ua-mobile', 'sec-ch-ua-platform']) requestHeaders.push({ header: h, operation: 'remove' });
      }
      addRules.push({ id: next++, priority: 1, condition: { tabIds: [tabId] }, action: { type: 'modifyHeaders', requestHeaders } });
    }
    try {
      await dnr().updateSessionRules({ removeRuleIds: mine, addRules });
      return true;
    } catch (e) {
      console.warn('MobilePreview: header rules unavailable', e);
      return false;
    }
  });
}

function clearRules(tabId) {
  return withRules(async () => {
    if (!dnr()?.updateSessionRules) return;
    const rules = await dnr().getSessionRules().catch(() => []);
    const ids = rules.filter(r => tabId == null || r.condition.tabIds?.includes(tabId)).map(r => r.id);
    if (ids.length) await dnr().updateSessionRules({ removeRuleIds: ids }).catch(() => {});
  });
}

// ---------------------------------------------------------------- preview tabs
// Each preview tab keeps a port open (and pings it, which keeps Chrome's service worker
// alive). When the port closes the tab has closed or navigated away: drop its rules.
const ports = new Map(); // tabId -> port
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'preview') return;
  const tabId = port.sender?.tab?.id;
  if (tabId == null || !port.sender.url?.startsWith(PREVIEW)) return port.disconnect();
  ports.set(tabId, port);
  port.onMessage.addListener(async msg => {
    if (msg.type === 'attach') {
      const access = await hasHostAccess();
      const { main } = access ? await ensureScripts(true) : { main: false };
      const dnr = access ? await setRules(tabId, msg.device) : false;
      port.postMessage({ type: 'attached', id: msg.id, access, main, dnr });
    }
  });
  port.onDisconnect.addListener(async () => {
    if (ports.get(tabId) === port) ports.delete(tabId);
    await clearRules(tabId);
    if (!ports.size) await ensureScripts(false);
  });
});

// ---------------------------------------------------------------- cookies for device pages
// The browser sends a site's cookies with a device's requests, but hides them from
// document.cookie there because the page is in a frame. Sites that read them in scripts (CSRF
// tokens, for example) would look signed out. Only the device script of an open preview can
// ask, only for its own page's address, and HttpOnly cookies are never given out or replaced.
const storeOf = sender => (sender.tab?.cookieStoreId ? { storeId: sender.tab.cookieStoreId } : {});
async function readCookies(sender) {
  const all = await chrome.cookies.getAll({ url: sender.url, ...storeOf(sender) });
  return all.filter(c => !c.httpOnly).map(c => (c.name ? `${c.name}=${c.value}` : c.value)).join('; ');
}
async function writeCookie(text, sender) {
  const [pair, ...attrs] = String(text).split(';');
  const eq = pair.indexOf('=');
  if (eq < 1) return;
  const url = new URL(sender.url);
  const c = { url: sender.url, name: pair.slice(0, eq).trim(), value: pair.slice(eq + 1).trim(), ...storeOf(sender) };
  let maxAge = null;
  for (const a of attrs) {
    const i = a.indexOf('='), k = (i < 0 ? a : a.slice(0, i)).trim().toLowerCase(), v = i < 0 ? '' : a.slice(i + 1).trim();
    if (k === 'domain' && v) {
      const d = v.replace(/^\./, '').toLowerCase();
      if (url.hostname !== d && !url.hostname.endsWith(`.${d}`)) return;
      c.domain = d;
    } else if (k === 'path' && v.startsWith('/')) c.path = v;
    else if (k === 'secure') c.secure = true;
    else if (k === 'samesite') c.sameSite = { strict: 'strict', lax: 'lax', none: 'no_restriction' }[v.toLowerCase()];
    else if (k === 'max-age' && /^-?\d+$/.test(v)) maxAge = +v;
    else if (k === 'expires' && !Number.isNaN(Date.parse(v))) c.expirationDate = Date.parse(v) / 1000;
  }
  if (maxAge != null) c.expirationDate = maxAge > 0 ? Date.now() / 1000 + maxAge : 1;
  if (!c.sameSite) delete c.sameSite;
  if (c.secure && url.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) return;
  const same = await chrome.cookies.getAll({ url: sender.url, name: c.name, ...storeOf(sender) });
  if (same.some(x => x.httpOnly)) return;
  await chrome.cookies.set(c);
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== 'mp-cookies' && msg?.type !== 'mp-cookie-set') return;
  if (!ports.has(sender.tab?.id) || !sender.frameId || !/^https?:/.test(sender.url || '') || !chrome.cookies) { reply(null); return; }
  (async () => {
    if (msg.type === 'mp-cookie-set') await writeCookie(msg.cookie, sender).catch(() => {});
    return readCookies(sender).catch(() => null);
  })().then(reply);
  return true;
});
let cookieTimer = 0;
chrome.cookies?.onChanged.addListener(({ cookie }) => {
  if (!ports.size || cookie.httpOnly) return;
  clearTimeout(cookieTimer);
  cookieTimer = setTimeout(() => { for (const id of ports.keys()) chrome.tabs.sendMessage(id, { type: 'mp-cookies-changed' }).catch(() => {}); }, 80);
});

chrome.tabs.onRemoved.addListener(tabId => { if (!ports.has(tabId)) clearRules(tabId); });
chrome.permissions.onRemoved.addListener(() => ensureScripts(false));

// After a restart of this background with no preview connected (they reconnect at once),
// remove leftovers: rules of closed tabs and the registered device script.
setTimeout(async () => {
  if (ports.size) return;
  await clearRules(null);
  await ensureScripts(false);
}, 10000);
