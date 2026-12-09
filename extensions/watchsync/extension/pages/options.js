import { hydrateIcons, toast, esc } from './icons.js';
import { getSettings, setSettings, AVATARS, COLORS, relayList } from '../lib/settings.js';
import { BROWSER_NAME } from '../lib/platform.js';
import { RelayPool, KIND } from '../lib/nostr.js';
import { inviteLink } from '../lib/link.js';

hydrateIcons();
let s = await getSettings();
const root = document.getElementById('sections');

const SECTIONS = [
  { id: 'you', title: 'You', desc: 'How you appear to friends in a party.', rows: [
    { key: 'name', type: 'text', label: 'Name', max: 24 },
    { key: 'avatar', type: 'avatar', label: 'Avatar' },
    { key: 'color', type: 'color', label: 'Colour' },
  ]},
  { id: 'parties', title: 'Parties', rows: [
    { key: 'openSidebar', type: 'bool', label: 'Show the chat when a party starts', help: 'You can always hide it, and bring it back from the tab on the right edge of the page.' },
    { key: 'followHost', type: 'bool', label: 'Follow the host to the next video', help: 'When the host moves on to the next episode or another video, go there too.' },
    { key: 'showReactions', type: 'bool', label: 'Show reactions over the video' },
    { key: 'chatToasts', type: 'bool', label: 'Show new messages over the video', help: 'While the chat is hidden or the video is in fullscreen.' },
    { key: 'sound', type: 'bool', label: 'Play a sound for new messages', help: 'Only while the chat is hidden.' },
  ]},
  { id: 'hosting', title: 'When you host', desc: 'Defaults for parties you start. You can change them during a party from the ⋮ menu.', rows: [
    { key: 'hostOnly', type: 'bool', label: 'Only I control playback', help: 'Guests can watch and chat, but play, pause and seeking are yours.' },
    { key: 'waitForAll', type: 'bool', label: 'Wait for everyone when someone is buffering', help: 'The party pauses while anyone’s video is loading and continues together.' },
    { key: 'allowReactions', type: 'bool', label: 'Allow reactions' },
  ]},
  { id: 'toolbar', title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour (custom themes can make it light even in dark mode), so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  else if (r.type === 'text') ctl = `<input class="input" type="text" data-k="${r.key}" maxlength="${r.max || 200}" spellcheck="false">`;
  else if (r.type === 'avatar') ctl = `<div class="avatars" role="radiogroup" aria-label="Avatar" data-k="avatar">${AVATARS.map(a => `<button type="button" role="radio" data-v="${a}" aria-label="${a}">${a}</button>`).join('')}</div>`;
  else if (r.type === 'color') ctl = `<div class="colors" role="radiogroup" aria-label="Colour" data-k="color">${COLORS.map(c => `<button type="button" role="radio" data-v="${c}" style="--c:${c}" aria-label="Colour ${c}"></button>`).join('')}</div>`;
  const tag = r.type === 'bool' ? 'label' : 'div';
  return `<${tag} class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></${tag}>`;
}
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings'; el.id = sec.id;
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div><div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
}
// Preview of how you look, at the top of "You".
document.querySelector('#you .card').insertAdjacentHTML('afterbegin', '<div class="row"><span class="lbl"><b id="preview"></b><small>This is how friends see you in the chat.</small></span><span class="ctl"><span class="av" id="previewAv"></span></span></div>');

