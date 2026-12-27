// The party: runs in the sidebar frame next to the video (one per tab in a party).
//
// It owns the peer-to-peer connection (lib/mesh.js), the shared playback state, chat, queue
// and video chat, and talks to the in-page agent (agent.js) over a port.
//
// Playback sync model — no leader, no clocks to agree on:
//   • The shared state is { paused, time, rate } at an anchor moment, plus (seq, by) to order
//     changes. Anyone (or only the host) changes it; the newest change wins everywhere.
//   • It travels as "time was T, `age` ms ago", so receivers re-anchor it on their own clock,
//     correcting for half the measured round-trip time.
//   • Every couple of seconds each member compares its own video with the projected time and
//     seeks if it drifted (buffering, slow machine).
import { Mesh } from '../lib/mesh.js';
import { getSettings, setSettings, iceServers, relayList, AVATARS, COLORS } from '../lib/settings.js';
import { fromB64url, inviteLink, stripInvite } from '../lib/link.js';
import { hydrateIcons, icon, toast, esc, fmtTime } from './icons.js';
import { BROWSER_NAME } from '../lib/platform.js';

// Port offers from the in-page agent can arrive while this module is still starting; they wait
// in `offers` until everything below is initialised (see "go" at the end).
const offers = [];
let accepting = false;
addEventListener('message', e => { if (e.source === parent) (accepting ? takeOffer(e) : offers.push(e)); });
hydrateIcons();
const $ = id => document.getElementById(id);
const tabId = Number(new URLSearchParams(location.search).get('tab'));
// Everything goes through the background: Firefox gives extension frames inside web pages
// only a reduced API (no tabs, no storage.session), so this page uses runtime messaging only.
const bg = msg => chrome.runtime.sendMessage({ ...msg, tabId }).then(r => r?.result, () => null);
const party = await bg({ op: 'party' });
let settings = await getSettings();
const REACTIONS = ['😂', '😮', '❤️', '👏', '😢', '🔥', '👀', '🎉'];
const DRIFT = 1.5;          // seconds of drift before we re-seek
const MAX_IMAGE = 1.5e6;    // bytes, after resizing

if (!party) {
  document.body.innerHTML = '<p class="empty muted">This party has ended. Click the WatchSync button to start a new one.</p>';
  throw new Error('no party');
}
const isHost = () => me.id === party.host;
const me = { id: party.me, name: settings.name, avatar: settings.avatar, color: settings.color, cam: false, mic: false, since: Date.now() };
const people = new Map();   // id -> profile + { rtt, status }
let room = { hostOnly: settings.hostOnly, waitForAll: settings.waitForAll, allowReactions: settings.allowReactions, v: 0 };
let S = null;               // shared playback state (see top)
let queue = { items: [], v: 0, by: '' };
let local = { hasVideo: false };   // last status from the agent
let sidebarOpen = true, lastApplied = 0, lastCorrection = 0, lastNav = '', myBuffering = false;
const chat = (await bg({ op: 'sget', key: 'chat' })) || [];
// The shared state survives this frame being reloaded with the page (anchors are wall-clock).
const saved = await bg({ op: 'sget', key: 'sync' });
if (saved?.S) S = saved.S;
lastNav = saved?.lastNav || '';
function saveSync() { bg({ op: 'sset', key: 'sync', value: { S, lastNav } }); }
const seenMsgs = new Set(chat.map(m => m.id));

// ------------------------------------------------------------------ agent port
// The in-page agent hands us a MessageChannel port together with this party's secret (see
// agent.js). Offers can arrive before we know the secret, so they are checked once we do.
let port = null;
function takeOffer(e) {
  if (e.data?.watchsync !== party.nonce || !e.ports?.[0]) return;
  try { port?.close(); } catch {}
  port = e.ports[0];
  port.onmessage = ev => onAgent(ev.data || {});
  port.postMessage({ t: 'ready' });
}
const toAgent = m => { try { port?.postMessage(m); } catch {} };

// The page we are on, reduced to what identifies the video (so ?t= and tracking params
// don't count as "a different video").
function mediaKey(url) {
  try {
    const u = new URL(stripInvite(url));
    if (/(^|\.)youtube\.com$/.test(u.hostname) && u.searchParams.get('v')) return `yt:${u.searchParams.get('v')}`;
    if (u.hostname === 'youtu.be') return `yt:${u.pathname.slice(1)}`;
    const IGNORE = /^(utm_\w+|t|start|time_continue|trackId|tctx|si|feature|fbclid|gclid|ref|ref_|autoplay|list|index|pp)$/i;
    const q = [...u.searchParams].filter(([k]) => !IGNORE.test(k)).sort().map(([k, v]) => `${k}=${v}`).join('&');
    return u.hostname.replace(/^www\./, '') + u.pathname.replace(/\/$/, '') + (q ? `?${q}` : '');
  } catch { return url; }
}

