// Feed discovery: find the feeds a web page or site offers.
//
//  • feedLinksFromHTML(html, base) — <link rel="alternate" type="application/rss+xml|atom+xml|feed+json">
//    (string based, so it also runs in the service worker).
//  • knownFeeds(url)              — feeds for sites with a predictable scheme (Reddit, GitHub,
//    YouTube channel/playlist ids, Mastodon-style @handles, Bluesky, Medium, Substack…).
//  • GUESS_PATHS                  — common feed paths probed when a page declares nothing.
//  • pageDiscover()               — self-contained function injected into the current tab with
//    chrome.scripting (activeTab): it reads the page's own <link> tags and probes same-origin
//    paths with fetch(), so no host permission is needed just to look.
//  • normalizeInput(text)         — turns what people type in "Add feed" into URLs to try.

export const FEED_TYPES = /^(application\/(rss|atom|feed|rdf)\+(xml|json)|application\/(rss|atom|xml)|text\/(xml|rss|atom)|application\/json)$/i;

export const GUESS_PATHS = ['/feed', '/rss', '/feed.xml', '/rss.xml', '/atom.xml', '/index.xml', '/feed/', '/rss/', '/feeds/posts/default', '/blog/feed', '/blog/rss.xml', '/feed.json'];

const attrsOf = tag => {
  const a = {};
  tag.replace(/([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g, (_, k, v1, v2, v3) => { a[k.toLowerCase()] = (v1 ?? v2 ?? v3 ?? '').replace(/&amp;/g, '&'); });
  return a;
};

export function feedLinksFromHTML(html, base) {
  const out = [];
  const seen = new Set();
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrsOf(m[0]);
    if (!/\balternate\b/i.test(a.rel || '') || !a.href) continue;
    const type = (a.type || '').toLowerCase();
    if (!/(rss|atom|feed|rdf)\+(xml|json)|^application\/(rss|atom)$/.test(type)) continue;
    let url; try { url = new URL(a.href, base).href; } catch { continue; }
    if (seen.has(url)) continue;
    seen.add(url);
    // WordPress lists the comments feed too; it's rarely what people want, so put it last.
    out.push({ url, title: (a.title || '').trim(), type: /json/.test(type) ? 'JSON Feed' : /atom/.test(type) ? 'Atom' : 'RSS', comments: /comments/i.test(a.title || url) });
  }
  return out.sort((x, y) => x.comments - y.comments);
}

export function knownFeeds(pageUrl) {
  let u; try { u = new URL(pageUrl); } catch { return []; }
  const host = u.hostname.replace(/^(www|old|new|m)\./, '');
  const p = u.pathname.split('/').filter(Boolean);
  const out = [];
  const add = (url, title) => out.push({ url, title, type: 'RSS', known: true });
  if (host === 'reddit.com') {
    if (p[0] === 'r' && p[1]) add(`https://www.reddit.com/r/${p[1]}/.rss`, `r/${p[1]}`);
    else if ((p[0] === 'user' || p[0] === 'u') && p[1]) add(`https://www.reddit.com/user/${p[1]}/.rss`, `u/${p[1]}`);
    else add('https://www.reddit.com/.rss', 'Reddit front page');
  } else if (host === 'github.com' && p.length >= 2 && !['orgs', 'settings', 'marketplace', 'topics', 'features', 'about', 'pricing', 'login'].includes(p[0])) {
    add(`https://github.com/${p[0]}/${p[1]}/releases.atom`, `${p[0]}/${p[1]} releases`);
    add(`https://github.com/${p[0]}/${p[1]}/tags.atom`, `${p[0]}/${p[1]} tags`);
    add(`https://github.com/${p[0]}/${p[1]}/commits.atom`, `${p[0]}/${p[1]} commits`);
  } else if (host === 'github.com' && p.length === 1) {
    add(`https://github.com/${p[0]}.atom`, `${p[0]} activity`);
  } else if (host === 'youtube.com') {
    if (p[0] === 'channel' && /^UC[\w-]{22}$/.test(p[1] || '')) add(`https://www.youtube.com/feeds/videos.xml?channel_id=${p[1]}`, 'YouTube channel');
    const list = u.searchParams.get('list');
    if (list && /^PL[\w-]+$/.test(list)) add(`https://www.youtube.com/feeds/videos.xml?playlist_id=${list}`, 'YouTube playlist');
  } else if (host === 'bsky.app' && p[0] === 'profile' && p[1]) {
    add(`https://bsky.app/profile/${p[1]}/rss`, `@${p[1]} on Bluesky`);
  } else if (host === 'medium.com' && p[0]) {
    add(`https://medium.com/feed/${p[0]}`, `${p[0]} on Medium`);
  } else if (host.endsWith('.substack.com') || host.endsWith('.medium.com') || host.endsWith('.tumblr.com') || host.endsWith('.blogspot.com') || host.endsWith('.wordpress.com')) {
    const path = host.endsWith('.tumblr.com') ? '/rss' : host.endsWith('.blogspot.com') ? '/feeds/posts/default' : '/feed';
    add(`${u.origin}${path}`, host);
  } else if (p[0]?.startsWith('@') && p.length === 1 && !host.includes('youtube')) {
    // Mastodon and other Fediverse servers: https://server/@user → /@user.rss
    add(`${u.origin}/@${p[0].slice(1)}.rss`, `${p[0]}@${host}`);
  } else if (host === 'news.google.com' && u.pathname.startsWith('/search') && u.searchParams.get('q')) {
    add(`https://news.google.com/rss/search?q=${encodeURIComponent(u.searchParams.get('q'))}`, `Google News: ${u.searchParams.get('q')}`);
  }
  return out;
}

export function googleNewsFeed(query) {
  return { url: `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`, title: `Google News: ${query}`, type: 'RSS', known: true };
}

// What someone typed into "Add feed" → a URL to try (or null).
export function normalizeInput(text) {
  let s = (text || '').trim();
  if (!s) return null;
  // @user@server.social (Fediverse handle)
  let m = s.match(/^@?([\w.-]+)@([\w-]+(\.[\w-]+)+)$/);
  if (m && !s.includes('/')) return `https://${m[2]}/@${m[1]}.rss`;
  m = s.match(/^\/?r\/(\w+)\/?$/i);
  if (m) return `https://www.reddit.com/r/${m[1]}/.rss`;
  if (/^feed:\/\//i.test(s)) s = s.replace(/^feed:\/\//i, 'https://');
  if (/^feed:https?:/i.test(s)) s = s.slice(5);
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) {
    if (/\s/.test(s) || !/\.[a-z]{2,}/i.test(s)) return null; // looks like a search phrase
    s = `https://${s}`;
  }
  try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; }
}