const rows = SECTIONS.flatMap(x => x.rows);
function paint() {
  for (const r of rows) {
    const el = root.querySelector(`[data-k="${r.key}"]`);
    if (r.type === 'bool') el.checked = !!s[r.key];
    else if (r.type === 'avatar' || r.type === 'color') el.querySelectorAll('button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.v === s[r.key])));
    else if (document.activeElement !== el) el.value = String(s[r.key]);
  }
  document.getElementById('preview').textContent = s.name;
  const av = document.getElementById('previewAv'); av.textContent = s.avatar; av.style.setProperty('--c', s.color);
}
paint();
async function save(k, v) { s[k] = v; await setSettings({ [k]: v }); paint(); }
root.addEventListener('change', e => {
  const k = e.target.dataset.k; const r = rows.find(x => x.key === k); if (!r) return;
  if (r.type === 'bool') save(k, e.target.checked);
  else if (r.type === 'text') save(k, e.target.value.trim().slice(0, r.max || 200) || s[k]);
  else save(k, e.target.value);
});
root.addEventListener('click', e => {
  const b = e.target.closest('.avatars button, .colors button'); if (!b) return;
  save(b.parentElement.dataset.k, b.dataset.v);
});

// ------------------------------------------------------------------ recent rooms
const roomsSec = document.createElement('section');
roomsSec.className = 'settings'; roomsSec.id = 'rooms';
roomsSec.innerHTML = `<div class="sec-head"><h2 class="sec-title">Recent rooms</h2><p>A room is just its invite link, so it never expires: rejoin any time with the same friends. Rooms from private windows aren’t kept.</p></div><div class="card" id="roomList"></div>`;
root.appendChild(roomsSec);
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
async function paintRooms() {
  const { rooms = [] } = await chrome.storage.local.get('rooms');
  const list = document.getElementById('roomList');
  list.innerHTML = rooms.length ? rooms.map(r => `<div class="row room" data-id="${esc(r.id)}"><span class="lbl"><b>${esc(r.title || host(r.url))}</b><small>${esc(host(r.url))} · last used ${new Date(r.lastUsed).toLocaleString()}${r.me === r.host ? ' · you host' : ''}</small></span>
    <span class="ctl"><button class="btn" data-act="copy">Copy link</button><button class="btn icon" data-act="del" title="Forget this room" aria-label="Forget this room" data-icon="trash"></button></span></div>`).join('')
    + '<div class="row"><span class="lbl"><b>Forget all rooms</b></span><span class="ctl"><button class="btn" id="clearRooms">Clear</button></span></div>'
    : '<div class="row empty-row">No rooms yet. Start a party from the toolbar button.</div>';
  hydrateIcons(list);
  document.getElementById('clearRooms')?.addEventListener('click', async () => {
    if (!confirm('Forget all recent rooms? Their links keep working if someone still has them.')) return;
    await chrome.storage.local.remove('rooms'); paintRooms();
  });
  list.onclick = async e => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const id = b.closest('.row').dataset.id, r = rooms.find(x => x.id === id); if (!r) return;
    if (b.dataset.act === 'copy') { await navigator.clipboard.writeText(inviteLink(r.url, r)); toast('Invite link copied'); }
    else { await chrome.storage.local.set({ rooms: rooms.filter(x => x !== r) }); paintRooms(); }
  };
}
paintRooms();

// ------------------------------------------------------------------ connection (advanced)
const conn = document.createElement('section');
conn.className = 'settings'; conn.id = 'connection';
conn.innerHTML = `<div class="sec-head"><h2 class="sec-title">Connection</h2>
  <p>WatchSync has no server. Browsers connect directly to each other. To find each other, they leave short encrypted notes on public Nostr relays; the relays can’t read them and never see your chat or video. You rarely need to change this.</p></div>
  <div class="card">
    <div class="row stack"><span class="lbl"><b>Relays</b><small>One <code>wss://</code> address per line. Everyone in a party needs at least one relay in common.</small></span>
      <textarea class="input" id="relays" spellcheck="false"></textarea>
      <span class="ctl"><button class="btn" id="testRelays">Test relays</button><span class="muted" id="relayResult"></span></span></div>
    <div class="row stack"><span class="lbl"><b>STUN servers</b><small>Used to find a direct path through home routers. One <code>stun:</code> address per line.</small></span>
      <textarea class="input" id="stun" spellcheck="false" style="min-height:56px"></textarea></div>
    <div class="row"><span class="lbl"><b>TURN server (optional)</b><small>Only needed on networks that block direct connections (some offices and mobile carriers). For example <code>turn:turn.example.com:3478</code>.</small></span>
      <span class="ctl"><input class="input" type="text" id="turnUrl" placeholder="turn:" spellcheck="false"></span></div>
    <div class="row"><span class="lbl"><b>TURN user name and password</b></span>
      <span class="ctl"><input class="input" type="text" id="turnUser" placeholder="User name" spellcheck="false" style="width:116px"><input class="input" type="password" id="turnPass" placeholder="Password" style="width:116px"></span></div>
    <div class="row"><span class="lbl"><b>Site access</b><small id="accessText"></small></span><span class="ctl"><button class="btn" id="accessBtn">Remove access</button></span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their defaults (your name and avatar stay).</small></span><span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
  </div>`;
