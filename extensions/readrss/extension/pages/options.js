import { hydrateIcons, initPageChrome, toast, icon } from './icons.js';
import { api, onEvent, esc, favicon, wireImages, download, requestAccess, timeAgo } from './api.js';
import { DEFAULTS } from '../lib/settings.js';
import { FIELDS, OPS, ACTIONS, validRegex } from '../lib/rules.js';
import { toOPML, fromOPML } from '../lib/opml.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, CAN_NOTIFY, CAN_SOUND } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
const $ = id => document.getElementById(id);
let s = await api('settings');
let feeds = [], folders = [], counts = { perFeed: {} };

// ---------------------------------------------------------------- feeds
const name = f => f.customTitle || f.title || f.url;
async function loadFeeds() {
  ({ feeds, folders } = await api('feeds'));
  counts = await api('counts');
  renderFeeds();
}
function feedRow(f) {
  const notifyOn = f.notify === true || (f.notify !== false && s.notify);
  const status = f.error
    ? `<small class="err">${esc(f.needsAccess ? 'Needs permission to read this site.' : f.error)}</small>`
    : `<small>${esc(f.url.replace(/^https?:\/\//, ''))}${f.lastChecked ? ` · checked ${timeAgo(f.lastChecked)}` : ''}</small>`;
  return `<div class="frow" data-id="${esc(f.id)}">
    ${favicon({ title: name(f), siteUrl: f.siteUrl, url: f.url }, 20)}
    <span class="t"><b title="${esc(name(f))}">${esc(name(f))}</b>${status}</span>
    ${f.needsAccess ? `<button class="btn small primary" data-a="grant">Allow</button>` : ''}
    <select class="input" data-a="folder" aria-label="Folder"><option value="">No folder</option>${folders.map(n => `<option${f.folder === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}<option value="__new">New folder…</option></select>
    ${CAN_NOTIFY ? `<button class="btn icon${notifyOn ? ' on' : ''}" data-a="notify" title="${notifyOn ? 'Notifications on — click to turn off' : 'Notify me of new posts'}" aria-label="Notifications" aria-pressed="${notifyOn}">${icon(notifyOn ? 'bell' : 'bellOff')}</button>` : ''}
    <button class="btn icon" data-a="rename" title="Rename" aria-label="Rename">${icon('edit')}</button>
    <button class="btn icon" data-a="unfollow" title="Unfollow" aria-label="Unfollow">${icon('trash')}</button>
  </div>`;
}
function renderFeeds() {
  const errors = feeds.filter(f => f.error).length;
  $('feedsSummary').textContent = feeds.length
    ? `You follow ${feeds.length} feed${feeds.length === 1 ? '' : 's'}${folders.length ? ` in ${folders.length} folder${folders.length === 1 ? '' : 's'}` : ''}${errors ? `. ${errors} can’t be checked right now.` : '.'}`
    : 'You don’t follow any feeds yet.';
  if (!feeds.length) { $('feedList').innerHTML = `<div class="empty-row">Follow a site from the toolbar button, or import an OPML file from another reader.</div>`; return; }
  const groups = [...folders.map(n => [n, feeds.filter(f => f.folder === n)]), ['', feeds.filter(f => !f.folder || !folders.includes(f.folder))]];
  $('feedList').innerHTML = groups.filter(([, l]) => l.length || folders.length).map(([n, l]) =>
    `${folders.length ? `<div class="fhead">${n ? esc(n) : 'Not in a folder'}</div>` : ''}${l.map(feedRow).join('')}`).join('');
  wireImages($('feedList'));
}
$('feedList').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const f = feeds.find(x => x.id === b.closest('.frow').dataset.id);
  const a = b.dataset.a;
  if (a === 'grant') { if (await requestAccess([f.url])) { await api('refresh', { onlyIds: [f.id] }); loadFeeds(); } }
  if (a === 'notify') { const on = !(f.notify === true || (f.notify !== false && s.notify)); await api('updateFeed', f.id, { notify: on }); loadFeeds(); }
  if (a === 'rename') { const v = prompt('Feed name', name(f)); if (v != null) { await api('updateFeed', f.id, { customTitle: v.trim() === f.title ? '' : v.trim() }); loadFeeds(); } }
  if (a === 'unfollow') {
    if (!confirm(`Unfollow ${name(f)}? Its posts, including starred ones, will be removed.`)) return;
    await api('unsubscribe', f.id); toast(`Unfollowed ${name(f)}`); loadFeeds();
  }
});
$('feedList').addEventListener('change', async e => {
  const sel = e.target.closest('select[data-a="folder"]'); if (!sel) return;
  const f = feeds.find(x => x.id === sel.closest('.frow').dataset.id);
  let v = sel.value;
  if (v === '__new') { v = (prompt('New folder name') || '').trim(); if (!v) { sel.value = f.folder || ''; return; } }
  await api('updateFeed', f.id, { folder: v });
  loadFeeds();
});

// Import / export (OPML)
$('exportBtn').onclick = () => {
  if (!feeds.length) return toast('There are no feeds to export yet.');
  download(`readrss-subscriptions-${new Date().toISOString().slice(0, 10)}.opml`, toOPML(feeds, folders), 'text/x-opml');
};
$('importBtn').onclick = () => $('importFile').click();
$('importFile').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  let list;
  try { list = fromOPML(await file.text()); } catch (err) { toast(err.message, 4000); return; }
  const have = new Set(feeds.map(f => f.url));
  const fresh = list.filter(x => !have.has(x.url));
  const card = $('importCard');
  card.hidden = false;
  if (!fresh.length) {
    card.innerHTML = `<div class="import"><span>${list.length ? 'You already follow every feed in this file.' : 'No feeds found in this file.'}</span><div class="acts"><button class="btn" id="impClose">Close</button></div></div>`;
  } else {
    const sites = new Set(fresh.map(x => { try { return new URL(x.url).hostname.replace(/^www\./, ''); } catch { return ''; } })).size;
    card.innerHTML = `<div class="import"><span><b>${fresh.length} feed${fresh.length === 1 ? '' : 's'}</b> from ${sites} site${sites === 1 ? '' : 's'} in “${esc(file.name)}”${list.length > fresh.length ? ` (${list.length - fresh.length} you already follow)` : ''}. ${BROWSER_NAME} will ask you to let ReadRSS read ${sites === 1 ? 'that site' : 'those sites'} so it can check the feeds.</span>
      <div class="acts"><button class="btn" id="impClose">Cancel</button><button class="btn primary" id="impGo">Import</button></div></div>`;
    $('impGo').onclick = async () => {
      const urls = fresh.map(x => x.url).filter(u => /^https?:/.test(u));
      // Many sites: one "all sites" request reads better than a list of 200 hosts.
      const ok = sites > 20 ? await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => true) : await requestAccess(urls);
      if (!ok) toast('Imported without site access: allow each feed from this list to start checking it.', 5000);
      const n = await api('importFeeds', fresh);
      card.hidden = true;
      toast(`Imported ${n} feed${n === 1 ? '' : 's'}. Checking them now…`, 4000);
      loadFeeds();
    };
  }
  $('impClose').onclick = () => { card.hidden = true; };
});

// ---------------------------------------------------------------- rules
let rules = await api('rules');
function scopeOptions(cur) {
  return `<option value="">all feeds</option>${folders.map(n => `<option value="folder:${esc(n)}"${cur === `folder:${n}` ? ' selected' : ''}>folder “${esc(n)}”</option>`).join('')}${feeds.map(f => `<option value="feed:${esc(f.id)}"${cur === `feed:${f.id}` ? ' selected' : ''}>${esc(name(f))}</option>`).join('')}`;
}
const opts = (o, cur) => Object.entries(o).map(([k, v]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${v}</option>`).join('');
function renderRules() {
  const actions = CAN_NOTIFY ? ACTIONS : Object.fromEntries(Object.entries(ACTIONS).filter(([k]) => k !== 'notify'));
  $('ruleList').innerHTML = rules.length ? rules.map(r => `
    <div class="rule${r.enabled === false ? ' off' : ''}" data-id="${esc(r.id)}">
      <span class="w">If</span><select class="input" data-k="field" aria-label="Field">${opts(FIELDS, r.field)}</select>
      <select class="input" data-k="op" aria-label="Condition">${opts(OPS, r.op)}</select>
      <input class="input${r.op === 'regex' && !validRegex(r.value) ? ' bad' : ''}" data-k="value" value="${esc(r.value)}" placeholder="${r.op === 'regex' ? '\\bAI\\b|LLM' : 'word, phrase, another'}" aria-label="Words" spellcheck="false">
      <span class="w">in</span><select class="input" data-k="scope" aria-label="Feeds">${scopeOptions(r.scope)}</select>
      <span class="w">then</span><select class="input" data-k="action" aria-label="Action">${opts(actions, r.action)}</select>
      <span class="grow"></span>
      <label class="switch" title="${r.enabled === false ? 'Off' : 'On'}"><input type="checkbox" data-k="enabled" ${r.enabled === false ? '' : 'checked'} aria-label="Rule on"><span></span></label>
      <button class="btn icon" data-del title="Delete rule" aria-label="Delete rule">${icon('trash')}</button>
    </div>`).join('') : `<div class="empty-row">No rules yet. For example: if the title contains “sponsored” in all feeds, then hide it.</div>`;
}
async function saveRules() { await api('setRules', rules); }
$('addRule').onclick = async () => {
  rules.push({ id: crypto.randomUUID(), field: 'any', op: 'contains', value: '', scope: '', action: 'highlight', enabled: true });
  renderRules();
  $('ruleList').querySelector('.rule:last-child input[data-k="value"]')?.focus();
};
$('ruleList').addEventListener('input', e => {
  const k = e.target.dataset.k; if (k !== 'value') return;
  const r = rules.find(x => x.id === e.target.closest('.rule').dataset.id);
  r.value = e.target.value;
  e.target.classList.toggle('bad', r.op === 'regex' && !validRegex(r.value));
  clearTimeout(e.target._t); e.target._t = setTimeout(saveRules, 400);
});
$('ruleList').addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k || k === 'value') return;
  const r = rules.find(x => x.id === e.target.closest('.rule').dataset.id);
  r[k] = k === 'enabled' ? e.target.checked : e.target.value;
  await saveRules(); renderRules();
});
$('ruleList').addEventListener('click', async e => {
  if (!e.target.closest('[data-del]')) return;
  const id = e.target.closest('.rule').dataset.id;
  rules = rules.filter(x => x.id !== id);
  await saveRules(); renderRules();
});
$('applyRules').onclick = async () => {
  const n = await api('applyRules');
  toast(n ? `Rules applied: ${n} post${n === 1 ? '' : 's'} changed` : 'Rules applied: nothing to change');
};

