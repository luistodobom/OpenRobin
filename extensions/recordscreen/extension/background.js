// Service worker (Chrome) / event page (Firefox, Safari): starts and controls recordings.
//
// The recorder itself runs in a document: Chrome's offscreen document for tab and screen
// recordings, or pages/recorder.html (camera recordings, and every recording in browsers
// without offscreen documents). This worker keeps the session state, the toolbar badge, the
// in-page tools (agent.js) and opens the editor when a recording is saved.
import { getSettings } from './lib/settings.js';
import { initThemeIcon } from './lib/theme-icon.js';
import { serveDb, listRecordings, deleteRecording, chunkOwners, takeChunks, getRecording, putRecording } from './lib/db.js';
import { CHANNEL } from './lib/prompter-mask.js';
import { CAN_TAB_CAPTURE, HAS_OFFSCREEN, SPLIT_INCOGNITO } from './lib/platform.js';
import { uid, sleep, formatDuration } from './lib/util.js';

initThemeIcon();

// ------------------------------------------------------------------ session state
// One recording at a time. Kept in storage.session so a restarted worker picks it up.
let session = null;
const sessionReady = chrome.storage.session.get('session').then(r => { session = r.session || null; }).catch(() => {});
async function setSession(s) {
  session = s;
  await chrome.storage.session.set({ session: s }).catch(() => {});
  paintBadge();
  updateMenus();
}
const active = () => session && ['preparing', 'countdown', 'ready', 'recording', 'paused', 'saving'].includes(session.state);

function paintBadge() {
  const s = session;
  if (!s || !['recording', 'paused', 'countdown', 'saving'].includes(s.state)) {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: 'Record screen' });
    return;
  }
  const text = s.state === 'countdown' ? '…' : s.state === 'saving' ? '…' : formatDuration(s.elapsed || 0);
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color: s.state === 'paused' ? '#5f6368' : '#c5221f' });
  chrome.action.setBadgeTextColor?.({ color: '#ffffff' });
  chrome.action.setTitle({ title: s.state === 'paused' ? 'Recording paused' : 'Recording… click to stop or pause' });
}

// ------------------------------------------------------------------ recorder documents
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument()) return;
  try {
    await chrome.offscreen.createDocument({
      url: 'pages/offscreen.html',
      reasons: ['USER_MEDIA', 'DISPLAY_MEDIA'],
      justification: 'Records the tab or screen the user chose, with their microphone and camera.',
    });
  } catch (e) {
    if (!(await chrome.offscreen.hasDocument())) throw e;
  }
}
async function closeOffscreen() {
  if (HAS_OFFSCREEN && await chrome.offscreen.hasDocument().catch(() => false)) await chrome.offscreen.closeDocument().catch(() => {});
}
const toRecorder = (cmd, extra = {}) => chrome.runtime.sendMessage({ target: 'recorder', cmd, rid: session?.rid, ...extra });

// ------------------------------------------------------------------ permissions
// Chrome can't show the microphone/camera prompt in the popup or the offscreen document, so
// it is asked once from an extension tab (pages/permission.html). The grant is per extension.
async function missingDevicePermissions({ mic, camera }) {
  const need = [];
  for (const [on, name] of [[mic, 'microphone'], [camera, 'camera']]) {
    if (!on) continue;
    const st = await navigator.permissions?.query({ name }).then(p => p.state).catch(() => 'granted');
    if (st !== 'granted') need.push(name);
  }
  return need;
}

// ------------------------------------------------------------------ in-page tools
async function injectAgent(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['agent.js'] });
    return true;
  } catch { return false; }
}
const toAgent = (msg) => session?.agentTabId != null
  ? chrome.tabs.sendMessage(session.agentTabId, msg).catch(() => {}) : Promise.resolve();

// ------------------------------------------------------------------ start
/**
 * opts: { mode: 'tab'|'screen'|'camera', tabId, mic, camera, audio }
 * Returns { ok } or { ok: false, error, needsPermission }.
 */
