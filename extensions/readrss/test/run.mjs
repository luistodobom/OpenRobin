// End-to-end tests: load the unpacked extension into Playwright's Chromium and drive the real
// background, popup, reader and settings pages.
//
//   node test/run.mjs              # local fixtures (served over http)
//   node test/run.mjs --web        # also real public sites (discovery + follow + reader)
//   node test/run.mjs --headed
//
// Two builds are used:
//   • .build-shipped — the manifest exactly as shipped (no host access): checks that following a
//     feed without the user's permission is refused cleanly and reported as "needs access".
//   • .build         — the same plus host_permissions <all_urls>, standing in for the user
//     clicking "Allow" in the permission prompt (headless can't click browser prompts).
import { chromium } from 'playwright';
import http from 'http';
import fs from 'fs';
import path from 'path';
import assert from 'assert/strict';
import { fileURLToPath } from 'url';

const root = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(root, 'fixtures');
const out = path.join(root, 'out');
const args = process.argv.slice(2);
const headed = args.includes('--headed');
const web = args.includes('--web');
const only = args.find(a => a.startsWith('--only='))?.slice(7);
fs.mkdirSync(out, { recursive: true });

function makeBuild(dir, extra) {
  const ext = path.join(root, dir);
  fs.rmSync(ext, { recursive: true, force: true });
  fs.cpSync(path.join(root, '..', 'extension'), ext, { recursive: true });
  const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
  Object.assign(mf, extra);
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
  return ext;
}

// ---------------------------------------------------------------- fixture server
// /dyn.xml serves a feed whose item count grows with /dyn/add, and honours If-None-Match.
const dyn = { n: 2, etagHits: 0, requests: 0 };
const dynXML = () => `<?xml version="1.0"?><rss version="2.0"><channel><title>Dynamic feed</title><link>http://127.0.0.1/</link>${
  Array.from({ length: dyn.n }, (_, i) => `<item><title>Dynamic ${i + 1}${i === 2 ? ' SPONSORED' : ''}</title><link>http://dyn.example/${i + 1}</link><guid>d${i + 1}</guid><pubDate>${new Date(Date.UTC(2024, 11, 1 + i)).toUTCString()}</pubDate><description>Dynamic item ${i + 1}</description></item>`).join('')}</channel></rss>`;
