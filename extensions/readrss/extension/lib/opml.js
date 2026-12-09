// OPML import/export (the format every feed reader uses to move subscriptions).
import { parseXML } from './xml.js';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function toOPML(feeds, folders) {
  const line = f => `      <outline type="rss" text="${esc(f.customTitle || f.title)}" title="${esc(f.customTitle || f.title)}" xmlUrl="${esc(f.url)}"${f.siteUrl ? ` htmlUrl="${esc(f.siteUrl)}"` : ''}/>`;
  const loose = feeds.filter(f => !f.folder || !folders.includes(f.folder));
  const body = [
    ...folders.map(name => {
      const inside = feeds.filter(f => f.folder === name);
      return `    <outline text="${esc(name)}" title="${esc(name)}">\n${inside.map(line).join('\n')}${inside.length ? '\n' : ''}    </outline>`;
    }),
    ...loose.map(f => line(f).slice(2)),
  ].join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>ReadRSS subscriptions</title>
    <dateCreated>${new Date().toUTCString()}</dateCreated>
  </head>
  <body>
${body}
  </body>
</opml>
`;
}

// → [{ url, title, siteUrl, folder }]
export function fromOPML(text) {
  const doc = parseXML(text);
  const opml = doc.children.find(c => c.name === 'opml');
  const body = opml?.children.find(c => c.name === 'body');
  if (!body) throw new Error('This file isn’t an OPML subscription list.');
  const out = [];
  const walk = (el, folder) => {
    for (const o of el.children) {
      if (o.name !== 'outline') continue;
      const url = o.attrs.xmlurl;
      if (url) out.push({ url: url.trim(), title: o.attrs.title || o.attrs.text || '', siteUrl: o.attrs.htmlurl || '', folder: folder || '' });
      else walk(o, o.attrs.title || o.attrs.text || folder); // nested folders flatten to the outermost-named one
    }
  };
  walk(body, '');
  return out;
}