async function startRecording(opts) {
  await sessionReady;
  if (active()) return { ok: false, error: 'A recording is already running.' };
  const settings = await getSettings();
  const tab = opts.tabId != null ? await chrome.tabs.get(opts.tabId).catch(() => null) : null;
  let mode = opts.mode || settings.source;
  if (mode === 'tab' && !CAN_TAB_CAPTURE) mode = 'screen';
  const o = {
    mode,
    mic: opts.mic ?? settings.mic,
    camera: opts.camera ?? settings.camera,
    audio: opts.audio ?? settings.tabAudio,
  };
  const useWindow = mode === 'camera' || !HAS_OFFSCREEN;

  // In a recorder page the browser can prompt itself; elsewhere ask first from a tab.
  if (!useWindow && !opts.skipPermissionCheck) {
    const need = await missingDevicePermissions(o);
    if (need.length) {
      await chrome.storage.session.set({ pendingStart: { ...opts, mode } });
      const url = chrome.runtime.getURL(`pages/permission.html?need=${need.join(',')}`);
      await chrome.tabs.create({ url, openerTabId: SPLIT_INCOGNITO || !tab?.incognito ? tab?.id : undefined, index: tab ? tab.index + 1 : undefined });
      return { ok: false, needsPermission: need };
    }
  }

  const rid = uid();
  const recOpts = {
    rid, mode, mic: o.mic, camera: o.camera, audio: o.audio, settings,
    createdAt: Date.now(),
    title: mode === 'camera' ? 'Camera recording' : (tab?.title || 'Screen recording'),
    url: mode === 'tab' ? (tab?.url || '') : '',
    private: !!tab?.incognito && !SPLIT_INCOGNITO,
  };
  const scriptable = tab && /^(https?|file):/.test(tab.url || '');

  if (useWindow) {
    // Recorder page: it gets its options from us, then the user starts from there.
    await setSession({ rid, mode, state: 'preparing', host: 'page', tabId: tab?.id ?? null, opts: recOpts, elapsed: 0 });
    const url = chrome.runtime.getURL(`pages/recorder.html?rid=${rid}`);
    if (mode === 'camera') {
      const t = await chrome.tabs.create({ url, index: tab ? tab.index + 1 : undefined, windowId: tab?.windowId });
      await setSession({ ...session, recorderTabId: t.id });
    } else {
      const w = await chrome.windows.create({ url, type: 'popup', width: 420, height: 360, focused: true, incognito: !!tab?.incognito || undefined });
      await setSession({ ...session, recorderWindowId: w.id, recorderTabId: w.tabs?.[0]?.id });
    }
    return { ok: true, rid };
  }

  // Offscreen recorder (Chrome).
  await setSession({ rid, mode, state: 'preparing', host: 'offscreen', tabId: tab?.id ?? null, elapsed: 0 });
  try {
    // The offscreen document must exist before the stream id is made, or Chrome can't hand
    // the tab's stream to it ("Requested device not found").
    await ensureOffscreen();
    if (mode === 'tab') {
      if (!tab) throw new Error('No tab to record.');
      recOpts.tabStreamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
      // Record at the tab's real pixel size (Chrome's default is a small letterboxed frame).
      const [vp] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => [innerWidth, innerHeight, devicePixelRatio] }).catch(() => []);
      const [w, h, dpr] = vp?.result || [tab.width || 1280, tab.height || 720, 1];
      const k = Math.min(1, 3840 / (w * dpr), 2160 / (h * dpr));
      recOpts.tabSize = { w: Math.round(w * dpr * k / 2) * 2, h: Math.round(h * dpr * k / 2) * 2 };
    }
    const res = await toRecorder('prepare', { opts: recOpts });
    if (!res?.ok) {
      await setSession(null);
      await closeOffscreen();
      if (res?.error === 'denied') return { ok: false, error: mode === 'screen' ? 'cancelled' : 'Recording was not allowed.' };
      return { ok: false, error: res?.error || 'Could not start recording.' };
    }
    await setSession({ ...session, state: 'countdown', warning: res.warning || null, width: res.width, height: res.height });
    // Page tools: countdown, controls, drawing and (tab recordings) the camera bubble.
    if (scriptable && (mode === 'tab' || settings.showControls || settings.countdown) && await injectAgent(tab.id)) {
      await setSession({ ...session, agentTabId: tab.id });
      await toAgent({ type: 'agent-init', settings, mode, camera: mode === 'tab' && o.camera, countdown: settings.countdown, warning: res.warning });
    }
    if (settings.countdown > 0) await sleep(settings.countdown * 1000 + 150);
    if (!session || session.rid !== rid || session.state !== 'countdown') return { ok: false, error: 'cancelled' };
    const go = await toRecorder('go');
    if (!go?.ok) throw new Error(go?.error || 'Could not start recording.');
    await setSession({ ...session, state: 'recording' });
    return { ok: true, rid };
  } catch (e) {
    await toRecorder('cancel').catch(() => {});
    await cleanup();
    const msg = String(e?.message || e);
    if (/not been invoked|activeTab|Chrome pages cannot be captured/i.test(msg)) return { ok: false, error: 'This page can’t be recorded as a tab. Try “Screen or window” instead.' };
    return { ok: false, error: msg };
  }
}

