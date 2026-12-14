import { hydrateIcons, esc } from './icons.js';
import { newRoom, inviteLink, parseInvite, stripInvite } from '../lib/link.js';

hydrateIcons();
const $ = id => document.getElementById(id);
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = tab?.url || '';
const send = msg => chrome.runtime.sendMessage(msg).then(r => { if (!r?.ok) throw new Error(r?.error || 'Something went wrong.'); return r.result; });

const restricted = !/^https?:/.test(url) || /chromewebstore\.google\.com|chrome\.google\.com\/webstore|addons\.mozilla\.org/.test(url);
const origin = (() => { try { return new URL(url).origin + '/*'; } catch { return null; } })();
// Site access lets the party come back after a reload or next-episode navigation. Asked for at
// the moment you start or join (it must be requested synchronously inside the click in Firefox,
// so whether we already have it is looked up now).
const hasOrigin = origin && !restricted ? await chrome.permissions.contains({ origins: [origin] }).catch(() => false) : true;
function askOrigin(target = origin) {
  if (!target || (target === origin && hasOrigin)) return Promise.resolve(true);
  return chrome.permissions.request({ origins: [target] }).catch(() => false);
}

function show(id) { for (const x of ['idle', 'inParty', 'msg']) $(x).hidden = x !== id; }
function message(text, back = true) { $('msgText').textContent = text; $('msgBack').hidden = !back; show('msg'); }
$('msgBack').onclick = () => render();
$('options').onclick = () => { chrome.runtime.openOptionsPage(); window.close(); };

async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}

async function render() {
  const party = await send({ op: 'party', tabId: tab.id }).catch(() => null);
  if (party) return renderParty(party);
  show('idle');
  const invite = parseInvite(url);
  if (restricted) {
    $('start').disabled = true;
    $('startNote').textContent = 'Open a page with a video first';
  } else if (invite) {
    $('startLabel').textContent = 'Join the watch party';
    $('startNote').textContent = 'You were invited to watch this together';
  }
  const { rooms = [] } = await chrome.storage.local.get('rooms');
  $('recentWrap').hidden = !rooms.length;
  $('recent').innerHTML = rooms.slice(0, 4).map(r => `<button class="row" data-id="${esc(r.id)}">
      <span class="ri" data-icon="history"></span>
      <span class="rt"><b>${esc(r.title || hostOf(r.url))}</b><small>${esc(hostOf(r.url))} · ${ago(r.lastUsed)}</small></span></button>`).join('');
  hydrateIcons($('recent'));
  $('recent').onclick = e => {
    const b = e.target.closest('button[data-id]'); if (!b) return;
    const r = rooms.find(x => x.id === b.dataset.id); if (!r) return;
    rejoinRecent(r);
  };
}
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24); return d === 1 ? 'yesterday' : `${d} days ago`;
}

// Start (or join, if this page is an invite). Everything that needs the click's user gesture
// (clipboard, permission prompt) happens before the first await.
$('start').onclick = () => {
  const invite = parseInvite(url);
  let p;
  if (invite) p = send({ op: 'enter', tabId: tab.id, invite: url });
  else {
    const room = { ...newRoom(), creator: true };
    const link = inviteLink(url, room);
    copy(link);
    p = send({ op: 'enter', tabId: tab.id, room });
  }
  askOrigin();
  p.then(() => {
    if (invite) window.close();
    else message('Invite link copied. Send it to your friends: they open it and click the WatchSync button to join.', false), setTimeout(() => window.close(), 2500);
  }, e => message(e.message));
};

$('joinToggle').onclick = () => {
  const open = $('joinForm').hidden;
  $('joinForm').hidden = !open; $('joinToggle').setAttribute('aria-expanded', String(open));
  if (open) $('joinLink').focus();
};
$('joinForm').addEventListener('submit', e => {
  e.preventDefault();
  const text = $('joinLink').value.trim();
  const inv = parseInvite(text);
  if (!inv) return message('That doesn’t look like a WatchSync invite link. It ends in “#watchsync=…”.');
  // Joining from another page: go to the invited page first (if it's a web link), then join.
  let target = null;
  try { const u = new URL(text); if (/^https?:$/.test(u.protocol) && stripInvite(u.href) !== stripInvite(url)) target = u.href; } catch {}
  if (target) {
    const o = new URL(target).origin + '/*';
    askOrigin(o);
    send({ op: 'enterAfterNav', tabId: tab.id, invite: text, url: target }).then(() => window.close(), err => message(err.message));
  } else {
    askOrigin();
    send({ op: 'enter', tabId: tab.id, invite: text }).then(() => window.close(), err => message(err.message));
  }
});
function rejoinRecent(r) {
  const link = inviteLink(r.url, r);
  askOrigin(new URL(r.url).origin + '/*');
  const sameVideo = stripInvite(r.url) === stripInvite(url);
  send(sameVideo ? { op: 'enter', tabId: tab.id, invite: link } : { op: 'enterAfterNav', tabId: tab.id, invite: link, url: link })
    .then(() => window.close(), err => message(err.message));
}

async function renderParty(party) {
  show('inParty');
  const st = await send({ op: 'sget', tabId: tab.id, key: 'status' }).catch(() => null);
  const alive = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => !!window.__watchsync })
    .then(r => !!r?.[0]?.result).catch(() => false);
  $('rejoin').hidden = alive;
  $('show').hidden = !alive;
  if (st?.people) {
    $('who').innerHTML = st.people.slice(0, 4).map(p => `<span class="av" style="--c:${esc(p.color)}">${esc(p.avatar)}</span>`).join('');
    $('partyNote').textContent = st.people.length > 1 ? `With ${st.people.filter(p => !p.you).map(p => p.name).join(', ')}` : 'Waiting for friends to join';
  } else $('partyNote').textContent = alive ? 'Connecting…' : 'Disconnected';
  $('copy').onclick = async () => {
    const link = st?.link || inviteLink(url, party);
    await copy(link);
    $('copy').querySelector('b').textContent = 'Copied';
    setTimeout(() => window.close(), 900);
  };
  $('show').onclick = async () => { await send({ op: 'show', tabId: tab.id }).catch(() => {}); window.close(); };
  $('rejoin').onclick = () => { askOrigin(); send({ op: 'enter', tabId: tab.id, invite: inviteLink(url, party) }).then(() => window.close(), e => message(e.message)); };
  $('leave').onclick = async () => { await send({ op: 'leave', tabId: tab.id }).catch(() => {}); window.close(); };
}

render();
