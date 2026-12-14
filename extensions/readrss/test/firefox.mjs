// Firefox end-to-end test: installs dist/firefox (as built by scripts/build.mjs, plus host
// access granted up-front) into a real Firefox through WebDriver BiDi, follows fixture and
// real feeds through the real background (an event page in Firefox), and screenshots the
// popup, reader and settings pages to test/out/firefox-ui-*.png.
//
//   node test/firefox.mjs [--headed] [--firefox=/path/to/firefox]
import { spawn } from 'child_process';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build, GECKO_ID } from '../scripts/build.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const headed = args.includes('--headed');
const firefoxBin = args.find(a => a.startsWith('--firefox='))?.slice(10) || '/Applications/Firefox.app/Contents/MacOS/firefox';
const out = path.join(root, 'out');
const UUID = '7d1c0f9e-5e1b-4c43-9a55-2f3b6f0a1e01';
const EXT = `moz-extension://${UUID}`;

// Extension as shipped for Firefox, plus host access (normally activeTab from a user gesture).
const shipped = build('firefox');
const ext = path.join(root, '.build-firefox');
fs.rmSync(ext, { recursive: true, force: true });
fs.cpSync(shipped, ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>'];
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf, null, 2));
// BiDi can't navigate a tab to moz-extension:// URLs, so the test build opens its own page
// (the test then drives that tab, and navigates it within the extension from inside).
fs.appendFileSync(path.join(ext, 'background.js'), "\nchrome.tabs.create({ url: 'pages/reader.html?test', active: false });\n");
fs.mkdirSync(out, { recursive: true });

// Profile: fixed extension UUID (so its pages have a known URL) and a known download folder.
const profile = path.join(root, '.profile-firefox');
const downloads = path.join(profile, 'downloads');
fs.rmSync(profile, { recursive: true, force: true });
fs.mkdirSync(downloads, { recursive: true });
const prefs = {
  'extensions.webextensions.uuids': JSON.stringify({ [GECKO_ID]: UUID }),
  'browser.download.dir': downloads,
  'browser.download.folderList': 2,
  'browser.download.useDownloadDir': true,
  'browser.download.always_ask_before_handling_new_types': false,
  'browser.download.alwaysOpenPanel': false,
  'browser.shell.checkDefaultBrowser': false,
  'browser.aboutwelcome.enabled': false,
  'datareporting.policy.dataSubmissionEnabled': false,
  'toolkit.telemetry.reportingpolicy.firstRun': false,
};
fs.writeFileSync(path.join(profile, 'user.js'), Object.entries(prefs).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join('\n'));
// "Run in Private Windows: Allow", as the add-ons manager would store it.
fs.writeFileSync(path.join(profile, 'extension-preferences.json'), JSON.stringify({ [GECKO_ID]: { permissions: ['internal:privateBrowsingAllowed'], origins: [] } }));

// Fixture server
const server = http.createServer((req, res) => {
  const f = path.join(root, 'fixtures', decodeURIComponent(req.url.split('?')[0]));
  if (!f.startsWith(path.join(root, 'fixtures')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  const type = { '.xml': 'application/rss+xml', '.json': 'application/feed+json' }[path.extname(f)] || 'text/html; charset=utf-8';
  res.writeHead(200, { 'content-type': type });
  fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;

// Firefox + BiDi connection
const port = 9300 + Math.floor(Math.random() * 500);
const ff = spawn(firefoxBin, ['-profile', profile, '-no-remote', `--remote-debugging-port=${port}`, ...(headed ? [] : ['-headless']), 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'],
  // Lets BiDi script the extension's own (moz-extension://) pages in this throwaway profile.
  env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
});
let stderr = '';
ff.stderr.on('data', d => { stderr += d; });
const deadline = Date.now() + 30000;
let ws;
for (;;) {
  try {
    ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    break;
  } catch {
    if (Date.now() > deadline) throw new Error(`Firefox did not start:\n${stderr}`);
    await new Promise(r => setTimeout(r, 300));
  }
}
let seq = 0;
const pending = new Map();
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id); pending.delete(m.id);
    m.type === 'error' ? rej(new Error(`${m.error}: ${m.message}`)) : res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq; pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});

let failures = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failures++; };

