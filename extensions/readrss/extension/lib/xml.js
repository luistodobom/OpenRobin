// A small, forgiving XML parser.
//
// Chrome's MV3 service worker has no DOMParser, so feeds are parsed with this instead. It is
// written for feeds: it keeps elements, attributes, text and CDATA, decodes entities, skips
// comments/doctype/processing instructions, and tolerates the usual real-world breakage
// (unclosed tags, stray "&", HTML entities like &nbsp;, mismatched close tags).
//
// Node shape: { name, attrs: {}, children: [], text } where `name` is lower-cased and keeps its
// namespace prefix ("media:thumbnail", "dc:creator"). `text` is the concatenated direct text.

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', mdash: '—', ndash: '–',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©', reg: '®', trade: '™',
  middot: '·', bull: '•', eacute: 'é', egrave: 'è', aacute: 'á', agrave: 'à', oacute: 'ó', uacute: 'ú',
  iacute: 'í', ntilde: 'ñ', ccedil: 'ç', ouml: 'ö', uuml: 'ü', auml: 'ä', szlig: 'ß', euro: '€', pound: '£',
  deg: '°', times: '×', shy: '­', zwj: '‍', zwnj: '‌', thinsp: ' ', ensp: ' ', emsp: ' ',
};

export function decodeEntities(s) {
  if (!s || s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; } catch { return m; }
    }
    const v = NAMED[e.toLowerCase()];
    return v ?? m;
  });
}

const ATTR = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

export function parseXML(src) {
  const root = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  let i = 0;
  const n = src.length;
  const top = () => stack[stack.length - 1];
  const addText = t => { if (t) { const el = top(); el.text += t; el.children.push({ name: '#text', text: t }); } };

  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) { addText(decodeEntities(src.slice(i))); break; }
    if (lt > i) addText(decodeEntities(src.slice(i, lt)));
    i = lt;
    if (src.startsWith('<!--', i)) {
      const e = src.indexOf('-->', i + 4);
      i = e < 0 ? n : e + 3;
    } else if (src.startsWith('<![CDATA[', i)) {
      const e = src.indexOf(']]>', i + 9);
      addText(src.slice(i + 9, e < 0 ? n : e));
      i = e < 0 ? n : e + 3;
    } else if (src[i + 1] === '?') {
      const e = src.indexOf('?>', i + 2);
      i = e < 0 ? n : e + 2;
    } else if (src[i + 1] === '!') {
      // <!DOCTYPE ...> possibly with an internal subset [...]
      let depth = 0, j = i + 2;
      for (; j < n; j++) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']') depth--;
        else if (src[j] === '>' && depth <= 0) break;
      }
      i = j + 1;
    } else if (src[i + 1] === '/') {
      const e = src.indexOf('>', i + 2);
      const name = src.slice(i + 2, e < 0 ? n : e).trim().toLowerCase();
      i = e < 0 ? n : e + 1;
      // Pop to the matching element; ignore stray close tags.
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) { stack.length = k; break; }
      }
    } else if (/[A-Za-z_:]/.test(src[i + 1] || '')) {
      // Find the end of the tag, respecting quoted attribute values.
      let j = i + 1, q = null;
      for (; j < n; j++) {
        const c = src[j];
        if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break;
      }
      let body = src.slice(i + 1, j);
      i = j + 1;
      const selfClose = body.endsWith('/');
      if (selfClose) body = body.slice(0, -1);
      const sp = body.search(/[\s]/);
      const name = (sp < 0 ? body : body.slice(0, sp)).toLowerCase();
      const attrs = {};
      if (sp >= 0) {
        const rest = body.slice(sp);
        ATTR.lastIndex = 0;
        for (let m; (m = ATTR.exec(rest));) attrs[m[1].toLowerCase()] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
      }
      const el = { name, attrs, children: [], text: '' };
      top().children.push(el);
      if (!selfClose) stack.push(el);
    } else {
      addText('<');
      i++;
    }
  }
  return root;
}

// Helpers for walking the tree.
export const kids = (el, name) => (el?.children || []).filter(c => c.name === name || (name.includes('|') && name.split('|').includes(c.name)));
export const kid = (el, name) => (el?.children || []).find(c => c.name === name || (name.includes('|') && name.split('|').includes(c.name)));
export const textOf = (el) => (el ? el.text.trim() : '');
// Element text including any (escaped or raw) child markup, re-serialized. Used for Atom
// type="xhtml" content and for feeds that put unescaped HTML inside <description>.
export function innerXML(el) {
  if (!el) return '';
  if (!el.children.some(c => c.name !== '#text')) return el.text;
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const ser = e => {
    if (e.name === '#text') return esc(e.text);
    const tag = e.name.replace(/^[a-z]+:/, '');
    const a = Object.entries(e.attrs).filter(([k]) => !k.startsWith('xmlns')).map(([k, v]) => ` ${k}="${v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
    return `<${tag}${a}>${e.children.map(ser).join('')}</${tag}>`;
  };
  return el.children.map(ser).join('');
}