const log = []; // recent agent events, read by the tests
function onAgent(m) {
  if (m.t !== 'status') { log.push({ ...m, at: Date.now() }); if (log.length > 200) log.shift(); }
  switch (m.t) {
    case 'status': {
      local = m;
      if (m.url) maybeAnnounceNav(m);
      if (!S && m.hasVideo) S = { paused: m.paused, time: m.time, rate: m.rate, at: Date.now(), seq: 0, by: me.id, weak: true, ...here() };
      correctDrift();
      paintStatus();
      return;
    }
    case 'user': return onUserAction(m);
    case 'buffering': return onBuffering(m);
    case 'blocked': return showBanner('Your browser paused the video until you click.', 'Play', () => applyState(true));
    case 'applied': if (m.hasVideo) local = { ...local, ...m }; return;
    case 'sidebar': sidebarOpen = m.open; return;
    case 'fullscreen': if (m.failed) toast(`${BROWSER_NAME} didn’t allow fullscreen here.`); return;
    case 'queueAdd': return queueAdd(String(m.url || ''), String(m.title || ''));
  }
}

// ------------------------------------------------------------------ shared playback state
function projected(st = S) {
  if (!st) return null;
  return st.paused ? st.time : st.time + ((Date.now() - st.at) / 1000) * st.rate;
}
function newer(a, b) { return !b || a.seq > b.seq || (a.seq === b.seq && a.by > b.by); }
function canControl() {
  if (!room.hostOnly || isHost()) return true;
  return !people.has(party.host); // host not here: don't lock everyone out
}
function wire(st) {
  saveSync();
  return { t: 'state', paused: st.paused, time: st.time, rate: st.rate, age: Date.now() - st.at, seq: st.seq, by: st.by, why: st.why, url: st.url, href: st.href, title: st.title, weak: !!st.weak };
}
const here = () => ({ url: mediaKey(local.url || ''), href: stripInvite(local.url || ''), title: local.title || '' });
function onUserAction(m) {
  if (!m.hasVideo) return;
  if (!canControl()) {
    toast('Only the host can control playback in this party.');
    applyState(true);
    return;
  }
  const why = m.ev === 'seek' ? 'seek' : m.ev === 'ratechange' ? 'rate' : m.ev;
  S = { paused: m.paused, time: m.time, rate: m.rate, at: Date.now(), seq: (S?.seq || 0) + 1, by: me.id, why, ...here() };
  mesh.send(wire(S));
  noteAction(me, S);
}
function onRemoteState(from, m) {
  const p = people.get(from);
  const st = { paused: m.paused, time: m.time, rate: m.rate || 1, at: Date.now() - (m.age || 0) - (p?.rtt || 0) / 2, seq: m.seq, by: m.by, why: m.why, url: m.url, href: /^https?:/.test(m.href || '') ? m.href : '', title: String(m.title || '').slice(0, 200), weak: m.weak };
  if (S && S.weak && st.weak) {
    // Neither side has touched playback yet: follow the host, else whoever was here first.
    const theirs = people.get(st.by);
    const preferTheirs = st.by === party.host || (!isHost() && theirs && theirs.since < me.since);
    if (!preferTheirs) return;
  } else if (S && !S.weak && st.weak) return;
  else if (S && !S.weak && !newer(st, S)) return;
  S = st;
  saveSync();
  if (local.hasVideo && !sameVideo() && st.href) {
    // The party moved to another video. Follow the host there (or offer to).
    const who = people.get(st.by);
    if (settings.followHost && st.by === party.host) {
      addNote(`${who?.name || 'The host'} moved on to ${st.title || 'another video'}. Following…`, { local: true });
      return navigateTo(st.href);
    }
    return showBanner(`${who?.name || 'Someone'} is watching ${st.title || 'another video'}.`, 'Go there', () => navigateTo(st.href), 'elsewhere');
  }
  applyState();
  if (!st.weak && st.why) noteAction(people.get(st.by) || { name: 'Someone' }, st);
}
function sameVideo() { return !S?.url || !local.url || S.url === mediaKey(local.url); }
function applyState(force) {
  if (!S || !local.hasVideo) return;
  if (!sameVideo()) return paintElsewhere();
  hideBanner('elsewhere');
  lastApplied = Date.now();
  toAgent({ t: 'apply', paused: S.paused, time: projected(), rate: S.rate, tolerance: force ? 0.3 : 0.75 });
}
function correctDrift() {
  if (!S || !local.hasVideo || local.ad || !sameVideo()) return;
  const now = Date.now();
  if (now - lastApplied < 2500 || now - lastCorrection < 4000) return;
  const want = projected();
  const off = S.paused !== local.paused || Math.abs(local.time - want) > (S.paused ? 0.5 : DRIFT) || Math.abs(local.rate - S.rate) > 0.01;
  if (!off || myBuffering) return;
  lastCorrection = now;
  applyState();
}
// "Wait for everyone": a long stall pauses the party until this viewer has caught up.
function onBuffering(m) {
  myBuffering = m.on;
  if (!room.waitForAll || !S || !local.hasVideo) return;
  if (m.on && !S.paused && Date.now() - lastApplied > 1000) {
    S = { ...S, paused: true, time: m.time, at: Date.now(), seq: S.seq + 1, by: me.id, why: 'buffer', weak: false };
    mesh.send(wire(S));
  } else if (!m.on && S.paused && S.why === 'buffer' && S.by === me.id) {
    S = { ...S, paused: false, time: m.time, at: Date.now(), seq: S.seq + 1, by: me.id, why: 'resume' };
    mesh.send(wire(S));
    applyState();
  }
}
function noteAction(who, st) {
  const t = fmtTime(st.time);
  const text = {
    play: `${who.name} pressed play at ${t}`,
    pause: `${who.name} paused at ${t}`,
    seek: `${who.name} jumped to ${t}`,
    rate: `${who.name} changed the speed to ${st.rate}×`,
    buffer: `Waiting for ${who.name} to catch up…`,
    resume: `${who.name} caught up`,
  }[st.why];
  if (text) addNote(text, { time: st.why === 'seek' || st.why === 'pause' ? st.time : null, local: true });
}