try {
  await send('session.new', { capabilities: {} });
  const { extension } = await send('webExtension.install', { extensionData: { type: 'path', path: ext } });
  check(extension === GECKO_ID, `installed ${extension}`);

  const { contexts: [first] } = await send('browsingContext.getTree', { maxDepth: 0 });
  const page = first.context;
  let extTab;
  for (let i = 0; i < 50 && !extTab; i++) {
    const { contexts } = await send('browsingContext.getTree', { maxDepth: 0 });
    extTab = contexts.find(c => c.url.startsWith(EXT))?.context;
    if (!extTab) await new Promise(r => setTimeout(r, 200));
  }
  if (!extTab) throw new Error('extension page did not open');
  const navWeb = (context, url) => send('browsingContext.navigate', { context, url, wait: 'complete' });
  // Extension pages: navigate from inside (BiDi refuses moz-extension:// targets).
  const nav = async (context, url) => {
    if (!url.startsWith(EXT)) return navWeb(context, url);
    await send('script.evaluate', { expression: `location.href = ${JSON.stringify(url)}`, target: { context }, awaitPromise: false });
    for (let i = 0; i < 50; i++) {
      await new Promise(r => setTimeout(r, 200));
      const r = await send('script.evaluate', { expression: 'location.href + "|" + document.readyState', target: { context }, awaitPromise: false }).catch(() => null);
      if (r?.result?.value === `${url}|complete`) return;
    }
    throw new Error(`could not open ${url}`);
  };
  // Runs `fn` (async, as source text) in the extension's own page and returns its JSON result.
  const inExt = async (fn, ...a) => {
    const r = await send('script.callFunction', {
      functionDeclaration: `async (...a) => JSON.stringify(await (${fn})(...a))`,
      arguments: a.map(v => ({ type: 'string', value: JSON.stringify(v) })),
      target: { context: extTab }, awaitPromise: true,
    });
    if (r.type === 'exception') throw new Error(r.exceptionDetails.text);
    return JSON.parse(r.result.value);
  };

  const bgCall = (name, ...a) => inExt(async (name, a) => {
    const bg = await chrome.runtime.getBackgroundPage();
    try { return { ok: await bg.rr.API[JSON.parse(name)](...JSON.parse(a)) }; } catch (e) { return { error: e.message }; }
  }, name, a);

  // Follow fixture feeds of every format
  for (const f of ['rss2.xml', 'atom.xml', 'rdf.xml', 'feed.json', 'latin1.xml']) {
    const r = await bgCall('subscribe', `${base}/${f}`, {});
    check(!r.error && r.ok?.feed?.title, `follow ${f}: ${r.error || r.ok.feed.title}`);
  }
  const counts = (await bgCall('counts')).ok;
  check(counts.unread === 9, `unread count ${counts.unread}`);
  const badge = await inExt(async () => chrome.action.getBadgeText({}));
  check(badge === '9', `toolbar badge “${badge}”`);

  // Discovery on a page (scripting in a regular tab)
  await nav(page, `${base}/site/index.html`);
  const disc = await inExt(async url => {
    const tab = (await chrome.tabs.query({})).find(t => t.url === JSON.parse(url));
    const bg = await chrome.runtime.getBackgroundPage();
    return bg.rr.discoverTab(tab.id);
  }, `${base}/site/index.html`);
  check(disc.feeds.length === 3 && disc.feeds[0].followedId, `discovery found ${disc.feeds.length} feeds, first marked as followed`);

  // Real feeds
  for (const url of ['https://xkcd.com/atom.xml', 'https://www.theverge.com/rss/index.xml', 'https://blog.python.org/']) {
    const r = await bgCall('subscribe', url, {});
    if (r.error && /several feeds/.test(r.error)) {
      check(true, `${url}: page offers feeds (picker shown)`);
      continue;
    }
    check(!r.error, `follow ${url}: ${r.error || r.ok.feed.title}`);
  }
  const list = (await bgCall('list', { view: 'all', limit: 500 })).ok;
  check(list.total > 15, `${list.total} posts stored`);
  const n = (await bgCall('markAllRead', { feedId: list.items.find(i => i.feedTitle === 'xkcd.com').feedId })).ok;
  check(n === 5, `mark all read in one feed (${n})`);

  // Rules + refresh with notifications on (Firefox has notifications)
  check(await inExt(async () => !!chrome.notifications?.create), 'notifications API available');
  const refreshed = (await bgCall('refresh', { force: true })).ok;
  check(refreshed && refreshed.checked >= 7, `refresh checked ${refreshed?.checked} feeds`);

  // UI pages: screenshots, Firefox wording
  const shot = async (name, url) => {
    await nav(extTab, url);
    await inExt(async () => chrome.tabs.update((await chrome.tabs.getCurrent()).id, { active: true }));
    await new Promise(r => setTimeout(r, 1500));
    const png = await inExt(async () => chrome.tabs.captureVisibleTab());
    fs.writeFileSync(path.join(out, `firefox-ui-${name}.png`), Buffer.from(png.split(',')[1], 'base64'));
    const r = await send('script.evaluate', { expression: 'document.body.innerText', target: { context: extTab }, awaitPromise: false });
    return r.result.value;
  };
  const opts = await shot('options', `${EXT}/pages/options.html`);
  check(/Private windows/.test(opts) && !/Chrome/.test(opts), 'options: Firefox wording, no “Chrome”');
  check(/Play a sound/.test(opts), 'options: sound offered (background page can play it)');
  const reader = await shot('reader', `${EXT}/pages/reader.html?view=all`);
  check(/xkcd/.test(reader) && /Fixture/.test(reader), 'reader lists feeds and posts');
  await send('script.evaluate', { expression: 'document.querySelector(".it").click()', target: { context: extTab }, awaitPromise: false, userActivation: true });
  await new Promise(r => setTimeout(r, 1200));
  const png = await inExt(async () => chrome.tabs.captureVisibleTab());
  fs.writeFileSync(path.join(out, 'firefox-ui-reader-post.png'), Buffer.from(png.split(',')[1], 'base64'));
  const post = await send('script.evaluate', { expression: 'document.querySelector("#post .ptitle")?.textContent', target: { context: extTab }, awaitPromise: false });
  check(!!post.result.value, `reader opens a post (“${post.result.value}”)`);
  const popup = await shot('popup', `${EXT}/pages/popup.html`);
  check(/Unread/.test(popup), 'popup renders');
} catch (e) {
  failures++;
  console.error(e);
} finally {
  try { await send('browser.close'); } catch { /* already gone */ }
  ws?.close();
  ff.kill();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nall Firefox checks passed');
process.exit(failures ? 1 : 0);