root.appendChild(conn);
for (const k of ['relays', 'stun', 'turnUrl', 'turnUser', 'turnPass']) {
  const el = document.getElementById(k);
  el.value = s[k];
  el.addEventListener('change', () => { s[k] = el.value.trim(); setSettings({ [k]: s[k] }); toast('Saved. Applies to the next party you join.'); });
}
document.getElementById('testRelays').onclick = async () => {
  const urls = relayList({ relays: document.getElementById('relays').value });
  const res = document.getElementById('relayResult');
  res.className = 'muted'; res.textContent = 'Testing…';
  const pool = new RelayPool(urls, { kinds: [KIND], '#x': ['0'.repeat(40)] });
  pool.start();
  await new Promise(r => setTimeout(r, 4000));
  const n = pool.openCount; pool.close();
  res.textContent = `${n} of ${urls.length} reachable`;
  res.className = n ? 'ok' : 'muted';
};

async function paintAccess() {
  const { origins = [] } = await chrome.permissions.getAll();
  const all = origins.some(o => o === '<all_urls>' || o === '*://*/*');
  const sites = origins.filter(o => o !== '<all_urls>' && o !== '*://*/*').map(o => o.replace(/^\w+:\/\/|\/\*$/g, ''));
  document.getElementById('accessText').textContent = all ? 'Allowed on all sites: parties continue after a reload anywhere.' : sites.length
    ? `Allowed to rejoin parties after a reload on: ${sites.join(', ')}.`
    : `None yet. ${BROWSER_NAME} asks once per site when you start or join a party, so the party continues after a reload or on the next episode.`;
  const btn = document.getElementById('accessBtn');
  btn.hidden = !sites.length && !all;
  btn.onclick = async () => { await chrome.permissions.remove({ origins }).catch(() => false); paintAccess(); };
}
paintAccess();
chrome.permissions.onAdded?.addListener(paintAccess);
chrome.permissions.onRemoved?.addListener(paintAccess);

document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  const keep = { name: s.name, avatar: s.avatar, color: s.color };
  await chrome.storage.sync.clear();
  await setSettings(keep);
  s = await getSettings();
  for (const k of ['relays', 'stun', 'turnUrl', 'turnUser', 'turnPass']) document.getElementById(k).value = s[k];
  paint(); toast('Defaults restored');
};

// Nav highlight follows the section in view; search filters rows like chrome://settings.
const navs = [...document.querySelectorAll('.sidebar a[href^="#"]')];
addEventListener('scroll', () => {
  let cur = navs[0];
  for (const a of navs) { const sec = document.querySelector(a.getAttribute('href')); if (sec && sec.getBoundingClientRect().top < 120) cur = a; }
  navs.forEach(a => a.classList.toggle('on', a === cur));
  document.querySelector('.cr-toolbar').classList.toggle('scrolled', scrollY > 0);
}, { passive: true });
document.getElementById('q').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  let any = false;
  for (const sec of root.querySelectorAll('section.settings')) {
    let n = 0;
    for (const row of sec.querySelectorAll('.row')) {
      const hit = !q || row.textContent.toLowerCase().includes(q) || sec.querySelector('.sec-title').textContent.toLowerCase().includes(q);
      row.hidden = !hit; if (hit) n++;
    }
    sec.hidden = !n; any ||= n > 0;
  }
  document.getElementById('noMatch').hidden = any;
});