// Following the host to the next episode / video.
// Only the host's navigation moves the party (a guest browsing around doesn't drag everyone).
function maybeAnnounceNav(m) {
  const key = mediaKey(m.url);
  if (!isHost() || !m.hasVideo || key === lastNav) return;
  const first = lastNav === '';
  lastNav = key;
  saveSync();
  if (first && (!S || S.url === key)) return;
  // New video: start a fresh shared state for it, then tell everyone to come along.
  S = { paused: m.paused, time: m.time, rate: m.rate, at: Date.now(), seq: (S?.seq || 0) + 1, by: me.id, why: null, ...here() };
  mesh.send(wire(S));
  mesh.send({ t: 'nav', url: stripInvite(m.url), title: m.title, by: me.id });
}
function onNav(from, m) {
  if (!/^https?:/.test(m.url || '')) return;
  const who = people.get(from);
  if (mediaKey(m.url) === mediaKey(local.url || '')) return;
  if (settings.followHost && (from === party.host || m.explicit)) {
    addNote(`${who?.name || 'The host'} moved on to ${m.title || 'another video'}. Following…`, { local: true });
    navigateTo(m.url);
  } else {
    showBanner(`${who?.name || 'Someone'} is watching ${m.title || 'another video'}.`, 'Go there', () => navigateTo(m.url), 'elsewhere');
  }
}
function navigateTo(url) {
  bg({ op: 'navigate', url: inviteLink(url, party) });
}
function paintElsewhere() {
  const st = S, who = people.get(st?.by);
  if (!st?.url || !who) return;
  if (st.href) showBanner(`${who.name} is watching ${st.title || 'something else'}.`, 'Go there', () => navigateTo(st.href), 'elsewhere');
  else showBanner(`${who.name} is watching something else.`, 'Ask to sync', () => mesh.send({ t: 'navreq' }, st.by), 'elsewhere');
}

// ------------------------------------------------------------------ mesh
const mesh = new Mesh({ key: fromB64url(party.key), id: me.id, relays: relayList(settings), iceServers: iceServers(settings) });
function profile() { return { name: me.name, avatar: me.avatar, color: me.color, cam: me.cam, mic: me.mic, since: Date.now() - me.since }; }
mesh.addEventListener('open', e => {
  const id = e.detail.id;
  const wasHere = people.has(id);
  if (!wasHere) people.set(id, { id, name: '…', avatar: '🙂', color: '', since: Infinity, rtt: 0 });
  const p = people.get(id);
  p.joinPending = !wasHere;
  ping(id);
  mesh.send({ t: 'hi', profile: profile(), state: S ? wire(S) : null, room: isHost() ? room : null, queue }, id);
  const hist = chat.filter(m => m.kind !== 'note' && (!m.img || m.img.length < 200000)).slice(-60);
  if (hist.length) mesh.send({ t: 'history', msgs: hist }, id);
  paintAll();
});
mesh.addEventListener('close', e => {
  const p = people.get(e.detail.id);
  if (!p) return;
  // Give reloading tabs a moment before announcing that they left.
  p.goneTimer = setTimeout(() => {
    if (mesh.connected.includes(p.id)) return;
    people.delete(p.id);
    if (p.name !== '…') addNote(`${p.name} left`);
    removeTile(p.id);
    paintAll();
  }, 8000);
});
mesh.addEventListener('message', e => onPeer(e.detail.id, e.detail.data));
mesh.addEventListener('track', e => { const p = people.get(e.detail.id); if (p) { p.stream = e.detail.stream; paintTiles(); } });
mesh.addEventListener('relays', paintStatus);

function ping(id) { mesh.send({ t: 'ping', a: performance.now() }, id); }
setInterval(() => { for (const id of mesh.connected) ping(id); }, 15000);

