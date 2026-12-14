// Background: routes requests from the content scripts and extension pages to the on-device
// model (lib/ai.js), and owns the right-click menu and keyboard shortcuts.
//
// Requests: chrome.runtime.sendMessage({ type, ...args }) → { ok, result } | { ok: false, error }.
// Long answers (rewrite, write, explain, feedback) stream over a port named "stream":
//   → { op, args }   ← { chunk } … { done, result } | { error }; disconnecting cancels.
import * as ai from './lib/ai.js';
import { initThemeIcon } from './lib/theme-icon.js';
import { getSettings, addToDictionary, setSiteEnabled } from './lib/settings.js';
import { REWRITE_STYLES } from './lib/prompts.js';
import { BROWSER } from './lib/platform.js';

initThemeIcon();

const OPS = {
  status: () => ai.status(),
  warm: () => { ai.warm().catch(() => {}); return true; },
  prepare: () => { ai.prepare().catch(() => {}); return true; }, // Firefox/Safari: load in the background; progress via status()
  check: a => ai.check(a.text, { key: a.key }),
  style: a => ai.style(a.text, { key: a.key }),
  tone: a => ai.tone(a.text),
  define: a => ai.define(a.word, { sentence: a.sentence }),
  detect: a => ai.detect(a.text),
  translate: a => ai.translate(a.texts, { from: a.from, to: a.to, priority: a.priority ?? ai.PRIORITY.user }),
  translationStatus: a => ai.translationStatus(a.from, a.to),
  rewrite: (a, x) => ai.rewrite(a.text, { style: a.style, custom: a.custom, ...x }),
  write: (a, x) => ai.write(a.instruction, { context: a.context, ...x }),
  explain: (a, x) => ai.explain(a.text, { to: a.to, ...x }),
  feedback: (a, x) => ai.feedback(a.text, { audience: a.audience, ...x }),
  removeModel: async () => { const e = await ai.engine(); if (e.remove) await e.remove(); },
  addWord: a => addToDictionary(a.word),
  setSite: a => setSiteEnabled(a.host, a.on),
  openOptions: a => chrome.tabs.create({ url: chrome.runtime.getURL(`pages/options.html${a.hash ? '#' + a.hash : ''}`) }),
  openDocs: () => chrome.tabs.create({ url: chrome.runtime.getURL('pages/documents.html?open=1') }),
};

const errMsg = e => (e?.name === 'AbortError' ? 'cancelled' : e?.name === 'NotAllowedError' ? 'needs-gesture' : e?.message || String(e));

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const op = OPS[msg?.type];
  if (!op) return false;
  Promise.resolve().then(() => op(msg, {})).then(result => reply({ ok: true, result }), e => reply({ ok: false, error: errMsg(e), name: e?.name }));
  return true;
});

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'stream') return;
  const ctl = new AbortController();
  port.onDisconnect.addListener(() => ctl.abort());
  port.onMessage.addListener(async ({ op, args }) => {
    const fn = OPS[op];
    if (!fn) return port.postMessage({ error: 'unknown request' });
    let last = 0;
    try {
      const result = await fn(args, {
        signal: ctl.signal,
        // throttle chunks a little; each one also keeps the service worker awake
        onChunk: text => { const now = Date.now(); if (now - last > 60) { last = now; port.postMessage({ chunk: text }); } },
      });
      port.postMessage({ done: true, result });
    } catch (e) {
      try { port.postMessage({ error: errMsg(e), name: e?.name }); } catch {}
    }
  });
});

// ---------------------------------------------------------------- right-click menu
// Created on every start (not only onInstalled), so it is always there.
function menus() {
  chrome.contextMenus.removeAll(() => {
    const add = o => chrome.contextMenus.create(o, () => void chrome.runtime.lastError);
    add({ id: 'translate-sel', title: 'Translate “%s”', contexts: ['selection'] });
    add({ id: 'explain-sel', title: 'Explain “%s”', contexts: ['selection'] });
    add({ id: 'rewrite', title: 'Rewrite with ReWord', contexts: ['editable'] });
    for (const [k, v] of Object.entries(REWRITE_STYLES)) add({ id: `rw:${k}`, parentId: 'rewrite', title: v.label, contexts: ['editable'] });
    add({ id: 'translate-page', title: 'Translate this page', contexts: ['page'] });
    add({ id: 'translate-doc', title: 'Translate a document…', contexts: ['action'] });
  });
}
menus();
chrome.runtime.onInstalled.addListener(menus);

const toTab = (tabId, frameId, msg) => chrome.tabs.sendMessage(tabId, msg, frameId != null ? { frameId } : {}).catch(() => {});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId);
  if (id === 'translate-doc') return OPS.openDocs();
  if (!tab?.id) return;
  if (id === 'translate-sel') toTab(tab.id, info.frameId, { type: 'bubble', action: 'translate' });
  else if (id === 'explain-sel') toTab(tab.id, info.frameId, { type: 'bubble', action: 'explain' });
  else if (id === 'translate-page') toTab(tab.id, 0, { type: 'translatePage' });
  else if (id.startsWith('rw:')) toTab(tab.id, info.frameId, { type: 'rewriteSelection', style: id.slice(3) });
});

chrome.commands.onCommand.addListener(async (cmd, tab) => {
  tab ||= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab?.id) return;
  if (cmd === 'translate-page') toTab(tab.id, 0, { type: 'translatePage' });
  else if (cmd === 'rewrite-selection') toTab(tab.id, null, { type: 'bubble', action: 'auto' });
});

// Tests drive the extension through these (headless browsers can't click the toolbar).
globalThis.rwAI = ai;
globalThis.rwBrowser = BROWSER;
getSettings();