async function cleanup() {
  const s = session;
  if (s?.agentTabId != null) chrome.tabs.sendMessage(s.agentTabId, { type: 'agent-remove' }).catch(() => {});
  await setSession(null);
  await closeOffscreen();
}

// ------------------------------------------------------------------ controls
async function control(cmd) {
  await sessionReady;
  if (!session) return { ok: false, error: 'Not recording.' };
  if (cmd === 'cancel' && session.state === 'countdown') {
    await toRecorder('cancel').catch(() => {});
    await cleanup();
    return { ok: true };
  }
  if (cmd === 'toggle-pause') cmd = session.state === 'paused' ? 'resume' : 'pause';
  if (cmd === 'stop' && session.state === 'countdown') { // stop during the countdown = cancel
    return control('cancel');
  }
  const res = await toRecorder(cmd).catch(e => ({ ok: false, error: String(e) }));
  if (cmd === 'cancel' || (res && res.ok === false && !active())) await cleanup();
  return res || { ok: true };
}

async function onSaved(id) {
  const s = session;
  const settings = await getSettings();
  if (s?.agentTabId != null) chrome.tabs.sendMessage(s.agentTabId, { type: 'agent-remove' }).catch(() => {});
  await setSession(null);
  await closeOffscreen();
  const url = chrome.runtime.getURL(`pages/editor.html?id=${id}`);
  if (s?.host === 'page' && s.recorderTabId != null) {
    if (s.recorderWindowId != null) {
      chrome.windows.remove(s.recorderWindowId).catch(() => {});
      if (settings.openEditor) openTab(url, s.tabId);
    } else if (settings.openEditor) chrome.tabs.update(s.recorderTabId, { url }).catch(() => openTab(url, s.tabId));
    else chrome.tabs.remove(s.recorderTabId).catch(() => {});
    return;
  }
  if (settings.openEditor) openTab(url, s?.tabId);
}
async function openTab(url, nearTabId) {
  const near = nearTabId != null ? await chrome.tabs.get(nearTabId).catch(() => null) : null;
  // Don't make an incognito tab the opener of a regular one (or the reverse).
  const ok = near && (SPLIT_INCOGNITO || !near.incognito);
  return chrome.tabs.create({ url, ...(ok ? { index: near.index + 1, windowId: near.windowId, openerTabId: near.id } : {}) });
}