// ---------------------------------------------------------------- plain settings
const SECTIONS = [
  { id: 'updates', title: 'Updates', rows: [
    { key: 'interval', type: 'select', label: 'Check feeds every', num: true, options: { 1: '1 minute', 5: '5 minutes', 10: '10 minutes', 15: '15 minutes', 30: '30 minutes', 60: 'Hour', 180: '3 hours' }, help: 'ReadRSS asks sites only for what changed, so frequent checks are light. Feeds that keep failing are retried less often.' },
    { key: 'keepPerFeed', type: 'select', label: 'Posts to keep per feed', num: true, options: { 50: '50', 100: '100', 200: '200', 500: '500', 1000: '1,000', 0: 'All' }, help: 'Older posts are cleaned up. Starred posts and posts with notes are always kept.' },
    { key: 'autoReadDays', type: 'select', label: 'Mark old posts as read', num: true, options: { 0: 'Never', 1: 'After 1 day', 3: 'After 3 days', 7: 'After a week', 30: 'After a month' } },
    { key: 'dedupe', type: 'bool', label: 'Hide duplicate posts', help: 'When the same story (same link) arrives from a second feed, only the first one is shown.' },
  ]},
  { id: 'notifications', title: 'Notifications', rows: [
    { key: 'badge', type: 'bool', label: 'Show the unread count on the toolbar button' },
    { key: 'notify', type: 'bool', label: 'Notify me of new posts in every feed', help: 'Or turn notifications on for single feeds with the bell in the feed list. Rules can also notify you.', only: CAN_NOTIFY },
    { key: 'sound', type: 'bool', label: 'Play a sound with notifications', only: CAN_SOUND },
    { key: 'indicator', type: 'bool', label: 'Show when a site has a feed', help: 'Puts a “+” on the toolbar button on sites with a feed you don’t follow yet. This needs access to all sites, because ReadRSS has to look at each page you open (only its feed links are read).' },
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour, so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
  { id: 'reading', title: 'Reading', rows: [
    { key: 'openIn', type: 'select', label: 'Clicking a post in the toolbar popup', options: { background: 'Opens it in a background tab', foreground: 'Opens it and switches to it', reader: 'Opens it in the reader' } },
    { key: 'popupShows', type: 'select', label: 'The toolbar popup shows', options: { unread: 'Unread posts', all: 'All recent posts' } },
    { key: 'density', type: 'select', label: 'Post list', options: { comfortable: 'Comfortable — with summaries and pictures', compact: 'Compact — one line per post' } },
    { key: 'images', type: 'bool', label: 'Load images in posts', help: 'Images come from the sites you follow. Tracking pixels are always removed. When off, click an image placeholder to load it.' },
  ]},
];
for (const sec of SECTIONS) sec.rows = sec.rows.filter(r => r.only !== false);

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  const ctl = r.type === 'bool'
    ? `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`
    : `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}
const root = $('sections');
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings'; el.id = sec.id;
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2></div><div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
}

// Privacy & data
const PRIVATE = {
  chrome: 'ReadRSS stores no browsing history. Feeds you follow from an incognito window are kept like a bookmark, if you allow ReadRSS in incognito on its details page.',
  firefox: 'ReadRSS stores no browsing history. Feeds you follow from a private window are kept like a bookmark, if you allow ReadRSS to run in private windows.',
  safari: 'ReadRSS stores no browsing history. Feeds you follow from a private window are kept like a bookmark.',
}[BROWSER];
const cmds = await chrome.commands?.getAll?.().catch(() => []) || [];
const shortcut = cmds.find(c => c.name === '_execute_action')?.shortcut;
const priv = document.createElement('section');
priv.className = 'settings'; priv.id = 'privacy';
priv.innerHTML = `<div class="sec-head"><h2 class="sec-title">Privacy and data</h2></div>
  <div class="card">
    <div class="row" id="accessRow"><span class="lbl"><b>Site access</b><small id="accessText"></small></span><span class="ctl"><button class="btn" id="accessBtn"></button></span></div>
    <div class="row"><span class="lbl"><b>Keyboard shortcut</b><small>Shows your unread posts from any page.${IS_CHROME ? ' Change it on Chrome’s keyboard shortcuts page.' : BROWSER === 'firefox' ? ' Change it in Firefox’s add-ons manager (Manage Extension Shortcuts).' : ''}</small></span><span class="ctl"><span class="kbd">${esc(shortcut || 'Not set')}</span></span></div>
    <div class="row"><span class="lbl"><b>${BROWSER === 'chrome' ? 'Incognito windows' : 'Private windows'}</b><small>${PRIVATE}</small></span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings to their defaults. Your feeds, posts and rules are kept.</small></span><span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
    <div class="row"><span class="lbl"><b>Delete all feeds and posts</b><small>Unfollows everything and removes every stored post, star, note, folder and rule from this device. Export your feeds first if you want to keep them.</small></span><span class="ctl"><button class="btn danger" id="wipe">Delete…</button></span></div>
  </div>`;
root.appendChild(priv);

async function paintAccess() {
  const { origins = [] } = await chrome.permissions.getAll();
  const all = origins.some(o => o === '<all_urls>' || o === '*://*/*');
  const n = origins.filter(o => o !== '<all_urls>' && o !== '*://*/*').length;
  $('accessText').textContent = all
    ? 'Allowed on all sites. ReadRSS still only downloads the feeds you follow (and pages you ask it to load in full).'
    : `ReadRSS asks for access to each site when you follow it${n ? ` (allowed on ${n} site${n === 1 ? '' : 's'} now)` : ''}. Allowing all sites avoids repeated prompts and is needed for “Show when a site has a feed”.`;
  $('accessBtn').textContent = all ? 'Only sites I follow' : 'Allow all sites';
  $('accessBtn').onclick = async () => {
    if (all) {
      // Keep access to the sites of followed feeds.
      await chrome.permissions.remove({ origins: ['<all_urls>'] }).catch(() => false);
      if (s.indicator) { s.indicator = false; await api('setSettings', { indicator: false }); paint(); }
    } else await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    paintAccess();
  };
}
paintAccess();
chrome.permissions.onAdded?.addListener(paintAccess);
chrome.permissions.onRemoved?.addListener(paintAccess);

$('reset').onclick = async () => {
  if (!confirm('Restore all settings to their defaults?')) return;
  await chrome.storage.sync.clear();
  s = await api('settings'); paint(); toast('Defaults restored');
};
$('wipe').onclick = async () => {
  if (!confirm('Delete all feeds, posts, stars, notes, folders and rules from this device? This can’t be undone.')) return;
  await api('deleteEverything');
  rules = []; renderRules(); loadFeeds(); toast('Everything was deleted');
};

const rows = SECTIONS.flatMap(x => x.rows);
function paint() {
  for (const r of rows) {
    const input = root.querySelector(`[data-k="${r.key}"]`);
    if (r.type === 'bool') input.checked = !!s[r.key]; else input.value = String(s[r.key]);
  }
  const snd = root.querySelector('[data-row="sound"]');
  if (snd) { snd.classList.toggle('disabled', !s.notify && !feeds.some(f => f.notify)); }
}
paint();

root.addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k) return;
  const r = rows.find(x => x.key === k); if (!r) return;
  let v = r.type === 'bool' ? e.target.checked : r.num ? Number(e.target.value) : e.target.value;
  if (k === 'indicator' && v) {
    const ok = await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    if (!ok) { e.target.checked = false; toast('“Show when a site has a feed” needs access to all sites.', 4000); return; }
  }
  s[k] = v;
  await api('setSettings', { [k]: v });
  if (k === 'notify') renderFeeds();
  paint();
});

// ---------------------------------------------------------------- search & nav
$('q').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  let any = false;
  for (const sec of document.querySelectorAll('section.settings')) {
    const items = [...sec.querySelectorAll('.row, .frow, .rule')];
    let n = 0;
    for (const row of items) {
      const hit = !q || row.textContent.toLowerCase().includes(q) || [...row.querySelectorAll('input,select')].some(i => String(i.value).toLowerCase().includes(q)) || sec.querySelector('.sec-title').textContent.toLowerCase().includes(q);
      row.hidden = !hit; if (hit) n++;
    }
    sec.hidden = !!q && !n; any ||= n > 0 || !q;
  }
  $('noMatch').hidden = any;
});
const navs = [...document.querySelectorAll('[data-sec]')];
const io = new IntersectionObserver(es => {
  for (const en of es) if (en.isIntersecting) for (const n of navs) n.classList.toggle('on', n.dataset.sec === en.target.id);
}, { rootMargin: '-60px 0px -70% 0px' });
for (const sec of document.querySelectorAll('section.settings')) io.observe(sec);

onEvent(m => { if (m.changed) loadFeeds(); });
await loadFeeds();
renderRules();
paint();
if (location.hash) document.querySelector(location.hash)?.scrollIntoView();
globalThis.rrOptionsReady = true;