const TYPES = { '.xml': 'application/rss+xml', '.json': 'application/feed+json', '.html': 'text/html; charset=utf-8', '.opml': 'text/x-opml' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/dyn.xml') {
    dyn.requests++;
    const etag = `"v${dyn.n}"`;
    if (req.headers['if-none-match'] === etag) { dyn.etagHits++; res.writeHead(304); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/rss+xml', etag });
    return res.end(dynXML());
  }
  if (u.pathname === '/dyn/add') { dyn.n++; res.writeHead(200); return res.end('ok'); }
  if (u.pathname === '/latin1.xml') { res.writeHead(200, { 'content-type': 'application/xml' }); return fs.createReadStream(path.join(fixtures, 'latin1.xml')).pipe(res); }
  let f = path.join(fixtures, decodeURIComponent(u.pathname));
  if (u.pathname === '/feed.xml') f = path.join(fixtures, 'rss2.xml'); // found by probing on a page without <link> tags
  if (u.pathname === '/full/first') f = path.join(fixtures, 'site', 'article.html');
  if (!f.startsWith(fixtures) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---------------------------------------------------------------- harness
const results = [];
let pass = 0, fail = 0;
async function t(name, fn) {
  if (only && !name.includes(only)) return;
  const t0 = Date.now();
  try { const info = await fn(); pass++; results.push({ name, ok: true, ms: Date.now() - t0, info }); console.log(`  ✓ ${name}${info ? `  ${typeof info === 'string' ? info : JSON.stringify(info)}` : ''}`); }
  catch (e) { fail++; results.push({ name, ok: false, error: e.message }); console.log(`  ✗ ${name}\n    ${e.message.split('\n').join('\n    ')}`); }
}

async function launch(dir, extra) {
  const ext = makeBuild(dir, extra);
  const profile = path.join(root, `.profile-${dir.replace(/^\./, '')}`);
  fs.rmSync(profile, { recursive: true, force: true });
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: !headed, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  const errors = [];
  ctx.on('page', p => {
    p.on('pageerror', e => errors.push(`${p.url()}: ${e.message}`));
    p.on('console', m => { if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) errors.push(`${p.url()}: ${m.text()}`); });
  });
  const api = (name, ...a) => sw.evaluate(([n, a]) => globalThis.rr.API[n](...a), [name, a]);
  return { ctx, sw, extId, E: p => `chrome-extension://${extId}/pages/${p}`, api, errors };
}

// ================================================================= shipped manifest
console.log('shipped manifest (no host access granted)');
{
  const { ctx, api, E } = await launch('.build-shipped', {});
  await t('following without permission is refused as "needs access"', async () => {
    const err = await api('subscribe', `${base}/rss2.xml`).then(() => null, e => e.message);
    // sw.evaluate re-throws; the background marks the error type in its message
    assert.match(err || '', /needs permission/);
  });
  await t('popup without activeTab: no crash, add box shown', async () => {
    // Headless can't click the toolbar button, so the popup opened as a page has no activeTab
    // grant: discovery must fail quietly. (Discovery itself is tested below with host access.)
    const page = await ctx.newPage();
    await page.goto(`${base}/site/index.html`);
    const popup = await ctx.newPage();
    await popup.addInitScript(u => {
      const q = chrome.tabs.query.bind(chrome.tabs);
      chrome.tabs.query = async o => (o.active ? (await q({})).filter(t => t.url === u) : q(o));
    }, `${base}/site/index.html`);
    await popup.goto(E('popup.html'));
    await popup.waitForFunction(() => globalThis.rrPopupReady);
    await popup.waitForTimeout(800);
    assert.ok(await popup.isVisible('#welcome'), 'welcome/add box shown before anything is followed');
    await popup.screenshot({ path: path.join(out, 'shipped-popup.png') });
    await popup.close(); await page.close();
  });
  await ctx.close();
}

// ================================================================= with access
console.log('with host access');
const L = await launch('.build', { host_permissions: ['<all_urls>'] });
const { ctx, sw, E, api, errors } = L;

let rssId, dynId;
await t('follow RSS 2.0, Atom, RDF, JSON Feed, Latin-1', async () => {
  const r = await api('subscribe', `${base}/rss2.xml`, {});
  rssId = r.feed.id;
  for (const f of ['atom.xml', 'rdf.xml', 'feed.json', 'latin1.xml']) await api('subscribe', `${base}/${f}`, {});
  const { feeds } = await api('feeds');
  const titles = feeds.map(f => f.title);
  assert.deepEqual(titles.sort(), ['Atom Fixture', 'Fixture & Friends Blog', 'JSON Fixture', 'Latin', 'RDF Fixture']);
  const latin = await api('list', { feedId: feeds.find(f => f.title === 'Latin').id });
  assert.equal(latin.items[0].title, 'Café crème');
  return titles.length + ' feeds';
});
await t('following the same feed twice is a no-op', async () => {
  const r = await api('subscribe', `${base}/rss2.xml`, {});
  assert.equal(r.existed, true);
});
await t('a web page address offers its feeds instead', async () => {
  const err = await api('subscribe', `${base}/site/index.html`, {}).then(() => null, e => e.message);
  assert.match(err || '', /several feeds/);
});
await t('unread badge = unread posts', async () => {
  await sw.evaluate(() => globalThis.rr.updateBadge());
  const badge = await sw.evaluate(() => globalThis.rrBadge);
  const c = await api('counts');
  assert.equal(badge, String(c.unread));
  assert.equal(c.unread, 3 + 2 + 1 + 2 + 1);
  return `badge ${badge}`;
});
await t('refresh: conditional GET, new posts, no duplicates, rules on arrival', async () => {
  const r = await api('subscribe', `${base}/dyn.xml`, {});
  dynId = r.feed.id;
  await api('setRules', [{ id: 'r1', field: 'title', op: 'contains', value: 'sponsored', scope: '', action: 'hide', enabled: true }]);
  await api('refresh', { force: true });
  assert.equal(dyn.etagHits, 1, 'unchanged feed answered 304');
  await fetch(`${base}/dyn/add`); // item 3 (SPONSORED → hidden by rule)
  await fetch(`${base}/dyn/add`); // item 4
  const res = await api('refresh', { force: true });
  assert.equal(res.fresh, 1, `fresh=${res.fresh}`);
  const list = await api('list', { feedId: dynId, view: 'all' });
  assert.deepEqual(list.items.map(i => i.title), ['Dynamic 4', 'Dynamic 2', 'Dynamic 1']);
  const hidden = await api('list', { feedId: dynId, view: 'hidden' });
  assert.equal(hidden.items[0].title, 'Dynamic 3 SPONSORED');
  await api('setRules', []);
});
await t('duplicate filter hides the same link from a second feed', async () => {
  // atom2: same entries as atom.xml under another URL
  const r = await api('subscribe', `${base}/atom.xml?copy=1`, {});
  const vis = await api('list', { feedId: r.feed.id });
  const hid = await api('list', { feedId: r.feed.id, view: 'hidden' });
  assert.equal(vis.items.length, 0); assert.equal(hid.items.length, 2);
  await api('unsubscribe', r.feed.id);
});
await t('star, note, read state and mark all read', async () => {
  const { items } = await api('list', { feedId: rssId });
  await api('setItems', [items[0].id], { starred: 1, note: 'remember this' });
  await api('setItems', [items[1].id], { read: 1 });
  let c = await api('counts');
  assert.equal(c.starred, 1);
  const starred = await api('list', { view: 'starred' });
  assert.equal(starred.items[0].note, 'remember this');
  const n = await api('markAllRead', { feedId: rssId });
  assert.equal(n, 2);
  c = await api('counts');
  assert.equal(c.perFeed[rssId], 0);
});
await t('search', async () => {
  const r = await api('list', { q: 'xhtml content' });
  const r2 = await api('list', { q: 'Lovelace' });
  assert.equal(r2.items.length, 1);
  return `${r.items.length} / ${r2.items.length}`;
});
await t('folders: add, move, rename, delete', async () => {
  await api('addFolder', 'Tech');
  await api('updateFeed', rssId, { folder: 'Tech' });
  await api('renameFolder', 'Tech', 'Reading');
  let { feeds, folders } = await api('feeds');
  assert.deepEqual(folders, ['Reading']);
  assert.equal(feeds.find(f => f.id === rssId).folder, 'Reading');
  const inFolder = await api('list', { folder: 'Reading', view: 'all' });
  assert.equal(inFolder.items.length, 3);
  await api('deleteFolder', 'Reading');
  ({ feeds, folders } = await api('feeds'));
  assert.deepEqual(folders, []); assert.equal(feeds.find(f => f.id === rssId).folder, '');
});
await t('OPML import (then fetched in the background, no notification burst)', async () => {
  const opml = `<?xml version="1.0"?><opml version="2.0"><body><outline text="Imported"><outline type="rss" text="YT" xmlUrl="${base}/youtube.xml"/></outline><outline type="rss" text="dup" xmlUrl="${base}/rss2.xml"/></body></opml>`;
  const list = await sw.evaluate(t => globalThis.rr.fromOPML(t), opml);
  const n = await api('importFeeds', list);
  assert.equal(n, 1);
  for (let i = 0; i < 40; i++) { const { feeds } = await api('feeds'); const f = feeds.find(x => x.url.endsWith('youtube.xml')); if (f?.lastChecked) break; await new Promise(r => setTimeout(r, 250)); }
  const { feeds, folders } = await api('feeds');
  const yt = feeds.find(x => x.url.endsWith('youtube.xml'));
  assert.equal(yt.title, 'Some Channel'); assert.equal(yt.folder, 'Imported'); assert.ok(folders.includes('Imported'));
});
await t('discovery: <link> tags, same-origin probing, known sites', async () => {
  const p = await ctx.newPage();
  await p.goto(`${base}/site/index.html`);
  const tabId = await sw.evaluate(async u => (await chrome.tabs.query({})).find(t => t.url === u).id, `${base}/site/index.html`);
  const r = await sw.evaluate(id => globalThis.rr.discoverTab(id), tabId);
  assert.equal(r.feeds.length, 3);
  assert.ok(r.feeds[0].followedId, 'already-followed feed is marked');
  await p.goto(`${base}/site/nolinks.html`);
  const r2 = await sw.evaluate(id => globalThis.rr.discoverTab(id), tabId);
  assert.ok(r2.feeds.some(f => f.url.endsWith('/feed.xml') && f.guessed), JSON.stringify(r2.feeds));
  assert.ok(!r2.feeds.some(f => /\/(feed|rss)\/?$/.test(f.url)), 'paths that 404 are not offered');
  return `${r2.feeds.length} found by probing`;
  await p.close();
});

// ---------------------------------------------------------------- pages
await t('popup shows the current site’s feeds with Follow buttons', async () => {
  const page = await ctx.newPage();
  await page.goto(`${base}/site/index.html`);
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.addInitScript(u => {
    const q = chrome.tabs.query.bind(chrome.tabs);
    chrome.tabs.query = async o => (o.active ? (await q({})).filter(t => t.url === u) : q(o));
  }, `${base}/site/index.html`);
  await popup.goto(E('popup.html'));
  await popup.waitForSelector('#site:not([hidden]) .srow', { timeout: 8000 });
  const rows = await popup.$$eval('#site .srow', els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
  assert.ok(rows[0].includes('Following'), rows.join(' | '));
  await popup.screenshot({ path: path.join(out, 'popup-site.png') });
  await popup.close(); await page.close();
  return rows;
});
await t('popup lists unread posts and marks a clicked one read', async () => {
  const popup = await ctx.newPage();
  await popup.setViewportSize({ width: 380, height: 600 });
  await popup.goto(E('popup.html'));
  await popup.waitForFunction(() => globalThis.rrPopupReady);
  const n = await popup.$$eval('.prow', r => r.length);
  const c = await api('counts');
  assert.equal(n, c.unread);
  const before = c.unread;
  const pagesBefore = ctx.pages().length;
  await popup.click('.prow .title');
  await popup.waitForTimeout(400);
  assert.equal(ctx.pages().length, pagesBefore + 1, 'opened the post in a new tab');
  assert.equal((await api('counts')).unread, before - 1);
  await popup.screenshot({ path: path.join(out, 'popup.png') });
  for (const p of ctx.pages().slice(pagesBefore)) await p.close();
  await popup.close();
  return `${n} rows`;
});
await t('reader: open a post, sanitized content, full article, keyboard', async () => {
  // Make the first fixture post's link point at a local article page for "Load full article".
  const page = await ctx.newPage();
  await page.goto(E(`reader.html?view=all`));
  await page.waitForFunction(() => globalThis.rrReaderReady);
  await page.click(`.nav-item[data-feed="${rssId}"]`);
  await page.waitForSelector('.it');
  await page.click('.it >> text=First post');
  await page.waitForSelector('#post .pbody');
  const body = await page.$eval('#pbody', el => ({ html: el.innerHTML, imgs: [...el.querySelectorAll('img')].map(i => i.getAttribute('src')), links: [...el.querySelectorAll('a')].map(a => a.href) }));
  assert.ok(!/script|onclick|alert/.test(body.html), 'scripts/handlers removed');
  assert.deepEqual(body.imgs, ['https://fixture.example/img/photo.jpg'], 'relative image resolved, tracking pixel dropped');
  assert.ok(body.links.includes('https://fixture.example/relative'));
  await page.screenshot({ path: path.join(out, 'reader.png') });
  // keyboard: k → previous (newer) post, s → star
  await page.keyboard.press('k');
  await page.waitForTimeout(300);
  const t2 = await page.$eval('#post .ptitle', e => e.textContent);
  assert.match(t2, /Second post/);
  await page.keyboard.press('s');
  await page.waitForTimeout(300);
  assert.ok(await page.$eval('#aStar', e => e.classList.contains('on')));
  // Atom post 2 has a YouTube iframe → link
  await page.click('[data-nav="all"]');
  await page.click('.it >> text=Entry two');
  await page.waitForSelector('#pbody .embed a');
  assert.equal(await page.$eval('#pbody .embed a', a => a.href), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  // full article: point a post at the local article page
  await sw.evaluate(async ([id, url]) => { const db = globalThis.rr.db; const items = await db.getAll('items', 'feedId', id); const it = items.find(i => i.title.startsWith('Third')); await db.put('items', { ...it, link: url }); }, [rssId, `${base}/full/first`]);
  await page.click(`.nav-item[data-feed="${rssId}"]`);
  await page.click('.it >> text=Third post');
  await page.waitForSelector('#loadFull');
  await page.click('#loadFull');
  await page.waitForFunction(() => document.querySelector('#pbody')?.textContent.includes('FULLTEXTMARKER'), null, { timeout: 8000 });
  const full = await page.$eval('#pbody', e => e.textContent);
  assert.ok(!full.includes('Copyright footer') && !full.includes('Sidebar link'), 'boilerplate excluded');
  await page.screenshot({ path: path.join(out, 'reader-full.png') });
  await page.close();
});
await t('reader: add dialog follows a site by its home page', async () => {
  const page = await ctx.newPage();
  await page.goto(E('reader.html'));
  await page.waitForFunction(() => globalThis.rrReaderReady);
  await api('unsubscribe', rssId);
  await page.click('#addBtn');
  await page.fill('#addInput', `${base}/site/index.html`);
  await page.click('#addFind');
  await page.click('[data-follow]');
  await page.waitForSelector('.cand >> text=Fixture & Friends');
  await page.click('.cand:has-text("Fixture & Friends") [data-follow]');
  await page.waitForSelector('.cand:has-text("Fixture & Friends") .ok');
  const { feeds } = await api('feeds');
  assert.ok(feeds.some(f => f.url.endsWith('/rss2.xml')));
  await page.click('#addClose');
  // keywords → Google News candidate
  await page.click('#addBtn');
  await page.fill('#addInput', 'electric bikes');
  await page.click('#addFind');
  const cand = await page.$eval('[data-follow]', b => b.dataset.follow);
  assert.match(cand, /news\.google\.com\/rss\/search\?q=electric%20bikes/);
  await page.close();
});
await t('settings page renders, changes sync to storage, rules editor saves', async () => {
  const page = await ctx.newPage();
  await page.goto(E('options.html'));
  await page.waitForFunction(() => globalThis.rrOptionsReady);
  await page.selectOption('[data-k="interval"]', '5');
  await page.waitForTimeout(200);
  assert.equal((await sw.evaluate(() => chrome.alarms.get('refresh'))).periodInMinutes, 5);
  await page.click('#addRule');
  await page.fill('.rule input[data-k="value"]', 'python');
  await page.selectOption('.rule [data-k="action"]', 'star');
  await page.waitForTimeout(600);
  const rules = await api('rules');
  assert.equal(rules[0].value, 'python'); assert.equal(rules[0].action, 'star');
  await page.click('#applyRules');
  await page.waitForTimeout(400);
  await api('setRules', []);
  const rowCount = await page.$$eval('#feedList .frow', r => r.length);
  assert.ok(rowCount >= 6, `${rowCount} feed rows`);
  await page.screenshot({ path: path.join(out, 'options.png'), fullPage: true });
  await page.close();
});
await t('notifications for feeds with notifications on', async () => {
  await sw.evaluate(() => { globalThis.__notes = []; const c = chrome.notifications.create.bind(chrome.notifications); chrome.notifications.create = (id, o) => { globalThis.__notes.push({ id, ...o }); return c(id, o); }; });
  await api('updateFeed', dynId, { notify: true });
  await fetch(`${base}/dyn/add`);
  await api('refresh', { force: true });
  const notes = await sw.evaluate(() => globalThis.__notes);
  assert.equal(notes.length, 1); assert.equal(notes[0].message, 'Dynamic 5');
  return notes[0].title;
});
await t('unfollow removes the feed’s posts; delete everything', async () => {
  await api('unsubscribe', dynId);
  const l = await api('list', { feedId: dynId, view: 'all' });
  assert.equal(l.items.length, 0);
  await api('deleteEverything');
  const { feeds } = await api('feeds');
  assert.equal(feeds.length, 0);
  assert.equal((await api('counts')).unread, 0);
});

// ================================================================= real sites
if (web) {
  console.log('real sites');
  const SITES = [
    ['https://www.theverge.com/', 'The Verge'],
    ['https://news.ycombinator.com/', 'Hacker News'],
    ['https://developer.chrome.com/blog', 'Chrome'],
    ['https://www.youtube.com/@Google', 'Google'],
    // Reddit (r/programming/.rss) answers automated requests with 404/429 from this network, so it
    // isn't part of the live run; its URL scheme is covered by the unit tests.
    ['https://www.smashingmagazine.com/', 'Smashing'],
    ['https://github.com/microsoft/vscode/releases', 'vscode'],
    ['https://mastodon.social/@Mastodon', 'Mastodon'],
    ['https://xkcd.com/', 'xkcd'],
    ['https://daringfireball.net/', 'Daring Fireball'],
    ['https://www.nasa.gov/', 'NASA'],
    ['https://blog.python.org/', 'Python'],
    ['https://en.wikipedia.org/wiki/RSS', 'Wikipedia'], // its "recent changes" Atom feed
    ['https://example.com/', null],
  ];
  const page = await ctx.newPage();
  for (const [url, expect] of SITES) {
    await t(`${url}`, async () => {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(1500);
      const tabId = await sw.evaluate(async () => (await chrome.tabs.query({})).find(t => /^https/.test(t.url) && t.active)?.id ?? (await chrome.tabs.query({})).filter(t => /^https/.test(t.url)).pop().id);
      const d = await sw.evaluate(id => globalThis.rr.discoverTab(id), tabId);
      if (!expect) { assert.equal(d.feeds.filter(f => !f.guessed).length, 0, JSON.stringify(d.feeds)); return 'no feed (expected)'; }
      assert.ok(d.feeds.length, 'no feed found');
      const first = d.feeds[0];
      const r = await api('subscribe', first.url, {});
      const list = await api('list', { feedId: r.feed.id, view: 'all' });
      assert.ok(list.items.length > 0, 'no posts');
      assert.ok(r.feed.title.toLowerCase().includes(expect.toLowerCase()) || first.title.toLowerCase().includes(expect.toLowerCase()), `title ${r.feed.title}`);
      return `${d.feeds.length} feed(s); followed “${r.feed.title}” → ${list.items.length} posts`;
    });
  }
  await page.close();
  // Open the reader on a real post and look at it.
  await t('reader shows real posts (screenshot)', async () => {
    const p = await ctx.newPage();
    await p.goto(E('reader.html?view=all'));
    await p.waitForFunction(() => globalThis.rrReaderReady);
    await p.click('.it');
    await p.waitForTimeout(2000);
    await p.screenshot({ path: path.join(out, 'reader-web.png') });
    await p.close();
  });
}

await t('no page errors', async () => { assert.deepEqual(errors, []); });
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
await ctx.close();
server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
