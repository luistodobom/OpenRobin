// Feed parsing: RSS 2.0, RSS 0.9x, RSS 1.0 (RDF), Atom 1.0/0.3 and JSON Feed 1.x
// → one normalized shape:
//   { title, siteUrl, description, icon, items: [{ guid, title, link, author, date, content, summary, image, enclosures }] }
// Works in a service worker (no DOM): see xml.js.
import { parseXML, kid, kids, textOf, innerXML, decodeEntities } from './xml.js';

export class NotAFeedError extends Error {
  constructor(msg = 'This address doesn’t point to an RSS, Atom or JSON feed.') { super(msg); this.name = 'NotAFeedError'; }
}

const abs = (u, base) => { if (!u) return ''; try { return new URL(u.trim(), base || undefined).href; } catch { return u.trim(); } };

export function parseDate(s) {
  if (!s) return 0;
  s = s.trim();
  let t = Date.parse(s);
  if (!isNaN(t)) return t;
  // RFC 822 variants Date.parse dislikes: "Mon, 3 Jun 2024 10:00:00 EST", missing seconds, "GMT+2", odd zones.
  const fixed = s.replace(/\b(UT|Z)$/, 'GMT').replace(/\s+([+-]\d{2}):?(\d{2})$/, ' $1$2').replace(/^\w{3},?\s*/, '');
  t = Date.parse(fixed);
  if (!isNaN(t)) return t;
  const m = s.match(/(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return 0;
}

// Plain text from HTML, without a DOM. Used for summaries, search and rules.
export function htmlToText(html) {
  if (!html) return '';
  return decodeEntities(String(html)
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|blockquote|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

export function firstImage(html, base) {
  const m = html && html.match(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["'][^>]*>/i);
  if (!m) return '';
  const tag = m[0];
  // Skip tracking pixels and tiny icons.
  const w = tag.match(/\swidth\s*=\s*["']?(\d+)/i), h = tag.match(/\sheight\s*=\s*["']?(\d+)/i);
  if ((w && +w[1] < 40) || (h && +h[1] < 40)) return '';
  if (/feedburner|pixel|tracking|\/1x1|emoji|gravatar/i.test(m[1])) return '';
  return abs(decodeEntities(m[1]), base);
}

const summarize = (text, n = 280) => (text.length > n ? text.slice(0, n).replace(/\s+\S*$/, '') + '…' : text);

function finishItem(it, feedBase) {
  it.link = abs(it.link, feedBase);
  it.content = it.content || '';
  const text = htmlToText(it.content || it.summary || '');
  it.summary = summarize(htmlToText(it.summary || '') || text);
  it.title = (htmlToText(it.title || '') || summarize(text, 80) || it.link || 'Untitled').replace(/\s+/g, ' ');
  it.image = it.image ? abs(it.image, it.link || feedBase) : firstImage(it.content || it.summary, it.link || feedBase);
  it.guid = (it.guid || it.link || `${it.title}|${it.date}`).trim();
  it.author = htmlToText(it.author || '').replace(/\s+/g, ' ');
  return it;
}

function mediaOf(el, it) {
  // Media RSS (YouTube, Flickr, podcasts): thumbnail, description, enclosures.
  const group = kid(el, 'media:group') || el;
  const thumb = kid(group, 'media:thumbnail') || kid(el, 'media:thumbnail');
  if (thumb?.attrs.url) it.image = thumb.attrs.url;
  const mc = kids(group, 'media:content').concat(kids(el, 'media:content'));
  for (const c of mc) {
    if (!it.image && (c.attrs.medium === 'image' || /^image\//.test(c.attrs.type || '')) && c.attrs.url) it.image = c.attrs.url;
  }
  const desc = kid(group, 'media:description');
  if (desc && !it.content && !it.summary) it.summary = textOf(desc);
  const itunesImg = kid(el, 'itunes:image');
  if (!it.image && itunesImg?.attrs.href) it.image = itunesImg.attrs.href;
  it.enclosures = kids(el, 'enclosure').map(e => ({ url: e.attrs.url, type: e.attrs.type || '', length: +e.attrs.length || 0 })).filter(e => e.url);
  if (!it.image) { const img = it.enclosures.find(e => /^image\//.test(e.type)); if (img) it.image = img.url; }
}

function parseRSS(channel, items, feedUrl) {
  const siteUrl = abs(kids(channel, 'link').map(textOf).find(Boolean) || kids(channel, 'atom:link').find(l => l.attrs.rel === 'alternate')?.attrs.href, feedUrl);
  const img = kid(channel, 'image');
  const feed = {
    title: htmlToText(textOf(kid(channel, 'title'))),
    siteUrl,
    description: htmlToText(textOf(kid(channel, 'description'))),
    icon: abs(textOf(kid(img, 'url')) || kid(channel, 'itunes:image')?.attrs.href, feedUrl),
    items: [],
  };
  for (const el of items) {
    const guidEl = kid(el, 'guid');
    let link = kids(el, 'link').map(textOf).find(Boolean) || kids(el, 'link').find(l => l.attrs.href && (!l.attrs.rel || l.attrs.rel === 'alternate'))?.attrs.href || '';
    if (!link) link = kids(el, 'atom:link').find(l => !l.attrs.rel || l.attrs.rel === 'alternate')?.attrs.href || '';
    if (!link && guidEl && guidEl.attrs.ispermalink !== 'false' && /^https?:/.test(textOf(guidEl))) link = textOf(guidEl);
    const it = {
      guid: textOf(guidEl) || el.attrs['rdf:about'] || '',
      title: textOf(kid(el, 'title')),
      link,
      author: textOf(kid(el, 'dc:creator')) || textOf(kid(el, 'author')) || textOf(kid(el, 'itunes:author')),
      date: parseDate(textOf(kid(el, 'pubdate')) || textOf(kid(el, 'dc:date')) || textOf(kid(el, 'published')) || textOf(kid(el, 'updated'))),
      content: innerXML(kid(el, 'content:encoded')) || '',
      summary: innerXML(kid(el, 'description')) || '',
    };
    if (!it.content && /<[a-z][\s\S]*>/i.test(it.summary)) { it.content = it.summary; }
    mediaOf(el, it);
    feed.items.push(finishItem(it, siteUrl || feedUrl));
  }
  return feed;
}

function atomLink(el, rel = 'alternate') {
  const links = kids(el, 'link');
  const l = links.find(x => (x.attrs.rel || 'alternate') === rel && (!x.attrs.type || /html/.test(x.attrs.type))) || links.find(x => (x.attrs.rel || 'alternate') === rel);
  return l?.attrs.href || '';
}

function atomText(el) {
  if (!el) return '';
  const type = el.attrs.type || 'text';
  if (type === 'xhtml' || type === 'application/xhtml+xml') return innerXML(kid(el, 'div') || kid(el, 'xhtml:div') || el);
  if (type === 'html' || type === 'text/html') return el.children.some(c => c.name !== '#text') ? innerXML(el) : el.text;
  // text: escape so it renders as text
  return el.text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

function parseAtom(root, feedUrl) {
  const base = abs(root.attrs['xml:base'] || '', feedUrl) || feedUrl;
  const siteUrl = abs(atomLink(root), base);
  const feed = {
    title: htmlToText(atomText(kid(root, 'title'))),
    siteUrl,
    description: htmlToText(atomText(kid(root, 'subtitle|tagline'))),
    icon: abs(textOf(kid(root, 'icon')) || textOf(kid(root, 'logo')), base),
    items: [],
  };
  for (const el of kids(root, 'entry')) {
    const author = kid(el, 'author') || kid(root, 'author');
    const ebase = abs(el.attrs['xml:base'] || '', base) || base;
    const it = {
      guid: textOf(kid(el, 'id')),
      title: atomText(kid(el, 'title')),
      link: abs(atomLink(el), ebase),
      author: textOf(kid(author, 'name')),
      date: parseDate(textOf(kid(el, 'published')) || textOf(kid(el, 'issued')) || textOf(kid(el, 'updated')) || textOf(kid(el, 'modified'))),
      content: atomText(kid(el, 'content')),
      summary: atomText(kid(el, 'summary')),
    };
    mediaOf(el, it);
    // Atom enclosures are <link rel="enclosure">
    for (const l of kids(el, 'link')) if (l.attrs.rel === 'enclosure' && l.attrs.href) it.enclosures.push({ url: abs(l.attrs.href, ebase), type: l.attrs.type || '', length: +l.attrs.length || 0 });
    feed.items.push(finishItem(it, siteUrl || ebase));
  }
  return feed;
}

function parseJSONFeed(j, feedUrl) {
  const siteUrl = abs(j.home_page_url, feedUrl);
  return {
    title: j.title || '',
    siteUrl,
    description: j.description || '',
    icon: abs(j.icon || j.favicon, feedUrl),
    items: (j.items || []).map(x => finishItem({
      guid: String(x.id ?? x.url ?? ''),
      title: x.title || '',
      link: x.url || x.external_url || '',
      author: x.author?.name || x.authors?.[0]?.name || '',
      date: parseDate(x.date_published || x.date_modified),
      content: x.content_html || (x.content_text ? x.content_text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>') : ''),
      summary: x.summary || '',
      image: x.image || x.banner_image || '',
      enclosures: (x.attachments || []).map(a => ({ url: a.url, type: a.mime_type || '', length: a.size_in_bytes || 0 })),
    }, siteUrl || feedUrl)),
  };
}

export function parseFeed(text, feedUrl = '') {
  const t = text.replace(/^﻿/, '').trimStart();
  if (t.startsWith('{')) {
    let j;
    try { j = JSON.parse(t); } catch { throw new NotAFeedError(); }
    if (!j || !Array.isArray(j.items) || !(String(j.version || '').includes('jsonfeed') || j.title)) throw new NotAFeedError();
    return parseJSONFeed(j, feedUrl);
  }
  if (!t.startsWith('<')) throw new NotAFeedError();
  const doc = parseXML(t);
  const top = doc.children.find(c => c.name !== '#text');
  if (!top) throw new NotAFeedError();
  let feed;
  if (top.name === 'rss') {
    const ch = kid(top, 'channel');
    if (!ch) throw new NotAFeedError();
    // Some RSS 0.9x/2.0 feeds put <item> beside <channel>
    feed = parseRSS(ch, kids(ch, 'item').concat(kids(top, 'item')), feedUrl);
  } else if (top.name === 'rdf:rdf' || top.name === 'rdf') {
    const ch = kid(top, 'channel') || { children: [], attrs: {}, text: '' };
    feed = parseRSS(ch, kids(top, 'item'), feedUrl);
  } else if (top.name === 'feed') {
    feed = parseAtom(top, feedUrl);
  } else {
    throw new NotAFeedError();
  }
  if (!feed.title) { try { feed.title = new URL(feed.siteUrl || feedUrl).hostname.replace(/^www\./, ''); } catch { feed.title = 'Untitled feed'; } }
  // Drop exact duplicate guids inside one feed (it happens).
  const seen = new Set();
  feed.items = feed.items.filter(i => !seen.has(i.guid) && seen.add(i.guid));
  return feed;
}
