import { hydrateIcons, icon, toast, initPageChrome } from './icons.js';
import { api, onEvent, requestAccess, timeAgo, esc, favicon, wireImages, download } from './api.js';
import { sanitize } from './sanitize.js';
import { fetchArticle } from './extract.js';
import { normalizeInput, googleNewsFeed, knownFeeds } from '../lib/discover.js';
import { BROWSER, BROWSER_NAME, CAN_TTS } from '../lib/platform.js';

hydrateIcons();
initPageChrome();
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const store = { get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const PAGE = 50;
let settings = await api('settings');
const S = {
  nav: 'all',                 // all | starred | highlighted | feed | folder
  feedId: '', folder: '',
  filter: params.get('view') === 'all' ? 'all' : params.get('view') === 'unread' ? 'unread' : store.get('filter', 'unread'),
  q: '', sort: settings.sort || 'newest',
  items: [], total: 0, sel: null, feeds: [], folders: [], counts: { unread: 0, perFeed: {}, starred: 0 },
  closed: new Set(store.get('closedFolders', [])),
  readThisSession: new Set(), // posts read while browsing "Unread" stay in the list until it reloads
};
let listGen = 0;

// ---------------------------------------------------------------- sidebar
const feedName = f => f.customTitle || f.title || f.url;
function feedRow(f) {
  const n = S.counts.perFeed[f.id] || 0;
  const on = S.nav === 'feed' && S.feedId === f.id;
  const warn = f.error ? `<span class="warn" title="${esc(f.needsAccess ? 'Needs permission to read this site' : f.error)}">${icon('warn')}</span>` : '';
  return `<button class="nav-item${on ? ' on' : ''}${n ? ' unread' : ''}" data-feed="${esc(f.id)}" draggable="true" title="${esc(feedName(f))}">${favicon({ title: feedName(f), siteUrl: f.siteUrl, url: f.url })}<span class="name">${esc(feedName(f))}</span>${warn}<span class="cnt">${n || ''}</span></button>`;
}
function renderNav() {
  const el = $('feedNav');
  const loose = S.feeds.filter(f => !f.folder || !S.folders.includes(f.folder));
  let html = '';
  for (const name of S.folders) {
    const kids = S.feeds.filter(f => f.folder === name);
    const n = kids.reduce((a, f) => a + (S.counts.perFeed[f.id] || 0), 0);
    const on = S.nav === 'folder' && S.folder === name;
    html += `<div class="folder${S.closed.has(name) ? ' closed' : ''}" data-folder="${esc(name)}">
      <button class="nav-item${on ? ' on' : ''}" data-folder-btn="${esc(name)}" draggable="true"><span class="tw" data-tw>${icon('chevron')}</span>${icon('folder')}<span class="name">${esc(name)}</span><span class="cnt">${n || ''}</span></button>
      <div class="kids">${kids.map(feedRow).join('')}</div></div>`;
  }
  html += loose.map(feedRow).join('');
  if (!S.feeds.length) html += `<div class="hint">Sites you follow appear here.</div>`;
  el.innerHTML = html;
  wireImages(el);
  for (const b of document.querySelectorAll('.sidebar > [data-nav]')) b.classList.toggle('on', S.nav === b.dataset.nav);
  $('cntAll').textContent = S.counts.unread || '';
  $('cntStar').textContent = S.counts.starred || '';
}

async function loadMeta() {
  const [{ feeds, folders }, counts, rules] = await Promise.all([api('feeds'), api('counts'), api('rules')]);
  Object.assign(S, { feeds, folders, counts });
  $('navHl').hidden = !rules.some(r => r.action === 'highlight' && r.enabled !== false);
  renderNav();
  renderHead();
}

// ---------------------------------------------------------------- list
function viewQuery(extra = {}) {
  const view = S.nav === 'starred' ? 'starred' : S.nav === 'highlighted' ? 'highlighted' : S.filter;
  return { view, feedId: S.nav === 'feed' ? S.feedId : '', folder: S.nav === 'folder' ? S.folder : '', q: S.q, sort: S.sort, ...extra };
}
function currentTitle() {
  if (S.nav === 'starred') return 'Starred';
  if (S.nav === 'highlighted') return 'Highlighted';
  if (S.nav === 'folder') return S.folder;
  if (S.nav === 'feed') { const f = S.feeds.find(x => x.id === S.feedId); return f ? feedName(f) : 'Feed'; }
  return 'All feeds';
}
function renderHead() {
  $('viewTitle').textContent = currentTitle();
  document.title = `${currentTitle()} · ReadRSS`;
  const filterable = S.nav !== 'starred' && S.nav !== 'highlighted';
  $('filter').hidden = !filterable;
  for (const b of $('filter').children) b.classList.toggle('on', b.dataset.v === S.filter);
  $('viewCount').textContent = S.total ? `${S.total}` : '';
  $('scopeMenuBtn').hidden = !(S.nav === 'feed' || S.nav === 'folder');
  $('scopeMenuBtn').title = S.nav === 'folder' ? 'Folder options' : 'Feed options';
  // Feed banner: errors and "needs access" with a fix button.
  const f = S.nav === 'feed' && S.feeds.find(x => x.id === S.feedId);
  const ban = $('feedBanner');
  if (f && f.error) {
    ban.hidden = false; ban.className = 'banner err';
    ban.innerHTML = f.needsAccess
      ? `<span class="grow">ReadRSS needs permission to read <b>${esc(hostOf(f.url))}</b> to check this feed.</span><button class="btn primary" id="grant">Allow</button>`
      : `<span class="grow">${esc(f.error)}</span><button class="btn" id="retryFeed">Try again</button>`;
    $('grant')?.addEventListener('click', async () => { if (await requestAccess([f.url])) { await api('refresh', { onlyIds: [f.id] }); reloadAll(); } });
    $('retryFeed')?.addEventListener('click', async () => { $('retryFeed').disabled = true; await api('refresh', { onlyIds: [f.id] }); reloadAll(); });
  } else ban.hidden = true;
}
const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

function itemHTML(i) {
  const sel = S.sel === i.id;
  const thumb = settings.images && i.image && settings.density !== 'compact' ? `<span class="thumb"><img src="${esc(i.image)}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>` : '';
  const flags = `${i.starred ? `<span class="flag" title="Starred">${icon('starFill')}</span>` : ''}${i.note ? `<span class="flag" title="Has a note">${icon('note')}</span>` : ''}`;
  return `<a class="it${i.read ? ' read' : ''}${sel ? ' sel' : ''}${i.highlight ? ' hl' : ''}" role="listitem" href="${esc(i.link || '#')}" data-id="${esc(i.id)}" tabindex="0">
    <span class="t">
      <span class="meta">${favicon({ title: i.feedTitle, siteUrl: i.siteUrl || i.link })}<span class="feed">${esc(i.feedTitle)}</span>${flags}<span class="when" title="${esc(new Date(i.date).toLocaleString())}">${timeAgo(i.date)}</span></span>
      <span class="title">${esc(i.title)}</span>
      ${i.summary && settings.density !== 'compact' ? `<span class="sum">${esc(i.summary)}</span>` : ''}
      <span class="when2">${timeAgo(i.date)}</span>
    </span>${thumb}</a>`;
}

function renderList() {
  const el = $('items');
  el.classList.toggle('compact', settings.density === 'compact');
  el.innerHTML = S.items.map(itemHTML).join('');
  wireImages(el);
  for (const img of el.querySelectorAll('.thumb img')) img.addEventListener('error', () => img.closest('.thumb').remove());
  const empty = $('empty');
  empty.hidden = S.items.length > 0;
  if (!S.items.length) {
    if (!S.feeds.length) empty.innerHTML = `<div class="ill">${icon('rss')}</div><p><b>Follow your favourite sites</b></p><p>Open a site and click the ReadRSS button in the toolbar, or add one here.</p><button class="btn primary" id="emptyAdd">Follow a site</button>`;
    else if (S.q) empty.innerHTML = `<div class="ill">${icon('search')}</div><p><b>No posts match “${esc(S.q)}”</b></p>`;
    else if (S.nav === 'starred') empty.innerHTML = `<div class="ill">${icon('star')}</div><p><b>No starred posts</b></p><p>Star a post to keep it here. Starred posts are never removed.</p>`;
    else if (S.filter === 'unread' && S.nav !== 'highlighted') empty.innerHTML = `<div class="ill">${icon('check')}</div><p><b>You’re all caught up</b></p><p id="lastChk"></p><button class="btn" id="showAll">Show all posts</button>`;
    else empty.innerHTML = `<div class="ill">${icon('inbox')}</div><p><b>No posts yet</b></p>`;
    $('emptyAdd')?.addEventListener('click', () => openAdd());
    $('showAll')?.addEventListener('click', () => setFilter('all'));
    api('lastRefresh').then(t => { if ($('lastChk') && t) $('lastChk').textContent = `Last checked ${timeAgo(t)}.`; });
  }
  renderHead();
}

async function loadList({ keepSel = true } = {}) {
  const gen = ++listGen;
  const r = await api('list', viewQuery({ limit: Math.max(PAGE, keepSel ? S.items.length : 0) }));
  if (gen !== listGen) return;
  // In "Unread", keep posts you just read (dimmed) so the list doesn't jump under you.
  if (S.filter === 'unread' && keepSel && S.readThisSession.size) {
    const have = new Set(r.items.map(i => i.id));
    const kept = S.items.filter(i => S.readThisSession.has(i.id) && !have.has(i.id));
    r.items = [...r.items, ...kept].sort((a, b) => S.sort === 'oldest' ? a.date - b.date : b.date - a.date);
  }
  S.items = r.items; S.total = r.total;
  if (!keepSel) S.sel = null;
  renderList();
}
async function loadMore() {
  if (S.items.length >= S.total || $('loadingMore').hidden === false) return;
  $('loadingMore').hidden = false;
  const gen = listGen;
  const r = await api('list', viewQuery({ offset: S.items.length, limit: PAGE }));
  $('loadingMore').hidden = true;
  if (gen !== listGen) return;
  const have = new Set(S.items.map(i => i.id));
  S.items.push(...r.items.filter(i => !have.has(i.id)));
  S.total = r.total;
  renderList();
}
$('items').addEventListener('scroll', e => { const el = e.target; if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) loadMore(); }, { passive: true });