function onPeer(from, m) {
  const p = people.get(from);
  if (!p) return;
  switch (m.t) {
    case 'ping': return mesh.send({ t: 'pong', a: m.a }, from);
    case 'pong': p.rtt = Math.max(0, performance.now() - m.a); return paintPeople();
    case 'hi': {
      clearTimeout(p.goneTimer);
      const first = p.joinPending; p.joinPending = false;
      Object.assign(p, sanitizeProfile(m.profile));
      p.since = Date.now() - (m.profile?.since || 0);
      if (first) addNote(`${p.name} joined`);
      if (m.room && from === party.host) setRoom(m.room);
      if (m.queue && m.queue.v > queue.v) setQueue(m.queue);
      if (m.state) onRemoteState(from, m.state);
      paintAll();
      return;
    }
    case 'profile': Object.assign(p, sanitizeProfile(m.profile)); return paintAll();
    case 'state': return onRemoteState(from, m);
    case 'status': p.status = { time: m.time, paused: m.paused, buffering: m.buffering, elsewhere: m.elsewhere, at: Date.now() }; return paintPeople();
    case 'chat': return addMsg({ id: String(m.id), from, name: p.name, avatar: p.avatar, color: p.color, text: String(m.text || '').slice(0, 2000), img: safeImg(m.img), ts: Date.now() });
    case 'history': for (const h of (m.msgs || []).slice(-60)) addMsg({ ...h, text: String(h.text || '').slice(0, 2000), img: safeImg(h.img), history: true }); return;
    case 'react': if (room.allowReactions && REACTIONS.includes(m.e)) showReaction(m.e, p.name); return;
    case 'typing': p.typingUntil = Date.now() + 3500; return paintTyping();
    case 'room': if (from === party.host) setRoom(m.room); return;
    case 'queue': if (m.queue?.v > queue.v || (m.queue?.v === queue.v && m.queue.by > queue.by)) setQueue(m.queue); return;
    case 'nav': return onNav(from, m);
    case 'navreq': if (local.url) mesh.send({ t: 'nav', url: stripInvite(local.url), title: local.title, explicit: true }, from); return;
    case 'bye': p.leaving = true; return;
  }
}
function sanitizeProfile(pr = {}) {
  return {
    name: String(pr.name || 'Guest').slice(0, 24),
    avatar: AVATARS.includes(pr.avatar) ? pr.avatar : '🙂',
    color: COLORS.includes(pr.color) ? pr.color : '',
    cam: !!pr.cam, mic: !!pr.mic,
  };
}
const safeImg = s => typeof s === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(s) && s.length < 2.2e6 ? s : null;

// Share a short status so the People tab can show who is buffering or elsewhere.
setInterval(() => {
  if (!mesh.connected.length || !local.hasVideo) return;
  mesh.send({ t: 'status', time: local.time, paused: local.paused, buffering: myBuffering, elsewhere: !sameVideo() });
}, 3000);

// ------------------------------------------------------------------ room settings (host)
function setRoom(r) {
  room = { hostOnly: !!r.hostOnly, waitForAll: !!r.waitForAll, allowReactions: r.allowReactions !== false, v: r.v || 0 };
  paintRoom();
}
function paintRoom() {
  $('hostOpts').hidden = !isHost();
  for (const k of ['hostOnly', 'waitForAll', 'allowReactions']) $(k).checked = !!room[k];
  $('reacts').setAttribute('aria-disabled', String(!room.allowReactions));
  $('reacts').title = room.allowReactions ? '' : 'The host turned reactions off';
  paintStatus();
}
for (const k of ['hostOnly', 'waitForAll', 'allowReactions']) {
  $(k).addEventListener('change', e => {
    if (!isHost()) return;
    room = { ...room, [k]: e.target.checked, v: room.v + 1 };
    setSettings({ [k]: e.target.checked });
    mesh.send({ t: 'room', room });
    paintRoom();
    addNote({ hostOnly: room.hostOnly ? 'Only the host controls playback now' : 'Everyone can control playback now', waitForAll: room.waitForAll ? 'The party waits for anyone buffering' : 'The party no longer waits for buffering', allowReactions: room.allowReactions ? 'Reactions are on' : 'Reactions are off' }[k]);
  });
}

