// PlaySpeed background (service worker in Chrome, event page in Firefox and Safari).
//
//  • Keeps track of which frame of each tab holds the main player, so the toolbar popup and
//    the browser-level keyboard commands talk to the right frame (videos are often in iframes).
//  • Chrome only: Tab audio mode. The tab's sound is captured (chrome.tabCapture) and processed
//    in an offscreen document, for players whose audio can't be routed through Web Audio.
import { initThemeIcon } from './lib/theme-icon.js';
import { CAN_TAB_AUDIO } from './lib/platform.js';

initThemeIcon();

// ------------------------------------------------------------------ frames per tab
// storage.session survives the service worker going to sleep (Firefox: event page memory).
const mem = new Map();
const session = chrome.storage.session;
async function getFrames(tabId) {
  if (mem.has(tabId)) return mem.get(tabId);
  let f = {};
  try { f = (await session?.get(`f:${tabId}`))?.[`f:${tabId}`] || {}; } catch {}
  mem.set(tabId, f);
  return f;
}
async function setFrames(tabId, f) {
  mem.set(tabId, f);
  try { await session?.set({ [`f:${tabId}`]: f }); } catch {}
}
// The frame with the main player: the best-scoring frame that still answers (a frame's
// document may have changed since it said hello, so each candidate is asked again).
async function bestFrame(tabId) {
  const f = await getFrames(tabId);
  const cands = Object.entries(f).filter(([, i]) => i.count)
    .sort(([, a], [, b]) => (b.score + (b.playing ? 1e12 : 0)) - (a.score + (a.playing ? 1e12 : 0)) || b.at - a.at)
    .map(([id]) => Number(id));
  if (!cands.includes(0)) cands.push(0);
  let changed = false, found = null;
  for (const frameId of cands) {
    const r = await chrome.tabs.sendMessage(tabId, { type: 'ps:probe' }, { frameId }).catch(() => null);
    if (r?.count) { found = frameId; break; }
    if (f[frameId]) { delete f[frameId]; changed = true; }
  }
  if (changed) await setFrames(tabId, f);
  return found;
}
chrome.tabs.onRemoved.addListener(tabId => {
  mem.delete(tabId);
  session?.remove(`f:${tabId}`).catch(() => {});
  stopTabAudio(tabId);
});
// Tab audio ends when the tab goes to another page.
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'loading' && info.url) stopTabAudio(tabId);
});

// ------------------------------------------------------------------ panel relay
// The in-page panel connects to its player's frame with tabs.connect. Firefox doesn't give
// extension pages framed inside web pages the tabs API, so there it connects here instead.
chrome.runtime.onConnect.addListener(port => {
  const m = /^ps-relay:(\d+):(\d+)$/.exec(port.name);
  if (!m || !port.sender?.url?.startsWith(chrome.runtime.getURL(''))) return;
  const page = chrome.tabs.connect(Number(m[1]), { frameId: Number(m[2]), name: 'ps-panel' });
  page.onMessage.addListener(x => { try { port.postMessage(x); } catch {} });
  port.onMessage.addListener(x => { try { page.postMessage(x); } catch {} });
  page.onDisconnect.addListener(() => port.disconnect());
  port.onDisconnect.addListener(() => page.disconnect());
});

// ------------------------------------------------------------------ messages
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    switch (m?.type) {
      case 'ps:open': {
        if (sender.url?.startsWith(chrome.runtime.getURL('')) && /^pages\/(player|options)\.html(#\w+)?$/.test(m.page || '')) await chrome.tabs.create({ url: chrome.runtime.getURL(m.page) });
        return reply(true);
      }
      case 'ps:hello': {
        const tabId = sender.tab?.id;
        if (tabId == null) return reply(null);
        const frameId = sender.frameId ?? 0;
        const f = await getFrames(tabId);
        f[frameId] = { count: m.count, playing: m.playing, score: m.score, at: Date.now() };
        await setFrames(tabId, f);
        return reply({ tabId, frameId });
      }
      case 'ps:best': return reply({ frameId: await bestFrame(m.tabId) });
      case 'ps:tabStart': return reply(await startTabAudio(m.tabId, m.streamId));
      case 'ps:tabStop': await stopTabAudio(m.tabId); return reply(true);
      case 'ps:tabfx': {
        const tabId = m.tabId ?? sender.tab?.id;
        const t = tabAudio.get(tabId);
        if (t) { t.fx = { ...t.fx, ...m.fx }; sendOffscreen({ type: 'ps:offFx', tabId, fx: t.fx }); }
        return reply(true);
      }
      case 'ps:tabState': return reply(tabAudio.has(m.tabId) ? { on: true, fx: tabAudio.get(m.tabId).fx } : { on: false });
      case 'ps:offEnded': tabAudio.delete(m.tabId); return reply(true);
    }
    reply(undefined);
  })();
  return true;
});

// ------------------------------------------------------------------ keyboard commands
// These work even when the page doesn't have focus, and reach players inside iframes.
chrome.commands?.onCommand.addListener(async (command, tab) => {
  const name = { 'speed-up': 'faster', 'slow-down': 'slower', 'speed-reset': 'reset' }[command];
  if (!name) return;
  tab ||= (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!tab) return;
  const frameId = await bestFrame(tab.id);
  chrome.tabs.sendMessage(tab.id, { type: 'ps:cmd', name }, frameId != null ? { frameId } : {}).catch(() => {});
});

// ------------------------------------------------------------------ Tab audio (Chrome)
const tabAudio = new Map(); // tabId -> { fx }
const NEUTRAL = { ratio: 1, vocal: 0, eq: { low: 0, mid: 0, high: 0 }, volume: 1 };
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  await chrome.offscreen.createDocument({
    url: 'pages/offscreen.html',
    reasons: ['USER_MEDIA'],
    justification: 'Change the pitch and sound of the tab’s audio (Tab audio mode).',
  }).catch(e => { if (!/single offscreen/i.test(String(e))) throw e; });
}
function sendOffscreen(msg) { return chrome.runtime.sendMessage(msg).catch(() => null); }
async function startTabAudio(tabId, streamId) {
  if (!CAN_TAB_AUDIO) return { ok: false, error: 'unsupported' };
  try {
    await ensureOffscreen();
    const fx = tabAudio.get(tabId)?.fx || { ...NEUTRAL };
    const r = await sendOffscreen({ type: 'ps:offStart', tabId, streamId, fx });
    if (!r?.ok) return { ok: false, error: r?.error || 'failed' };
    tabAudio.set(tabId, { fx });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}
async function stopTabAudio(tabId) {
  if (!tabAudio.has(tabId)) return;
  tabAudio.delete(tabId);
  await sendOffscreen({ type: 'ps:offStop', tabId });
  chrome.tabs.sendMessage(tabId, { type: 'ps:cmd', name: 'tabAudioOff' }).catch(() => {});
}

// Test hooks.
globalThis.psBestFrame = bestFrame;
globalThis.psTabAudio = tabAudio;