// ------------------------------------------------------------------ messages
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'db') return serveDb(msg, sendResponse);
  if (msg.type === 'rec-state') {
    (async () => {
      await sessionReady;
      if (!session || (msg.rid && msg.rid !== session.rid)) return;
      if (msg.saved) return onSaved(msg.saved);
      if (msg.cancelled || msg.error === 'empty') return cleanup();
      if (msg.state === 'idle') return;
      const prev = session.state;
      session = { ...session, state: msg.state === 'ready' ? session.state : msg.state, elapsed: msg.elapsed };
      paintBadge();
      if (prev !== session.state) await setSession(session);
      else chrome.storage.session.set({ session }).catch(() => {});
      toAgent({ type: 'rec-state', state: session.state, elapsed: msg.elapsed });
    })();
    return;
  }
  const reply = p => { Promise.resolve(p).then(sendResponse, e => sendResponse({ ok: false, error: String(e?.message || e) })); return true; };
  switch (msg.type) {
    case 'start': return reply(startRecording(msg));
    case 'control': return reply(control(msg.cmd));
    case 'status': return reply(sessionReady.then(() => session));
    case 'recorder-opts': // the recorder page asks for its options
      return reply(sessionReady.then(() => session?.rid === msg.rid ? session.opts : null));
    case 'recorder-page-state': // the recorder page reports it started/was cancelled before recording
      return reply((async () => {
        if (!session || session.rid !== msg.rid) return;
        if (msg.state === 'closed' && !['recording', 'paused', 'saving'].includes(session.state)) return cleanup();
        await setSession({ ...session, state: msg.state });
        if (msg.state === 'recording' && session.mode === 'screen' && session.tabId != null) {
          // Firefox/Safari screen recordings: offer the page tools on the tab the user came from.
          const settings = await getSettings();
          const tab = await chrome.tabs.get(session.tabId).catch(() => null);
          if (settings.showControls && tab && /^(https?|file):/.test(tab.url || '') && await injectAgent(tab.id)) {
            await setSession({ ...session, agentTabId: tab.id });
            toAgent({ type: 'agent-init', settings, mode: 'screen', camera: false, countdown: 0 });
          }
        }
      })());
    case 'permission-granted': // pages/permission.html → retry the start that needed it
      return reply((async () => {
        const { pendingStart } = await chrome.storage.session.get('pendingStart');
        await chrome.storage.session.remove('pendingStart');
        if (!pendingStart) return { ok: false };
        if (sender.tab?.id != null) chrome.tabs.remove(sender.tab.id).catch(() => {});
        if (pendingStart.tabId != null) await chrome.tabs.update(pendingStart.tabId, { active: true }).catch(() => {});
        return startRecording({ ...pendingStart, skipPermissionCheck: true });
      })());
    case 'open-prompter': return reply(openPrompter());
    case 'download': return reply(download(msg));
  }
});

// Downloads are started here so they survive the editor tab closing (Chrome, Firefox).
async function download({ url, filename, saveAs }) {
  const id = await chrome.downloads.download({ url, filename, saveAs: !!saveAs, conflictAction: 'uniquify' });
  return { ok: true, id };
}

async function openPrompter() {
  const { prompterWindowId } = await chrome.storage.session.get('prompterWindowId');
  if (prompterWindowId != null && await chrome.windows.get(prompterWindowId).catch(() => null)) {
    await chrome.windows.update(prompterWindowId, { focused: true });
    return { ok: true };
  }
  // A recording that hides the teleprompter must know before the window is on screen.
  const ch = new BroadcastChannel(CHANNEL);
  ch.postMessage({ to: 'recorder', type: 'opening' });
  ch.close();
  const w = await chrome.windows.create({ url: chrome.runtime.getURL('pages/prompter.html'), type: 'popup', width: 520, height: 360 });
  await chrome.storage.session.set({ prompterWindowId: w.id });
  return { ok: true };
}

// The recorded tab was closed: keep what was recorded.
chrome.tabs.onRemoved.addListener(async tabId => {
  await sessionReady;
  if (!session) return;
  if (session.mode === 'tab' && session.tabId === tabId && active()) control('stop');
  if (session.host === 'page' && session.recorderTabId === tabId && !['saving'].includes(session.state)) {
    // The recorder page was closed: the recording is lost unless it was saved; clean up.
    if (['recording', 'paused'].includes(session.state)) recoverUnfinished(true);
    await cleanup();
  }
});
// The page navigated away: the page tools are gone, re-add them.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== 'complete') return;
  await sessionReady;
  if (!session || session.agentTabId !== tabId || !['recording', 'paused'].includes(session.state)) return;
  if (await injectAgent(tabId)) {
    const settings = await getSettings();
    toAgent({ type: 'agent-init', settings, mode: session.mode, camera: session.mode === 'tab' && !!session.opts?.camera, countdown: 0, state: session.state, elapsed: session.elapsed });
  }
});

// ------------------------------------------------------------------ shortcuts and menus
chrome.commands.onCommand.addListener(async (cmd, tab) => {
  await sessionReady;
  if (cmd === 'toggle-recording') {
    if (active()) return control(session.state === 'countdown' ? 'cancel' : 'stop');
    const t = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
    const s = await getSettings();
    return startRecording({ mode: s.source === 'camera' ? 'camera' : s.source, tabId: t?.id });
  }
  if (cmd === 'toggle-pause' && active()) return control('toggle-pause');
});