// ------------------------------------------------------------------ chat
const msgsEl = $('msgs');
let saveTimer = 0;
function persistChat() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const keep = chat.slice(-200).map(m => (m.img && m.img.length > 200000 ? { ...m, img: null, text: m.text || '(image)' } : m));
    bg({ op: 'sset', key: 'chat', value: keep });
  }, 400);
}
function addMsg(m) {
  if (seenMsgs.has(m.id)) return;
  seenMsgs.add(m.id);
  chat.push(m);
  chat.sort((a, b) => a.ts - b.ts);
  if (chat.length > 400) chat.splice(0, chat.length - 400);
  persistChat();
  renderMsgs();
  if (m.from !== me.id && !m.history && m.kind !== 'note') {
    toAgent({ t: 'bubble', name: m.name, text: m.text || '📷 Image' });
    if (!sidebarOpen && settings.sound) beep();
  }
}
function addNote(text, { time = null, local: onlyLocal = false } = {}) {
  const m = { id: `n${Date.now()}${Math.random().toString(36).slice(2, 6)}`, kind: 'note', text, time, ts: Date.now() };
  seenMsgs.add(m.id); chat.push(m); persistChat(); renderMsgs();
  toAgent({ t: 'bubble', text, note: true });
}
function format(text) {
  let h = esc(text);
  h = h.replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)'"]/g, u => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
  h = h.replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,!?])/g, '$1<b>$2</b>')
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?])/g, '$1<i>$2</i>')
    .replace(/(^|[\s(])~([^~\n]+)~(?=$|[\s).,!?])/g, '$1<s>$2</s>');
  // Clickable timestamps (not inside links).
  h = h.replace(/(<a [^>]*>.*?<\/a>)|\b(\d{1,2}:\d{2}(?::\d{2})?)\b/g, (all, a, ts) => a || `<button class="ts" data-t="${ts}">${ts}</button>`);
  return h;
}
const hhmm = ts => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function renderMsgs() {
  const atBottom = msgsEl.scrollHeight - msgsEl.scrollTop - msgsEl.clientHeight < 40;
  let prev = null, html = '';
  for (const m of chat) {
    if (m.kind === 'note') {
      const t = m.time != null ? ` <button class="ts" data-t="${fmtTime(m.time)}">Go</button>` : '';
      html += `<li class="note">${esc(m.text)}${t}</li>`; prev = null; continue;
    }
    const cont = prev && prev.from === m.from && m.ts - prev.ts < 120000;
    html += `<li class="msg${cont ? ' cont' : ''}"><span class="av" style="--c:${esc(m.color)}">${esc(m.avatar)}</span>
      <div class="meta"><b>${esc(m.name)}${m.from === me.id ? ' (you)' : ''}</b><time>${hhmm(m.ts)}</time></div>
      <div class="body">${m.text ? format(m.text) : ''}${m.img ? `<img src="${m.img}" alt="Image from ${esc(m.name)}">` : ''}</div></li>`;
    prev = m;
  }
  msgsEl.innerHTML = html;
  if (atBottom || chat.at(-1)?.from === me.id) msgsEl.scrollTop = msgsEl.scrollHeight;
}
msgsEl.addEventListener('click', e => {
  const ts = e.target.closest('.ts');
  if (ts) {
    const parts = ts.dataset.t.split(':').map(Number);
    const sec = parts.reduce((a, b) => a * 60 + b, 0);
    if (!canControl()) return toast('Only the host can control playback in this party.');
    if (!S) return;
    S = { ...S, paused: S.paused, time: sec, at: Date.now(), seq: S.seq + 1, by: me.id, why: 'seek', weak: false };
    mesh.send(wire(S)); applyState(true); noteAction(me, S);
    return;
  }
  if (e.target.tagName === 'IMG') e.target.classList.toggle('zoom');
});

