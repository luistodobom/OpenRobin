// Turn a feed post's HTML into safe, quiet HTML for the reading pane.
//  • allow-list of tags and attributes: no scripts, styles, forms, event handlers or frames;
//  • relative links and images resolved against the post's address;
//  • tracking pixels and feed "share" buttons removed;
//  • video embeds (YouTube, Vimeo…) become plain links, so nothing loads until you click;
//  • optional: images replaced by placeholders (Settings → Load images in posts).

const ALLOWED = new Set(['a', 'abbr', 'b', 'blockquote', 'br', 'caption', 'cite', 'code', 'col', 'colgroup', 'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'picture', 'pre', 'q', 's', 'samp', 'small', 'source', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'time', 'tr', 'u', 'ul', 'audio', 'video', 'section', 'article', 'aside', 'header', 'footer', 'main', 'center', 'font', 'big', 'tt', 'var', 'wbr']);
const DROP_WITH_CONTENT = new Set(['script', 'style', 'noscript', 'template', 'form', 'button', 'input', 'select', 'textarea', 'object', 'embed', 'applet', 'svg', 'math', 'link', 'meta', 'base', 'title', 'head', 'nav', 'dialog', 'canvas']);
const ATTRS = { '*': ['title', 'lang', 'dir'], a: ['href'], img: ['src', 'srcset', 'alt', 'width', 'height'], source: ['src', 'srcset', 'type', 'media'], td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan', 'scope'], time: ['datetime'], ol: ['start', 'type', 'reversed'], li: ['value'], audio: ['src', 'controls'], video: ['src', 'controls', 'poster', 'width', 'height'], abbr: ['title'], q: ['cite'], blockquote: ['cite'], details: ['open'] };
const TRACKER = /(feeds\.feedburner\.com\/~[rf]f?|feedburner\.com\/~ff|pixel\.wp\.com|stats\.wordpress\.com|\/~r\/|\bpixel\.|\/pixel\b|open\.substack\.com\/action|\/track(ing)?\/open|mailchimp|list-manage\.com\/track|doubleclick\.net|google-analytics\.com|feedblitz|\/mf\.gif|\/b\.gif|\/1x1\.|spacer\.gif|blank\.gif)/i;
const EMBED = /^(https?:)?\/\/(www\.)?(youtube(-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\/|w\.soundcloud\.com|open\.spotify\.com\/embed|www\.dailymotion\.com\/embed)/i;

const safeUrl = (u, base, kinds = /^(https?|mailto):$/) => {
  if (!u) return '';
  try { const x = new URL(u.trim(), base); return kinds.test(x.protocol) ? x.href : ''; } catch { return ''; }
};

function embedLink(src, base) {
  const url = safeUrl(src, base);
  if (!url) return null;
  let href = url, label = 'Watch the video';
  const yt = url.match(/youtube(?:-nocookie)?\.com\/embed\/([\w-]{6,})/);
  if (yt) { href = `https://www.youtube.com/watch?v=${yt[1]}`; label = 'Watch on YouTube'; }
  const vm = url.match(/player\.vimeo\.com\/video\/(\d+)/);
  if (vm) { href = `https://vimeo.com/${vm[1]}`; label = 'Watch on Vimeo'; }
  if (/soundcloud|spotify/.test(url)) label = 'Listen to the audio';
  const p = document.createElement('p');
  p.className = 'embed';
  const a = document.createElement('a');
  a.href = href; a.textContent = `▶ ${label}`; a.target = '_blank'; a.rel = 'noopener noreferrer';
  p.appendChild(a);
  return p;
}

export function isTracker(img) {
  const w = +img.getAttribute('width'), h = +img.getAttribute('height');
  if ((w && w <= 3) || (h && h <= 3)) return true;
  return TRACKER.test(img.getAttribute('src') || '');
}

export function sanitize(html, base, { images = true } = {}) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  const out = document.createElement('div');
  const walk = (src, dst) => {
    for (const n of [...src.childNodes]) {
      if (n.nodeType === 3) { dst.appendChild(document.createTextNode(n.data)); continue; }
      if (n.nodeType !== 1) continue;
      const tag = n.localName;
      if (tag === 'iframe') { if (EMBED.test(n.getAttribute('src') || '')) { const l = embedLink(n.getAttribute('src'), base); if (l) dst.appendChild(l); } continue; }
      if (DROP_WITH_CONTENT.has(tag)) continue;
      if (!ALLOWED.has(tag)) { walk(n, dst); continue; } // unwrap unknown tags, keep their text
      if (tag === 'img' && isTracker(n)) continue;
      // Feedburner/WordPress share bars: links whose only child is a tracker or share icon.
      if (tag === 'a' && /feeds\.feedburner\.com\/~ff|\/share\?|sharer\.php|addtoany/.test(n.getAttribute('href') || '')) continue;
      const el = document.createElement(tag === 'h1' ? 'h2' : tag === 'font' || tag === 'center' || tag === 'big' ? 'span' : tag);
      for (const name of [...(ATTRS['*'] || []), ...(ATTRS[tag] || [])]) {
        let v = n.getAttribute(name);
        if (v == null) continue;
        if (name === 'href') v = safeUrl(v, base);
        else if (name === 'src') v = safeUrl(v, base, tag === 'img' ? /^(https?|data):$/ : /^https?:$/);
        else if (name === 'srcset') v = v.split(',').map(p => { const [u, d] = p.trim().split(/\s+/); const a = safeUrl(u, base); return a ? `${a}${d ? ` ${d}` : ''}` : ''; }).filter(Boolean).join(', ');
        else if (name === 'poster') v = safeUrl(v, base);
        if (v) el.setAttribute(name, v);
      }
      // Lazy-loading sites put the real image in data-src.
      if (tag === 'img' && (!el.getAttribute('src') || /data:image\/(gif|svg)/.test(el.getAttribute('src')))) {
        const lazy = n.getAttribute('data-src') || n.getAttribute('data-lazy-src') || n.getAttribute('data-original');
        if (lazy) el.setAttribute('src', safeUrl(lazy, base));
        if (!el.getAttribute('src')) continue;
      }
      if (tag === 'a') { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      if (tag === 'img') {
        el.loading = 'lazy'; el.referrerPolicy = 'no-referrer'; el.decoding = 'async';
        if (!images) {
          const ph = document.createElement('span');
          ph.className = 'img-off';
          ph.dataset.src = el.getAttribute('src');
          ph.textContent = el.alt ? `Image: ${el.alt}` : 'Image';
          dst.appendChild(ph);
          continue;
        }
      }
      if (tag === 'audio' || tag === 'video') { el.controls = true; el.preload = 'none'; }
      walk(n, el);
      // Drop now-empty wrappers (common after removing share bars and trackers).
      if (/^(a|p|div|span|figure|section)$/.test(tag) && !el.textContent.trim() && !el.querySelector('img,video,audio,picture,hr,br,.img-off,.embed')) continue;
      dst.appendChild(el);
    }
  };
  walk(doc.body, out);
  return out;
}
