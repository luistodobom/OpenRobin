// Unit tests for the parts that don't need a browser: XML/feed parsing, discovery helpers,
// OPML and rules.   node test/unit.mjs [--web]   (--web also parses live feeds from real sites)
import fs from 'fs';
import path from 'path';
import assert from 'assert/strict';
import { fileURLToPath } from 'url';
import { parseFeed, parseDate, htmlToText } from '../extension/lib/feed.js';
import { feedLinksFromHTML, knownFeeds, normalizeInput } from '../extension/lib/discover.js';
import { toOPML, fromOPML } from '../extension/lib/opml.js';
import { matchRules } from '../extension/lib/rules.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');
const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log(`  ✓ ${name}`); } catch (e) { fail++; console.log(`  ✗ ${name}\n    ${e.message}`); } };

console.log('feeds');
await t('RSS 2.0', () => {
  const f = parseFeed(read('rss2.xml'), 'http://127.0.0.1/rss2.xml');
  assert.equal(f.title, 'Fixture & Friends Blog');
  assert.equal(f.siteUrl, 'https://fixture.example/');
  assert.equal(f.icon, 'https://fixture.example/logo.png');
  assert.equal(f.items.length, 3);
  const [a, b, c] = f.items;
  assert.equal(a.title, 'First post with markup & entities…');
  assert.equal(a.guid, 'post-1');
  assert.equal(a.author, 'Ada Lovelace');
  assert.equal(a.date, Date.UTC(2024, 11, 2, 10));
  assert.match(a.content, /<b>world<\/b>/);
  assert.equal(a.summary, 'Summary of the first post.');
  assert.equal(a.image, 'https://fixture.example/img/photo.jpg');
  assert.equal(b.date, Date.UTC(2024, 11, 3, 8, 30));
  assert.equal(b.enclosures[0].url, 'https://fixture.example/ep1.mp3');
  assert.match(b.summary, /Plain escaped html/);
  assert.match(c.content, /<em>unescaped<\/em>/, 'raw HTML inside <description> is kept as HTML');
  assert.ok(c.guid === 'https://fixture.example/third');
});
await t('Atom (xhtml, html, xml:base, enclosure)', () => {
  const f = parseFeed(read('atom.xml'), 'https://atom.example/feed.atom');
  assert.equal(f.title, 'Atom Fixture');
  assert.equal(f.description, 'Atom & things');
  assert.equal(f.icon, 'https://atom.example/favicon.png');
  const [a, b] = f.items;
  assert.equal(a.title, 'Entry one');
  assert.equal(a.link, 'https://atom.example/blog/entry-one');
  assert.equal(a.author, 'Grace Hopper');
  assert.equal(a.date, Date.UTC(2024, 11, 3, 8));
  assert.match(a.content, /<p>XHTML <strong>content<\/strong> with <a href="other">a link<\/a>.<\/p>/);
  assert.equal(a.enclosures[0].type, 'video/mp4');
  assert.match(b.content, /<b>HTML<\/b>/);
  assert.match(b.content, /youtube\.com\/embed/);
});
await t('RSS 1.0 (RDF)', () => {
  const f = parseFeed(read('rdf.xml'), 'https://rdf.example/rss');
  assert.equal(f.title, 'RDF Fixture');
  assert.equal(f.items[0].title, 'RDF item A');
  assert.equal(f.items[0].date, Date.UTC(2024, 10, 30, 10));
});
await t('JSON Feed', () => {
  const f = parseFeed(read('feed.json'), 'https://json.example/feed.json');
  assert.equal(f.items.length, 2);
  assert.equal(f.items[0].author, 'Linus');
  assert.equal(f.items[1].title, 'Text only item with two lines');
  assert.equal(f.items[1].image, 'https://json.example/j2.png');
});
await t('YouTube (Media RSS)', () => {
  const f = parseFeed(read('youtube.xml'), 'https://www.youtube.com/feeds/videos.xml?channel_id=x');
  assert.equal(f.items[0].image, 'https://i1.ytimg.com/vi/abc/hqdefault.jpg');
  assert.equal(f.items[0].summary, 'Video description text');
});
await t('Not a feed', () => {
  assert.throws(() => parseFeed('<!doctype html><html><body>hi</body></html>', 'https://x/'), /doesn’t point/);
  assert.throws(() => parseFeed('{"a":1}', 'https://x/'));
});
await t('Dates', () => {
  assert.equal(parseDate('Wed, 04 Dec 2024 15:00:00 EST'), Date.UTC(2024, 11, 4, 20));
  assert.equal(parseDate('2024-12-04'), Date.UTC(2024, 11, 4));
  assert.equal(parseDate('garbage'), 0);
});
await t('htmlToText', () => {
  assert.equal(htmlToText('<p>a&amp;b</p><script>x</script><p>c&nbsp;d</p>'), 'a&b\nc d');
});