function updateMenus() {
  const rec = active();
  for (const [id, vis] of [['stop', rec], ['pause', rec && session?.state === 'recording'], ['resume', rec && session?.state === 'paused'], ['cancel', rec],
    ['rec-tab', !rec && CAN_TAB_CAPTURE], ['rec-screen', !rec], ['rec-camera', !rec]]) {
    chrome.contextMenus.update(id, { visible: !!vis }, () => void chrome.runtime.lastError);
  }
}
function createMenus() {
  chrome.contextMenus.removeAll(() => {
    const c = (id, title, extra = {}) => chrome.contextMenus.create({ id, title, contexts: ['action'], ...extra });
    c('rec-tab', 'Record this tab', { visible: CAN_TAB_CAPTURE });
    c('rec-screen', 'Record screen or window');
    c('rec-camera', 'Record camera only');
    c('pause', 'Pause recording', { visible: false });
    c('resume', 'Resume recording', { visible: false });
    c('stop', 'Stop and save recording', { visible: false });
    c('cancel', 'Cancel recording', { visible: false });
    c('library', 'Open recordings');
    sessionReady.then(updateMenus);
  });
}
createMenus(); // every worker start (split incognito instances never get onInstalled)
chrome.contextMenus.onClicked.addListener((info, tab) => {
  const id = info.menuItemId;
  if (id === 'library') return openTab(chrome.runtime.getURL('pages/library.html'), tab?.id);
  if (id.startsWith('rec-')) return startRecording({ mode: id.slice(4), tabId: tab?.id });
  control(id);
});

// ------------------------------------------------------------------ recovery and private windows
// Chunks without a finished recording mean the browser or the recorder went away mid-recording.
// Assemble what was written into a playable recording instead of losing it.
async function recoverUnfinished(force = false) {
  await sessionReady;
  const owners = await chunkOwners().catch(() => []);
  for (const rid of owners) {
    if (!force && session?.rid === rid && active()) continue;
    if (force && session?.rid !== rid) continue;
    const chunks = await takeChunks(rid).catch(() => []);
    const meta = await getRecording(rid).catch(() => null);
    if (!chunks.length) { if (meta?.state === 'recording') await deleteRecording(rid).catch(() => {}); continue; }
    const type = chunks[0].type?.split(';')[0] || 'video/webm';
    const blob = new Blob(chunks, { type });
    await putRecording({
      id: rid, title: meta?.title || 'Recovered recording', url: meta?.url || '', createdAt: meta?.createdAt || Date.now(),
      duration: 0, width: 0, height: 0, mime: type, size: blob.size, source: meta?.source || 'screen',
      thumb: null, edits: null, state: 'done', recovered: true, ...(meta?.private ? { private: true } : {}),
    }, blob).catch(e => console.warn('RecordScreen: could not recover a recording', e));
  }
  // Placeholders that never got a chunk.
  for (const r of await listRecordings().catch(() => [])) {
    if (r.state === 'recording' && !(session?.rid === r.id && active())) await deleteRecording(r.id).catch(() => {});
  }
}
sessionReady.then(async () => {
  // A session left from before a browser restart is stale (its recorder document is gone).
  if (session) {
    const alive = session.host === 'offscreen'
      ? await chrome.offscreen?.hasDocument().catch(() => false)
      : session.recorderTabId != null && !!(await chrome.tabs.get(session.recorderTabId).catch(() => null));
    if (!alive) await setSession(null);
  }
  recoverUnfinished();
});

if (!SPLIT_INCOGNITO) {
  const purgePrivate = async () => {
    const wins = await chrome.windows.getAll().catch(() => null);
    if (!wins || wins.some(w => w.incognito)) return;
    for (const r of await listRecordings().catch(() => [])) if (r.private) await deleteRecording(r.id).catch(() => {});
  };
  chrome.windows.onRemoved.addListener(purgePrivate);
  purgePrivate();
}

// Test hooks (the toolbar can't be clicked in headless tests).
globalThis.rsStart = startRecording;
globalThis.rsControl = control;
globalThis.rsSession = () => session;
globalThis.rsRecover = recoverUnfinished;