const text = $('text');
function sendChat(body = {}) {
  const m = { id: `${me.id}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, from: me.id, name: me.name, avatar: me.avatar, color: me.color, ts: Date.now(), text: '', ...body };
  addMsg(m);
  mesh.send({ t: 'chat', id: m.id, text: m.text, img: m.img });
}
$('composer').addEventListener('submit', e => {
  e.preventDefault();
  const v = text.value.trim();
  if (!v) return;
  sendChat({ text: v });
  text.value = ''; autosize();
});
text.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); }
});
let lastTyping = 0;
text.addEventListener('input', () => {
  autosize();
  if (Date.now() - lastTyping > 2500 && text.value) { lastTyping = Date.now(); mesh.send({ t: 'typing' }); }
});
function autosize() { text.style.height = 'auto'; text.style.height = `${Math.min(120, text.scrollHeight)}px`; }
function paintTyping() {
  const now = Date.now();
  const names = [...people.values()].filter(p => p.typingUntil > now).map(p => p.name);
  $('typing').textContent = names.length === 0 ? '' : names.length === 1 ? `${names[0]} is typing…` : `${names.slice(0, 2).join(' and ')} are typing…`;
}
setInterval(paintTyping, 1000);

// Images and GIFs: sent peer-to-peer (no GIF service). Big photos are scaled down.
async function sendImage(file) {
  if (!file || !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return toast('Send PNG, JPEG, GIF or WebP images.');
  let blob = file;
  if (file.type !== 'image/gif' && file.size > 400000) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  }
  if (blob.size > MAX_IMAGE) return toast('That image is too big (the limit is 1.5 MB).');
  const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  sendChat({ img: url });
}
$('attach').onclick = () => $('file').click();
$('file').onchange = e => { sendImage(e.target.files[0]); e.target.value = ''; };
text.addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])][0]; if (f) { e.preventDefault(); sendImage(f); } });
addEventListener('dragover', e => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.add('drag'); } });
addEventListener('dragleave', () => document.body.classList.remove('drag'));
addEventListener('drop', e => { document.body.classList.remove('drag'); const f = e.dataTransfer?.files?.[0]; if (f) { e.preventDefault(); sendImage(f); } });

// Reactions
$('reacts').innerHTML = REACTIONS.map(r => `<button type="button" title="React ${r}" aria-label="React ${r}">${r}</button>`).join('');
$('reacts').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !room.allowReactions) return;
  const r = b.textContent;
  showReaction(r, me.name);
  mesh.send({ t: 'react', e: r });
});
function showReaction(e, name) { if (settings.showReactions) toAgent({ t: 'react', emoji: e, name }); }

let audioCtx;
function beep() {
  try {
    audioCtx ||= new AudioContext();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = 880; g.gain.setValueAtTime(0.08, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.25);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.25);
  } catch {}
}

// ------------------------------------------------------------------ queue ("Up next")
function setQueue(q) {
  queue = { items: (q.items || []).filter(i => /^https?:/.test(i.url)).slice(0, 100).map(i => ({ id: String(i.id), url: String(i.url), title: String(i.title || '').slice(0, 200), by: String(i.byName || i.by || '').slice(0, 24), byName: String(i.byName || '').slice(0, 24) })), v: q.v, by: q.by };
  paintQueue();
}
function changeQueue(items) {
  queue = { items, v: queue.v + 1, by: me.id };
  mesh.send({ t: 'queue', queue });
  paintQueue();
}
function queueAdd(url, title) {
  if (!/^https?:\/\//.test(url)) return toast('Add a web link (https://…).');
  url = stripInvite(url);
  if (queue.items.some(i => i.url === url)) return toast('That’s already in the queue.');
  changeQueue([...queue.items, { id: Math.random().toString(36).slice(2), url, title: title || prettyUrl(url), byName: me.name }]);
  toast('Added to Up next');
}
function prettyUrl(u) { try { const x = new URL(u); return x.hostname.replace(/^www\./, '') + x.pathname; } catch { return u; } }
function paintQueue() {
  const items = queue.items;
  $('queueCount').textContent = items.length || '';
  $('queueEmpty').hidden = items.length > 0;
  $('queue').innerHTML = items.map((i, n) => `<li data-id="${esc(i.id)}"><span class="num">${n + 1}</span>
    <span class="lt"><b title="${esc(i.title)}">${esc(i.title)}</b><small>${esc(prettyUrl(i.url))}${i.byName ? ` · added by ${esc(i.byName)}` : ''}</small></span>
    <span class="acts"><button class="btn icon" data-act="play" title="Watch now (everyone)" aria-label="Watch now">${icon('play')}</button>
    <button class="btn icon" data-act="del" title="Remove" aria-label="Remove">${icon('x')}</button></span></li>`).join('');
}
$('queue').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const id = b.closest('li').dataset.id, item = queue.items.find(i => i.id === id);
  if (!item) return;
  if (b.dataset.act === 'del') return changeQueue(queue.items.filter(i => i !== item));
  if (!canControl()) return toast('Only the host can change what’s playing.');
  changeQueue(queue.items.filter(i => i !== item));
  mesh.send({ t: 'nav', url: item.url, title: item.title, explicit: true });
  navigateTo(item.url);
});
$('qThis').onclick = () => queueAdd(local.url || '', local.title);
$('qForm').addEventListener('submit', e => { e.preventDefault(); queueAdd($('qUrl').value.trim(), ''); $('qUrl').value = ''; });

// ------------------------------------------------------------------ people
function everyone() { return [{ ...me, you: true, rtt: 0 }, ...[...people.values()].filter(p => p.name !== '…')]; }
function avatarHTML(p) { return `<span class="av" style="--c:${esc(p.color)}" title="${esc(p.name)}">${esc(p.avatar)}</span>`; }
function paintPeople() {
  const list = everyone();
  $('peopleCount').textContent = list.length;
  const st = p => {
    if (p.you) return local.hasVideo ? (local.paused ? 'Paused' : 'Watching') + ` · ${fmtTime(local.time)}` : 'No video on this page yet';
    if (!p.status) return 'Connected';
    if (p.status.elsewhere) return 'Watching something else';
    if (p.status.buffering) return 'Buffering…';
    return `${p.status.paused ? 'Paused' : 'Watching'} · ${fmtTime(p.status.time)}`;
  };
  const q = p => p.you ? '' : p.rtt < 150 ? '<span class="dot" title="Good connection"></span>' : p.rtt < 400 ? '<span class="dot mid" title="Slow connection"></span>' : '<span class="dot bad" title="Poor connection"></span>';
  $('people').innerHTML = list.map(p => `<li>${avatarHTML(p)}<span class="lt"><b>${esc(p.name)}${p.you ? ' (you)' : ''}${p.id === party.host ? `<span class="crown" title="Host">${icon('crown')}</span>` : ''}</b>
    <small>${q(p)}${esc(st(p))}</small></span>${p.you ? `<span class="acts"><button class="btn icon" id="editMe" title="Change name & avatar" aria-label="Change name and avatar">${icon('settings')}</button></span>` : ''}</li>`).join('');
  $('editMe')?.addEventListener('click', openProfile);
  // Header: stacked avatars + title.
  const shown = list.slice(0, 4);
  $('who').innerHTML = shown.map(avatarHTML).join('') + (list.length > 4 ? `<span class="av more">+${list.length - 4}</span>` : '');
  bg({ op: 'badge', count: list.length });
  publish();
}
function paintStatus() {
  const n = everyone().length;
  const r = mesh.relayStatus();
  $('title').textContent = 'Watch party';
  let sub;
  if (n > 1) sub = `${n} people · ` + (!room.hostOnly ? 'in sync' : isHost() ? 'you control it' : `${people.get(party.host)?.name || 'the host'} controls`);
  else if (r.open === 0) sub = 'Connecting…';
  else sub = 'Waiting for friends to join';
  $('subtitle').textContent = sub;
  $('alone').hidden = n > 1 || chat.some(m => m.kind !== 'note');
  if (r.open === 0 && Date.now() - started > 10000 && n === 1) {
    showBanner('Can’t reach the connection relays. Check your internet connection, or change relays in Settings.', 'Settings', () => bg({ op: 'openOptions' }), 'relays', true);
  } else hideBanner('relays');
  $('netInfo').innerHTML = `Connected directly to ${n - 1} ${n - 1 === 1 ? 'person' : 'people'}. Chat and video go straight between browsers, encrypted. Relays used to find each other: ${r.open} of ${r.total} reachable.`;
}
function paintAll() { paintPeople(); paintStatus(); paintRoom(); paintQueue(); paintTiles(); }
const started = Date.now();
setInterval(paintStatus, 3000);

// ------------------------------------------------------------------ banner
let bannerKind = null;
function showBanner(textMsg, btn, fn, kind = 'misc', warn = false) {
  bannerKind = kind;
  $('banner').hidden = false; $('banner').classList.toggle('warn', warn);
  $('bannerText').textContent = textMsg;
  $('bannerBtn').textContent = btn; $('bannerBtn').hidden = !btn;
  $('bannerBtn').onclick = () => { hideBanner(); fn?.(); };
}
function hideBanner(kind) { if (!kind || kind === bannerKind) { $('banner').hidden = true; bannerKind = null; } }

// ------------------------------------------------------------------ video chat
let localStream = null;
async function startCall() {
  try {
    localStream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { max: 24 } },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch (e) {
    const blocked = e?.name === 'NotAllowedError' || e?.name === 'SecurityError';
    return toast(blocked ? 'Camera access was blocked. Allow it for this site in the address bar, or this site doesn’t allow cameras in side panels.' : 'No camera or microphone found.', 6000);
  }
  me.cam = me.mic = true;
  mesh.setStream(localStream);
  mesh.send({ t: 'profile', profile: profile() });
  paintTiles();
}
function stopCall() {
  localStream?.getTracks().forEach(t => t.stop());
  localStream = null; me.cam = me.mic = false;
  mesh.setStream(null);
  mesh.send({ t: 'profile', profile: profile() });
  paintTiles();
}
$('call').onclick = () => (localStream ? stopCall() : startCall());
$('hangBtn').onclick = stopCall;
$('micBtn').onclick = () => {
  const t = localStream?.getAudioTracks()[0]; if (!t) return;
  t.enabled = !t.enabled; me.mic = t.enabled; mesh.send({ t: 'profile', profile: profile() }); paintTiles();
};
$('camBtn').onclick = () => {
  const t = localStream?.getVideoTracks()[0]; if (!t) return;
  t.enabled = !t.enabled; me.cam = t.enabled; mesh.send({ t: 'profile', profile: profile() }); paintTiles();
};
const tiles = new Map();
function tileFor(id, p, stream, mine) {
  let t = tiles.get(id);
  if (!t) {
    t = document.createElement('div');
    t.className = 'tile' + (mine ? ' me' : '');
    t.innerHTML = `<video playsinline autoplay ${mine ? 'muted' : ''}></video><span class="av"></span><span class="lbl"><span></span></span>
      <button class="btn icon pip" title="Picture-in-Picture" aria-label="Picture-in-Picture">${icon('pip')}</button>`;
    t.querySelector('.pip').onclick = async () => {
      try {
        if (document.pictureInPictureElement === v) await document.exitPictureInPicture();
        else await v.requestPictureInPicture();
      } catch { toast('Picture-in-Picture is unavailable for this video.'); }
    };
    tiles.set(id, t);
  }
  const v = t.querySelector('video');
  if (v.srcObject !== stream) {
    v.srcObject = stream;
    v.play().catch(() => { $('hearBtn').hidden = false; });
  }
  const camOn = p.cam && stream?.getVideoTracks().some(x => x.readyState === 'live');
  v.hidden = !camOn;
  t.querySelector('.pip').hidden = !camOn || !document.pictureInPictureEnabled;
  const av = t.querySelector('.av'); av.hidden = camOn; av.textContent = p.avatar; av.style.setProperty('--c', p.color);
  t.querySelector('.lbl').innerHTML = `${p.mic ? '' : icon('micOff')}<span>${esc(mine ? 'You' : p.name)}</span>`;
  return t;
}
function removeTile(id) { tiles.get(id)?.remove(); tiles.delete(id); }
function paintTiles() {
  const inCall = [...people.values()].filter(p => p.stream && (p.cam || p.mic));
  const show = !!localStream || inCall.length > 0;
  $('callArea').hidden = !show;
  $('call').classList.toggle('on', !!localStream);
  $('call').title = localStream ? 'Leave video chat' : 'Start video chat';
  for (const id of [...tiles.keys()]) if (id !== me.id && !inCall.some(p => p.id === id)) removeTile(id);
  if (!localStream) removeTile(me.id);
  const box = $('tiles');
  const order = [];
  if (localStream) order.push(tileFor(me.id, me, localStream, true));
  for (const p of inCall) order.push(tileFor(p.id, p, p.stream, false));
  // Detaching a video closes its Picture-in-Picture window in Firefox.
  order.forEach((tile, i) => {
    if (box.children[i] !== tile) box.insertBefore(tile, box.children[i] || null);
  });
  const pip = document.pictureInPictureElement;
  if (pip && (pip.hidden || !pip.isConnected)) document.exitPictureInPicture().catch(() => {});
  box.classList.toggle('one', order.length === 1);
  $('micBtn').hidden = $('camBtn').hidden = $('hangBtn').hidden = !localStream;
  $('micBtn').classList.toggle('off', !me.mic); $('micBtn').innerHTML = icon(me.mic ? 'mic' : 'micOff');
  $('micBtn').title = me.mic ? 'Mute microphone' : 'Unmute microphone';
  $('camBtn').classList.toggle('off', !me.cam); $('camBtn').innerHTML = icon(me.cam ? 'video' : 'videoOff');
  $('camBtn').title = me.cam ? 'Turn off camera' : 'Turn on camera';
  if (!localStream && !inCall.length) $('hearBtn').hidden = true;
}
$('hearBtn').onclick = () => { for (const t of tiles.values()) t.querySelector('video').play().catch(() => {}); $('hearBtn').hidden = true; };

// ------------------------------------------------------------------ header actions
function inviteUrl() { return inviteLink(local.url || party.url, party); }
async function copyInvite() {
  const link = inviteUrl();
  try { await navigator.clipboard.writeText(link); }
  catch {
    const ta = document.createElement('textarea'); ta.value = link; document.body.appendChild(ta); ta.select();
    document.execCommand('copy'); ta.remove();
  }
  toast('Invite link copied. Friends open it and click the WatchSync button.', 4000);
}
$('invite').onclick = copyInvite;
$('aloneCopy').onclick = copyInvite;
$('hide').onclick = () => toAgent({ t: 'open', open: false });
const menu = $('menu');
$('moreBtn').onclick = e => { e.stopPropagation(); menu.classList.toggle('open'); };
addEventListener('click', e => { if (!menu.contains(e.target)) menu.classList.remove('open'); });
addEventListener('keydown', e => { if (e.key === 'Escape') menu.classList.remove('open'); });
// A click on the page itself (outside this frame) blurs us: close the menu then too.
addEventListener('blur', () => menu.classList.remove('open'));
$('mFullscreen').onclick = () => { menu.classList.remove('open'); toAgent({ t: 'fullscreen' }); };
$('mSettings').onclick = () => { menu.classList.remove('open'); bg({ op: 'openOptions' }); };
$('mProfile').onclick = () => { menu.classList.remove('open'); openProfile(); };
$('mLeave').onclick = () => leaveParty();
async function leaveParty() {
  mesh.send({ t: 'bye' });
  stopCall();
  mesh.close();
  await bg({ op: 'leave' });
}

// Tabs
document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  for (const x of document.querySelectorAll('.tabs button')) { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', String(x === b)); }
  for (const id of ['chat', 'queue', 'people']) $(`${id}Pane`).hidden = id !== b.dataset.tab;
});

// Profile dialog
function openProfile() {
  const dlg = $('profileDlg');
  let av = me.avatar, col = me.color;
  $('pName').value = me.name;
  const paint = () => {
    $('pAvatars').innerHTML = AVATARS.map(a => `<button type="button" role="radio" aria-checked="${a === av}" aria-label="${a}">${a}</button>`).join('');
    $('pColors').innerHTML = COLORS.map(c => `<button type="button" role="radio" aria-checked="${c === col}" aria-label="Colour" style="--c:${c}" data-c="${c}"></button>`).join('');
  };
  paint();
  $('pAvatars').onclick = e => { const b = e.target.closest('button'); if (b) { av = b.textContent; paint(); } };
  $('pColors').onclick = e => { const b = e.target.closest('button'); if (b) { col = b.dataset.c; paint(); } };
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'ok') return;
    me.name = $('pName').value.trim().slice(0, 24) || me.name; me.avatar = av; me.color = col;
    await setSettings({ name: me.name, avatar: me.avatar, color: me.color });
    mesh.send({ t: 'profile', profile: profile() });
    paintAll(); renderMsgs();
  };
  dlg.showModal();
}

// What the popup shows (people, invite link), published through the background because the
// popup can't message this frame directly in Firefox.
let lastPub = '';
function publish() {
  const v = { people: everyone().map(p => ({ name: p.name, avatar: p.avatar, color: p.color, you: !!p.you })), link: inviteUrl() };
  const j = JSON.stringify(v);
  if (j !== lastPub) { lastPub = j; bg({ op: 'sset', key: 'status', value: v }); }
}
setInterval(publish, 2000);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === 'sync') getSettings().then(s => { settings = s; });
});
addEventListener('pagehide', () => { mesh.send({ t: 'bye' }); });

// ------------------------------------------------------------------ go
renderMsgs();
paintAll();
accepting = true;
offers.splice(0).forEach(takeOffer);
if (!chat.length && isHost()) addNote('Party started. Copy the invite link to bring friends in.');
await mesh.start();
paintStatus();

// Test hook (headless tests drive the sidebar directly).
globalThis.wsParty = { log, mesh, get S() { return S; }, get local() { return local; }, people, chat, sendChat, queueAdd, get queue() { return queue; }, get room() { return room; }, me, inviteUrl, startCall, stopCall };