async function reloadAll() { await loadMeta(); await loadList(); }

function go(nav, { feedId = '', folder = '' } = {}) {
  Object.assign(S, { nav, feedId, folder });
  S.readThisSession.clear();
  closeArticle();
  renderNav();
  $('items').scrollTop = 0;
  loadList({ keepSel: false });
}
function setFilter(v) {
  S.filter = v; store.set('filter', v);
  S.readThisSession.clear();
  loadList({ keepSel: false });
}
$('filter').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setFilter(b.dataset.v); });
document.querySelector('.sidebar').addEventListener('click', e => {
  const top = e.target.closest('[data-nav]');
  if (top) return go(top.dataset.nav);
  if (e.target.closest('[data-tw]')) {
    const name = e.target.closest('[data-folder]').dataset.folder;
    S.closed.has(name) ? S.closed.delete(name) : S.closed.add(name);
    store.set('closedFolders', [...S.closed]);
    return renderNav();
  }
  const fb = e.target.closest('[data-folder-btn]');
  if (fb) return go('folder', { folder: fb.dataset.folderBtn });
  const f = e.target.closest('[data-feed]');
  if (f) return go('feed', { feedId: f.dataset.feed });
});

// ---------------------------------------------------------------- feed & folder menus
const menuEl = $('feedMenu');
function openMenu(menu, x, y) {
  closeMenus();
  menu.classList.add('open');
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.min(x, innerWidth - r.width - 8)}px`;
  menu.style.top = `${Math.min(y, innerHeight - r.height - 8)}px`;
  menu.querySelector('button')?.focus();
}
function closeMenus() { for (const m of document.querySelectorAll('.menu.open')) m.classList.remove('open'); }
addEventListener('click', e => { if (e.target.isConnected && !e.target.closest('.menu') && !e.target.closest('#listMenuBtn,#scopeMenuBtn')) closeMenus(); });
addEventListener('blur', closeMenus);

function feedMenu(f, x, y) {
  const notifyOn = f.notify === true || (f.notify !== false && settings.notify);
  const canNotify = !!chrome.notifications;
  menuEl.innerHTML = `
    <button class="item" data-a="read">${icon('doneAll')}Mark all as read</button>
    <button class="item" data-a="refresh">${icon('refresh')}Check now</button>
    <button class="item" data-a="rename">${icon('edit')}Rename</button>
    <button class="item" data-a="move">${icon('folder')}Move to folder…</button>
    ${canNotify ? `<button class="item" data-a="notify">${icon(notifyOn ? 'bellOff' : 'bell')}${notifyOn ? 'Turn off notifications' : 'Notify me of new posts'}</button>` : ''}
    <div class="sep"></div>
    ${f.siteUrl ? `<button class="item" data-a="site">${icon('external')}Open site</button>` : ''}
    <button class="item" data-a="copy">${icon('link')}Copy feed address</button>
    <div class="sep"></div>
    <button class="item danger" data-a="unfollow">${icon('trash')}Unfollow</button>`;
  menuEl.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    closeMenus();
    if (a === 'read') { await api('markAllRead', { feedId: f.id }); S.readThisSession.clear(); reloadAll(); }
    if (a === 'refresh') { const t = toast('Checking…', 0); await api('refresh', { onlyIds: [f.id] }); t.remove(); reloadAll(); }
    if (a === 'rename') { const v = prompt('Feed name', feedName(f)); if (v != null) { await api('updateFeed', f.id, { customTitle: v.trim() === f.title ? '' : v.trim() }); reloadAll(); } }
    if (a === 'move') {
      menuEl.innerHTML = `<button class="item" data-to="">${icon(f.folder ? 'x' : 'check')}No folder</button>${S.folders.map(n => `<button class="item" data-to="${esc(n)}">${icon(f.folder === n ? 'check' : 'folder')}${esc(n)}</button>`).join('')}<div class="sep"></div><button class="item" data-new="1">${icon('folderAdd')}New folder…</button>`;
      menuEl.onclick = async ev => {
        const b = ev.target.closest('[data-to],[data-new]'); if (!b) return;
        closeMenus();
        let to = b.dataset.to ?? '';
        if (b.dataset.new) { to = (prompt('New folder name') || '').trim(); if (!to) return; await api('addFolder', to); }
        await api('updateFeed', f.id, { folder: to });
        reloadAll();
      };
      openMenu(menuEl, x, y);
      return;
    }
    if (a === 'notify') { await api('updateFeed', f.id, { notify: !notifyOn }); toast(!notifyOn ? `You’ll be notified of new posts from ${feedName(f)}` : 'Notifications off for this feed'); loadMeta(); }
    if (a === 'site') chrome.tabs.create({ url: f.siteUrl });
    if (a === 'copy') { await navigator.clipboard.writeText(f.url); toast('Feed address copied'); }
    if (a === 'unfollow') {
      if (!confirm(`Unfollow ${feedName(f)}? Its posts, including starred ones, will be removed.`)) return;
      await api('unsubscribe', f.id);
      if (S.feedId === f.id) go('all'); else reloadAll();
      toast(`Unfollowed ${feedName(f)}`);
    }
  };
  openMenu(menuEl, x, y);
}
function folderMenu(name, x, y) {
  menuEl.innerHTML = `
    <button class="item" data-a="read">${icon('doneAll')}Mark all as read</button>
    <button class="item" data-a="rename">${icon('edit')}Rename folder</button>
    <div class="sep"></div>
    <button class="item danger" data-a="delete">${icon('trash')}Delete folder</button>`;
  menuEl.onclick = async e => {
    const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
    closeMenus();
    if (a === 'read') { await api('markAllRead', { folder: name }); reloadAll(); }
    if (a === 'rename') { const v = prompt('Folder name', name); if (v && v.trim() !== name) { await api('renameFolder', name, v.trim()); if (S.folder === name) S.folder = v.trim(); reloadAll(); } }
    if (a === 'delete') {
      if (!confirm(`Delete the folder “${name}”? The feeds in it are kept and moved out of the folder.`)) return;
      await api('deleteFolder', name); if (S.folder === name) go('all'); else reloadAll();
    }
  };
  openMenu(menuEl, x, y);
}
$('feedNav').addEventListener('contextmenu', e => {
  const f = e.target.closest('[data-feed]'), fo = e.target.closest('[data-folder-btn]');
  if (f) { e.preventDefault(); feedMenu(S.feeds.find(x => x.id === f.dataset.feed), e.clientX, e.clientY); }
  else if (fo) { e.preventDefault(); folderMenu(fo.dataset.folderBtn, e.clientX, e.clientY); }
});
$('newFolder').onclick = async () => {
  const name = prompt('New folder name');
  if (name?.trim()) { await api('addFolder', name.trim()); toast('Folder created. Drag feeds onto it, or right-click a feed → Move to folder.', 5000); loadMeta(); }
};
$('scopeMenuBtn').onclick = e => {
  const r = e.currentTarget.getBoundingClientRect();
  if (S.nav === 'feed') feedMenu(S.feeds.find(x => x.id === S.feedId), r.right - 240, r.bottom + 4);
  else if (S.nav === 'folder') folderMenu(S.folder, r.right - 240, r.bottom + 4);
};
// The list header "⋮" acts on the current feed/folder when one is selected.
$('listMenuBtn').onclick = e => {
  const r = e.currentTarget.getBoundingClientRect();
  $('densityLabel').textContent = settings.density === 'compact' ? 'Comfortable list' : 'Compact list';
  $('sortLabel').textContent = S.sort === 'oldest' ? 'Newest first' : 'Oldest first';
  if ($('listMenu').classList.contains('open')) return closeMenus();
  openMenu($('listMenu'), r.right - 280, r.bottom + 4);
};
$('listMenu').addEventListener('click', async e => {
  const m = e.target.closest('[data-m]')?.dataset.m; if (!m) return;
  closeMenus();
  if (m === 'markOlder') { const n = await api('markAllRead', { ...viewQuery(), before: Date.now() - 86400e3 }); toast(`${n} post${n === 1 ? '' : 's'} marked as read`); reloadAll(); }
  if (m === 'density') { settings.density = settings.density === 'compact' ? 'comfortable' : 'compact'; await api('setSettings', { density: settings.density }); renderList(); }
  if (m === 'sort') { S.sort = S.sort === 'oldest' ? 'newest' : 'oldest'; settings.sort = S.sort; await api('setSettings', { sort: S.sort }); loadList({ keepSel: false }); }
  if (m === 'csv') exportCSV();
  if (m === 'manage') location.href = 'options.html#feeds';
});

// Drag feeds onto folders / between feeds to reorder; drag a feed to the empty area to remove it from its folder.
let dragId = null;
$('feedNav').addEventListener('dragstart', e => {
  const f = e.target.closest('[data-feed]'); if (!f) return e.preventDefault();
  dragId = f.dataset.feed; f.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', dragId);
});
$('feedNav').addEventListener('dragend', () => { dragId = null; for (const x of document.querySelectorAll('.dragging,.drop-into,.drop-before')) x.classList.remove('dragging', 'drop-into', 'drop-before'); });
$('feedNav').addEventListener('dragover', e => {
  if (!dragId) return;
  e.preventDefault();
  for (const x of document.querySelectorAll('.drop-into,.drop-before')) x.classList.remove('drop-into', 'drop-before');
  const folder = e.target.closest('[data-folder-btn]')?.parentElement;
  const feed = e.target.closest('[data-feed]');
  if (folder) folder.classList.add('drop-into');
  else if (feed && feed.dataset.feed !== dragId) feed.classList.add('drop-before');
});
$('feedNav').addEventListener('drop', async e => {
  if (!dragId) return;
  e.preventDefault();
  const id = dragId;
  const folderBtn = e.target.closest('[data-folder-btn]');
  const before = e.target.closest('[data-feed]');
  if (folderBtn) await api('updateFeed', id, { folder: folderBtn.dataset.folderBtn });
  else if (before && before.dataset.feed !== id) {
    const target = S.feeds.find(f => f.id === before.dataset.feed);
    const ids = S.feeds.map(f => f.id).filter(x => x !== id);
    ids.splice(ids.indexOf(target.id), 0, id);
    await api('updateFeed', id, { folder: target.folder || '' });
    await api('reorderFeeds', ids);
  } else await api('updateFeed', id, { folder: '' });
  loadMeta();
});

// ---------------------------------------------------------------- list interactions
$('items').addEventListener('click', e => {
  const a = e.target.closest('.it'); if (!a) return;
  if (e.ctrlKey || e.metaKey || e.button === 1) { markRead(a.dataset.id, 1); return; } // let the browser open it in a tab
  e.preventDefault();
  openItem(a.dataset.id);
});
$('items').addEventListener('auxclick', e => { const a = e.target.closest('.it'); if (a && e.button === 1) markRead(a.dataset.id, 1); });

async function markRead(id, read) {
  const it = S.items.find(i => i.id === id);
  if (it && it.read === read) return;
  if (it) it.read = read;
  if (read) S.readThisSession.add(id);
  await api('setItems', [id], { read });
  const row = $('items').querySelector(`[data-id="${CSS.escape(id)}"]`);
  row?.classList.toggle('read', !!read);
  loadMeta();
}

// ---------------------------------------------------------------- article
let current = null;
let speaking = false;
function closeArticle() {
  current = null; S.sel = null;
  stopSpeaking();
  $('article').hidden = true; $('placeholder').hidden = false;
  $('panes').classList.remove('reading');
  for (const x of $('items').querySelectorAll('.it.sel')) x.classList.remove('sel');
}
async function openItem(id, { scroll = true } = {}) {
  const item = await api('item', id);
  if (!item) return;
  stopSpeaking();
  current = item; S.sel = id;
  for (const x of $('items').querySelectorAll('.it.sel')) x.classList.remove('sel');
  const row = $('items').querySelector(`[data-id="${CSS.escape(id)}"]`);
  row?.classList.add('sel');
  if (scroll) row?.scrollIntoView({ block: 'nearest' });
  $('article').hidden = false; $('placeholder').hidden = true;
  $('panes').classList.add('reading');
  renderArticle();
  $('article').scrollTop = 0;
  if (!item.read) { item.read = 1; markRead(id, 1); }
}
function renderArticle({ fullHTML = null, fullBase = null } = {}) {
  const i = current; if (!i) return;
  $('aStar').innerHTML = icon(i.starred ? 'starFill' : 'star');
  $('aStar').classList.toggle('on', !!i.starred);
  $('aStar').title = i.starred ? 'Unstar (S)' : 'Star (S)';
  $('aRead').innerHTML = icon(i.read ? 'dot' : 'check');
  $('aRead').title = i.read ? 'Mark as unread (M)' : 'Mark as read (M)';
  $('aRead').setAttribute('aria-label', i.read ? 'Mark as unread' : 'Mark as read');
  $('aNote').classList.toggle('on', !!i.note);
  $('aListen').hidden = !CAN_TTS;
  $('aFull').hidden = !i.link;
  $('aOpen').hidden = !i.link;
  if (i.link) $('aOpen').href = i.link;
  const base = fullBase || i.link || i.siteUrl || i.feedUrl;
  const body = sanitize(fullHTML ?? (i.content || i.summary || ''), base, { images: settings.images });
  const textLen = (body.textContent || '').trim().length;
  const hasImg = !!body.querySelector('img');
  const lead = settings.images && i.image && !hasImg && !fullHTML ? `<div class="lead-img"><img src="${esc(i.image)}" alt="" referrerpolicy="no-referrer"></div>` : '';
  const encl = (i.enclosures || []).filter(e => /^(audio|video)\//.test(e.type) && /^https?:/.test(e.url));
  $('post').innerHTML = `
    <div class="pmeta">${favicon({ title: i.feedTitle, siteUrl: i.siteUrl || i.link })}<a href="#" data-feedlink="${esc(i.feedId)}">${esc(i.feedTitle)}</a>${i.author ? `<span>·</span><span>${esc(i.author)}</span>` : ''}<span>·</span><time title="${esc(new Date(i.date).toLocaleString())}">${new Date(i.date).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' })}</time></div>
    <h1 class="ptitle">${i.link ? `<a href="${esc(i.link)}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a>` : esc(i.title)}</h1>
    <div class="note" id="noteBox" ${i.note ? '' : 'hidden'}><textarea id="noteText" placeholder="Write a note about this post…" aria-label="Note">${esc(i.note || '')}</textarea><small>Notes are saved automatically and kept even when old posts are cleaned up.</small></div>
    ${lead}
    ${encl.length ? `<div class="encl">${encl.map(e => e.type.startsWith('audio') ? `<audio controls preload="none" src="${esc(e.url)}"></audio>` : `<video controls preload="none" src="${esc(e.url)}"></video>`).join('')}</div>` : ''}
    <div class="pbody" id="pbody"></div>
    ${!fullHTML && i.link && textLen < 600 ? `<div class="fullnote"><span class="grow">This feed only shares a summary.</span><button class="btn" id="loadFull">Load full article</button></div>` : ''}
    ${fullHTML ? `<div class="fullnote"><span class="grow">Full article loaded from ${esc(hostOf(fullBase))}.</span><button class="btn ghost" id="showFeed">Show the feed’s version</button></div>` : ''}`;
  $('pbody').appendChild(body);
  wireImages($('post'));
  // Images that fail to load would leave empty boxes (width/height attributes): drop them.
  for (const img of $('post').querySelectorAll('.pbody img, .lead-img img')) img.addEventListener('error', () => (img.closest('.lead-img') || img).remove());
  $('loadFull')?.addEventListener('click', loadFull);
  $('showFeed')?.addEventListener('click', () => renderArticle());
  $('pbody').addEventListener('click', e => {
    const ph = e.target.closest('.img-off'); if (!ph) return;
    const img = document.createElement('img'); img.src = ph.dataset.src; img.referrerPolicy = 'no-referrer'; img.alt = '';
    ph.replaceWith(img);
  });
  $('post').querySelector('[data-feedlink]')?.addEventListener('click', e => { e.preventDefault(); go('feed', { feedId: i.feedId }); });
  let t;
  $('noteText').addEventListener('input', e => {
    clearTimeout(t);
    const v = e.target.value;
    t = setTimeout(async () => { current.note = v; await api('setItems', [current.id], { note: v }); const it = S.items.find(x => x.id === current.id); if (it) it.note = v; $('aNote').classList.toggle('on', !!v); }, 400);
  });
}

async function loadFull() {
  const i = current; if (!i?.link) return;
  const btn = $('loadFull') || $('aFull');
  const ok = await requestAccess([i.link]);
  if (!ok) { toast(`ReadRSS needs permission to read ${hostOf(i.link)} to load the article.`, 4000); return; }
  btn.disabled = true;
  const t = toast('Loading the full article…', 0);
  try {
    const r = await fetchArticle(i.link);
    if (current?.id === i.id) renderArticle({ fullHTML: r.html, fullBase: r.base });
  } catch (e) { toast(e.message, 4000); } finally { t.remove(); if (btn.isConnected) btn.disabled = false; }
}

$('back').onclick = () => closeArticle();
$('aStar').onclick = async () => {
  if (!current) return;
  current.starred = current.starred ? 0 : 1;
  await api('setItems', [current.id], { starred: current.starred });
  const it = S.items.find(x => x.id === current.id); if (it) it.starred = current.starred;
  renderArticle(); renderList(); loadMeta();
};
$('aRead').onclick = async () => {
  if (!current) return;
  current.read = current.read ? 0 : 1;
  if (!current.read) S.readThisSession.delete(current.id);
  await markRead(current.id, current.read);
  renderArticle();
};
$('aNote').onclick = () => { const b = $('noteBox'); if (!b) return; b.hidden = false; $('noteText').focus(); };
$('aFull').onclick = loadFull;
$('aOpen').addEventListener('click', () => current && markRead(current.id, 1));

// Listen: on-device text to speech, in sentence-sized chunks (long utterances get cut off).
function stopSpeaking() { if (CAN_TTS) speechSynthesis.cancel(); speaking = false; $('aListen').innerHTML = icon('speaker'); $('aListen').title = 'Listen'; $('aListen').classList.remove('on'); }
$('aListen').onclick = () => {
  if (!CAN_TTS || !current) return;
  if (speaking) return stopSpeaking();
  const text = `${current.title}. ${$('pbody').innerText}`;
  const chunks = text.replace(/\s+/g, ' ').match(/[^.!?]{1,220}[.!?]*\s*|.{1,220}/g) || [];
  speaking = true;
  $('aListen').innerHTML = icon('stop'); $('aListen').title = 'Stop listening'; $('aListen').classList.add('on');
  const lang = document.documentElement.lang;
  chunks.forEach((c, n) => {
    const u = new SpeechSynthesisUtterance(c);
    u.lang = navigator.language || lang;
    if (n === chunks.length - 1) u.onend = () => stopSpeaking();
    speechSynthesis.speak(u);
  });
};

// ---------------------------------------------------------------- add feed dialog
const dlg = $('addDlg');
function openAdd(prefill = '', { autoFind = false } = {}) {
  $('addFolder').innerHTML = `<option value="">No folder</option>${S.folders.map(f => `<option${S.nav === 'folder' && S.folder === f ? ' selected' : ''}>${esc(f)}</option>`).join('')}`;
  $('addInput').value = prefill;
  $('addResults').innerHTML = ''; $('addErr').hidden = true;
  if (!dlg.open) dlg.showModal();
  $('addInput').focus();
  if (autoFind && prefill) find();
}
$('addBtn').onclick = () => openAdd();
$('addClose').onclick = () => dlg.close();
dlg.addEventListener('close', () => reloadAll());

function showCandidates(list) {
  const followed = new Map(S.feeds.map(f => [f.url, f]));
  $('addResults').innerHTML = list.map(c => {
    const f = followed.get(c.url);
    return `<div class="cand"><span class="ri">${icon(c.url.includes('news.google.com') ? 'news' : 'rss')}</span>
      <span class="t"><b>${esc(c.title || hostOf(c.url))}</b><small>${esc(c.url.replace(/^https?:\/\//, ''))}</small></span>
      ${f ? `<span class="ok">${icon('check')}Following</span>` : `<button class="btn primary" type="button" data-follow="${esc(c.url)}" data-title="${esc(c.title || '')}">Follow</button>`}</div>`;
  }).join('');
}
async function find() {
  const text = $('addInput').value.trim();
  $('addErr').hidden = true; $('addResults').innerHTML = '';
  if (!text) return;
  const url = normalizeInput(text);
  if (!url) {
    // Keywords: offer a Google News search feed.
    showCandidates([googleNewsFeed(text)]);
    return;
  }
  // Known sites can be offered without fetching anything.
  const known = knownFeeds(url);
  showCandidates(known.length ? [...known, { url, title: 'This address', type: '' }] : [{ url, title: hostOf(url), type: '' }]);
  // Fetching the page to look for feeds needs access to that site: that happens when you click Follow.
}
$('addForm').addEventListener('submit', e => { e.preventDefault(); find(); });
$('addResults').addEventListener('click', async e => {
  const b = e.target.closest('[data-follow]'); if (!b) return;
  const url = b.dataset.follow;
  const ok = await requestAccess([url]);
  if (!ok) { $('addErr').textContent = `ReadRSS needs permission to read ${hostOf(url)} to follow it.`; $('addErr').hidden = false; return; }
  b.disabled = true; b.textContent = 'Following…';
  try {
    const r = await api('subscribe', url, { folder: $('addFolder').value });
    b.outerHTML = `<span class="ok">${icon('check')}Following</span>`;
    toast(r.existed ? `You already follow ${feedName(r.feed)}` : `Following ${feedName(r.feed)}`);
    await loadMeta();
  } catch (err) {
    b.disabled = false; b.textContent = 'Follow';
    if (err.name === 'CandidatesError') {
      showCandidates(err.candidates);
      $('addErr').textContent = err.candidates.length > 1 ? 'This page offers several feeds. Pick one:' : 'This page’s feed:';
      $('addErr').className = 'muted small'; $('addErr').hidden = false;
    } else { $('addErr').className = 'err small'; $('addErr').textContent = err.message; $('addErr').hidden = false; }
  }
});

// ---------------------------------------------------------------- CSV export
async function exportCSV() {
  const r = await api('list', viewQuery({ limit: 100000, full: false }));
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Title', 'Link', 'Feed', 'Author', 'Published', 'Read', 'Starred', 'Note', 'Summary']]
    .concat(r.items.map(i => [i.title, i.link, i.feedTitle, i.author, new Date(i.date).toISOString(), i.read ? 'yes' : 'no', i.starred ? 'yes' : 'no', i.note, i.summary]));
  download(`readrss-${currentTitle().toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv');
  toast(`Exported ${r.items.length} post${r.items.length === 1 ? '' : 's'}`);
}

// ---------------------------------------------------------------- toolbar, search, keys
$('refresh').onclick = async () => {
  $('refresh').classList.add('spin');
  const r = await api('refresh', { force: true }).catch(() => null);
  $('refresh').classList.remove('spin');
  if (r) toast(r.fresh ? `${r.fresh} new post${r.fresh === 1 ? '' : 's'}` : 'No new posts');
};
$('markAll').onclick = async () => {
  const q = viewQuery();
  const n = await api('markAllRead', q);
  S.readThisSession.clear();
  await reloadAll();
  toast(`${n} post${n === 1 ? '' : 's'} marked as read`);
};
let qTimer;
$('q').addEventListener('input', e => { clearTimeout(qTimer); qTimer = setTimeout(() => { S.q = e.target.value.trim(); loadList({ keepSel: false }); }, 200); });
$('navKeys').onclick = () => $('keysDlg').showModal();
$('keysClose').onclick = () => $('keysDlg').close();
$('keysBrowser').textContent = BROWSER === 'safari' ? 'Press Alt+Shift+R anywhere to show unread posts.' : `Press Alt+Shift+R anywhere to show unread posts. You can change it in ${BROWSER_NAME}’s extension shortcuts.`;

function step(d) {
  const ids = S.items.map(i => i.id);
  let n = S.sel ? ids.indexOf(S.sel) + d : d > 0 ? 0 : ids.length - 1;
  n = Math.max(0, Math.min(ids.length - 1, n));
  if (ids[n]) openItem(ids[n]);
  if (n >= ids.length - 5) loadMore();
}
addEventListener('keydown', e => {
  if (e.target.closest('input,textarea,select,[contenteditable]') || document.querySelector('dialog[open]')) {
    if (e.key === 'Escape' && e.target.id === 'q') { e.target.blur(); }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key;
  if (k === 'j' || k === 'ArrowDown' && S.sel) { e.preventDefault(); step(1); }
  else if (k === 'k' || k === 'ArrowUp' && S.sel) { e.preventDefault(); step(-1); }
  else if ((k === 'o' || k === 'Enter') && current?.link) { chrome.tabs.create({ url: current.link }); }
  else if (k === 'v' && current?.link) { chrome.tabs.create({ url: current.link, active: false }); }
  else if (k === 's' && current) $('aStar').click();
  else if (k === 'm' && current) $('aRead').click();
  else if (k === 'f' && current) loadFull();
  else if (k === 'n' && current) { e.preventDefault(); $('aNote').click(); }
  else if (k === 'A' && e.shiftKey) $('markAll').click();
  else if (k === 'r') $('refresh').click();
  else if (k === 'u') setFilter(S.filter === 'unread' ? 'all' : 'unread');
  else if (k === '/') { e.preventDefault(); $('q').focus(); }
  else if (k === '?') $('keysDlg').showModal();
  else if (k === 'Escape') { closeMenus(); closeArticle(); }
});

onEvent(m => {
  if ('refreshing' in m) $('refresh').classList.toggle('spin', m.refreshing);
  if (m.changed) { loadMeta(); if (!dlg.open) loadList(); }
});
chrome.storage.onChanged.addListener(async (c, area) => {
  if (area === 'sync' && (c.images || c.density)) { settings = await api('settings'); renderList(); if (current) renderArticle(); }
});

// ---------------------------------------------------------------- start
await loadMeta();
await loadList({ keepSel: false });
if (await api('isRefreshing')) $('refresh').classList.add('spin');
if (params.get('item')) openItem(params.get('item'));
if (params.get('add') != null) openAdd(params.get('add'), { autoFind: true });
if (params.get('follow')) {
  const target = params.get('follow');
  const tabId = +params.get('tab');
  openAdd(target, { autoFind: true });
  // From the right-click menu: list the feeds that page offers.
  if (tabId) api('discover', tabId).then(r => { if (r.feeds.length) showCandidates(r.feeds); }).catch(() => {});
}
globalThis.rrReader = { S, openItem, go, find, loadList };
globalThis.rrReaderReady = true;