// Injected into the active tab (chrome.scripting.executeScript({ func: pageDiscover })).
// Must stay self-contained: no imports, no outer variables.
export async function pageDiscover(guessPaths) {
  const out = [];
  const seen = new Set();
  const push = (url, title, type, extra = {}) => {
    try { url = new URL(url, location.href).href; } catch { return; }
    if (seen.has(url)) return;
    seen.add(url);
    out.push({ url, title: (title || '').trim(), type, ...extra });
  };
  const typeName = t => (/json/.test(t) ? 'JSON Feed' : /atom/.test(t) ? 'Atom' : 'RSS');
  const scan = root => {
    for (const l of root.querySelectorAll('link[rel~="alternate" i][href]')) {
      const t = (l.getAttribute('type') || '').toLowerCase();
      if (/(rss|atom|feed|rdf)\+(xml|json)|^application\/(rss|atom)$/.test(t)) push(l.getAttribute('href'), l.getAttribute('title'), typeName(t), { comments: /comments/i.test(l.title || l.href) });
    }
  };
  // The page may be a feed itself (Chrome shows raw XML in a <pre>, Firefox a tree)
  const raw = document.contentType || '';
  if (/(rss|atom|xml|feed\+json)/i.test(raw) && !/html/i.test(raw)) {
    push(location.href, document.title, typeName(raw), { self: true });
  }
  scan(document);
  // Single-page apps (YouTube) keep the first page's <head>: read the current URL's fresh HTML.
  const isSPA = /(^|\.)youtube\.com$/.test(location.hostname);
  if (isSPA) {
    try {
      const html = await (await fetch(location.href, { credentials: 'omit' })).text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (location.pathname === '/watch') {
        const m = html.match(/"channelId":"(UC[\w-]{22})"/) || html.match(/itemprop="channelId" content="(UC[\w-]{22})"/);
        const name = html.match(/"ownerChannelName":"([^"]+)"/)?.[1] || '';
        if (m) push(`https://www.youtube.com/feeds/videos.xml?channel_id=${m[1]}`, name || 'YouTube channel', 'Atom');
      } else scan(doc);
    } catch {}
  }
  if (out.length) return out.sort((a, b) => (a.comments ? 1 : 0) - (b.comments ? 1 : 0));
  // Nothing declared: probe common same-origin paths (quickly, in parallel, with a timeout).
  if (!/^https?:$/.test(location.protocol)) return out;
  const probe = async path => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 4000);
    try {
      const r = await fetch(new URL(path, location.origin), { signal: ctl.signal, credentials: 'omit', redirect: 'follow' });
      if (!r.ok) return null;
      const ct = r.headers.get('content-type') || '';
      if (/html/i.test(ct)) return null;
      const head = (await r.text()).slice(0, 2000);
      if (/<(rss|feed|rdf:RDF)[\s>]/i.test(head) || /"version"\s*:\s*"https:\/\/jsonfeed/.test(head)) {
        const title = head.match(/<title[^>]*>(?:<!\[CDATA\[)?([^<\]]+)/i)?.[1] || '';
        return { url: r.url, title, type: /<feed[\s>]/i.test(head) ? 'Atom' : /jsonfeed/.test(head) ? 'JSON Feed' : 'RSS' };
      }
    } catch {} finally { clearTimeout(timer); }
    return null;
  };
  const found = await Promise.all(guessPaths.map(probe));
  for (const f of found) if (f) push(f.url, f.title, f.type, { guessed: true });
  return out;
}