console.log('discovery');
await t('<link rel=alternate>', () => {
  const l = feedLinksFromHTML(read('site/index.html'), 'https://fixture.example/');
  assert.equal(l.length, 3);
  assert.equal(l[0].url, 'https://fixture.example/rss2.xml');
  assert.equal(l[0].title, 'Fixture & Friends');
  assert.ok(l[2].comments, 'comments feed sorted last');
});
await t('known sites', () => {
  assert.equal(knownFeeds('https://www.reddit.com/r/programming/')[0].url, 'https://www.reddit.com/r/programming/.rss');
  assert.equal(knownFeeds('https://github.com/microsoft/vscode/releases')[0].url, 'https://github.com/microsoft/vscode/releases.atom');
  assert.equal(knownFeeds('https://www.youtube.com/channel/UCK8sQmJBp8GCxrOtXWBpyEA')[0].url, 'https://www.youtube.com/feeds/videos.xml?channel_id=UCK8sQmJBp8GCxrOtXWBpyEA');
  assert.equal(knownFeeds('https://mastodon.social/@Mastodon')[0].url, 'https://mastodon.social/@Mastodon.rss');
  assert.equal(knownFeeds('https://bsky.app/profile/bsky.app')[0].url, 'https://bsky.app/profile/bsky.app/rss');
  assert.equal(knownFeeds('https://en.wikipedia.org/wiki/RSS').length, 0);
});
await t('normalizeInput', () => {
  assert.equal(normalizeInput('example.com'), 'https://example.com/');
  assert.equal(normalizeInput('r/rust'), 'https://www.reddit.com/r/rust/.rss');
  assert.equal(normalizeInput('@Gargron@mastodon.social'), 'https://mastodon.social/@Gargron.rss');
  assert.equal(normalizeInput('feed://example.com/rss'), 'https://example.com/rss');
  assert.equal(normalizeInput('electric cars'), null);
  assert.equal(normalizeInput('javascript:alert(1)'), null);
});

console.log('opml');
await t('import', () => {
  const l = fromOPML(read('opml.opml'));
  assert.deepEqual(l.map(x => [x.url, x.folder]), [['https://a.example/feed', 'Tech'], ['https://b.example/rss', 'Nested'], ['https://c.example/atom.xml', '']]);
  assert.equal(l[2].title, 'C & D');
});
await t('round trip', () => {
  const feeds = [{ url: 'https://a/f?x=1&y=2', title: 'A <&> "q"', siteUrl: 'https://a/', folder: 'News' }, { url: 'https://b/f', title: 'B', folder: '' }];
  const back = fromOPML(toOPML(feeds, ['News']));
  assert.deepEqual(back.map(x => [x.url, x.title, x.folder]), [['https://a/f?x=1&y=2', 'A <&> "q"', 'News'], ['https://b/f', 'B', '']]);
});

console.log('rules');
await t('match', () => {
  const item = { feedId: 'f1', title: 'Sponsored: new phone', summary: 'Buy it', content: '<p>Deep <b>dive</b></p>', author: 'Bob', link: 'https://x/ad' };
  const rules = [
    { field: 'title', op: 'contains', value: 'foo, sponsored', action: 'hide' },
    { field: 'any', op: 'contains', value: 'deep dive', action: 'highlight' },
    { field: 'title', op: 'regex', value: '^Spon', action: 'star', scope: 'feed:f2' },
    { field: 'author', op: 'not', value: 'alice', action: 'read' },
    { field: 'title', op: 'regex', value: '([', action: 'notify' },
  ];
  assert.deepEqual([...matchRules(rules, item, { folder: '' })].sort(), ['hide', 'highlight', 'read']);
});

if (process.argv.includes('--web')) {
  console.log('live feeds');
  const LIVE = [
    'https://www.theverge.com/rss/index.xml', 'https://news.ycombinator.com/rss', 'https://developer.chrome.com/static/blog/feed.xml',
    'https://www.youtube.com/feeds/videos.xml?channel_id=UCK8sQmJBp8GCxrOtXWBpyEA', 'https://github.com/microsoft/vscode/releases.atom', 'https://mastodon.social/@Mastodon.rss', 'https://xkcd.com/atom.xml', 'https://xkcd.com/rss.xml',
    'https://daringfireball.net/feeds/json', 'https://daringfireball.net/feeds/main', 'https://www.nasa.gov/feed/', 'https://blog.python.org/feeds/posts/default',
    'https://bsky.app/profile/bsky.app/rss', 'https://news.google.com/rss/search?q=open+source&hl=en-US&gl=US&ceid=US:en',
  ];
  for (const url of LIVE) {
    await t(url, async () => {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' } });
      assert.ok(r.ok, `HTTP ${r.status}`);
      const f = parseFeed(await r.text(), r.url);
      assert.ok(f.title, 'title');
      assert.ok(f.items.length > 0, 'items');
      const bad = f.items.filter(i => !i.title || !i.link || !i.date);
      assert.ok(bad.length === 0, `${bad.length} items missing title/link/date, e.g. ${JSON.stringify(bad[0])?.slice(0, 200)}`);
      console.log(`      ${f.title} — ${f.items.length} items, newest “${f.items[0].title.slice(0, 60)}”`);
    });
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
