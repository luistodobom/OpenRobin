// HTML pages and EPUB books (a zip of XHTML chapters). Text is translated block by block
// (paragraphs, headings, list items, table cells…); inline formatting and links stay in place,
// and code, scripts and styles are never touched.
import { Zip } from './zip.js';
import { Batcher, segmentsOf, segText, applySegment, parseXml, serializeXml, isRtl, outName, checkAbort, toArrayBuffer } from './common.js';

const XHTML = 'http://www.w3.org/1999/xhtml';
const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'td', 'th', 'dt', 'dd', 'blockquote', 'figcaption', 'caption', 'div', 'section', 'article', 'header', 'footer', 'aside', 'nav', 'main', 'address', 'summary', 'details', 'figure', 'option', 'button', 'legend', 'label', 'body', 'table', 'tr', 'tbody', 'thead', 'tfoot', 'ul', 'ol', 'dl', 'form', 'fieldset', 'hgroup', 'center']);
const SKIP = new Set(['script', 'style', 'code', 'pre', 'kbd', 'samp', 'var', 'noscript', 'svg', 'math', 'textarea', 'template', 'head', 'iframe', 'object', 'select']);
const IN_CELL = new Set(['td', 'th', 'caption', 'title', 'option', 'button', 'summary', 'label', 'legend']);

const name = n => (n.localName || '').toLowerCase();

// Collects the text of an (X)HTML document into `b` and returns a function that writes the
// translations back.
export function htmlDocument(doc, b) {
  const root = doc.documentElement;
  const blocks = [];
  const all = [root, ...root.getElementsByTagName('*')];
  for (const el of all) {
    const n = name(el);
    if (!BLOCK.has(n) && el !== root) continue;
    // don't descend into skipped containers
    let skipped = false;
    for (let a = el.parentNode; a && a.nodeType === 1; a = a.parentNode) if (SKIP.has(name(a)) && name(a) !== 'head') { skipped = true; break; }
    if (skipped) continue;
    const segs = blockSegs(el, el === root);
    if (!segs.length) continue;
    for (const s of segs) b.add(segText(s));
    blocks.push(el);
  }
  // <title> lives in <head>, which is skipped above
  const title = doc.getElementsByTagName('title')[0];
  if (title) { b.add(title.textContent); }

  return () => {
    const rtl = isRtl(b.to);
    for (const el of blocks) {
      const segs = blockSegs(el, el === root);
      if (!segs.some(s => b.has(segText(s)))) continue;
      const leaf = !Array.from(el.getElementsByTagName('*')).some(d => BLOCK.has(name(d)));
      if (b.mode === 'bilingual' && leaf && !IN_CELL.has(name(el)) && el !== root && name(el) !== 'body') {
        const c = el.cloneNode(true);
        c.removeAttribute('id');
        for (const d of c.querySelectorAll('[id]')) d.removeAttribute('id');
        c.setAttribute('lang', b.to);
        if (rtl) c.setAttribute('dir', 'rtl');
        el.after(c);
        for (const s of blockSegs(c, false)) applySegment(s, b);
      } else if (b.mode === 'bilingual' && leaf && el !== root) {
        for (const s of segs) {
          if (!b.has(segText(s))) continue;
          const last = s[s.length - 1];
          const span = doc.createElementNS(XHTML, 'span');
          span.setAttribute('lang', b.to);
          if (rtl) span.setAttribute('dir', 'rtl');
          span.textContent = b.get(segText(s)).trim();
          const br = doc.createElementNS(XHTML, 'br');
          last.after(br, span);
        }
      } else {
        for (const s of segs) applySegment(s, b);
      }
    }
    if (title && b.has(title.textContent) && b.mode !== 'bilingual') title.textContent = b.get(title.textContent);
    if (b.mode !== 'bilingual') {
      root.setAttribute('lang', b.to);
      if (root.namespaceURI === XHTML && doc.contentType !== 'text/html') root.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:lang', b.to);
      if (rtl) root.setAttribute('dir', 'rtl');
      else if (root.getAttribute('dir') === 'rtl') root.setAttribute('dir', 'ltr');
    }
  };
}

function blockSegs(el, isRoot) {
  return segmentsOf(el, {
    isText: n => n.nodeType === 3,
    isBreak: n => n.nodeType === 1 && (name(n) === 'br' || name(n) === 'hr' || BLOCK.has(name(n))),
    skip: n => n.nodeType === 1 && (SKIP.has(name(n)) || (isRoot && name(n) === 'head')),
  });
}

function sniffCharset(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048));
  const m = /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(head);
  try { return m ? new TextDecoder(m[1]) : new TextDecoder(); } catch { return new TextDecoder(); }
}

export async function translateHtml(input, { translate, mode = 'replace', to, name: fileName, onProgress, signal } = {}) {
  const bytes = new Uint8Array(await toArrayBuffer(input));
  const src = sniffCharset(bytes).decode(bytes);
  const doc = new DOMParser().parseFromString(src, 'text/html');
  const b = new Batcher({ translate, signal, onProgress });
  Object.assign(b, { mode, to });
  const apply = htmlDocument(doc, b);
  if (!b.size) throw new Error('There’s no text to translate in this document.');
  const stats = { segments: b.size, chars: b.chars };
  await b.run();
  apply();
  checkAbort(signal);
  for (const m of doc.querySelectorAll('meta[charset]')) m.setAttribute('charset', 'utf-8');
  for (const m of doc.querySelectorAll('meta[http-equiv="Content-Type" i]')) m.setAttribute('content', 'text/html; charset=utf-8');
  const doctype = doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) + '\n' : /^\s*<!doctype/i.test(src) ? '<!DOCTYPE html>\n' : '';
  const out = doctype + doc.documentElement.outerHTML + '\n';
  return { blob: new Blob([out], { type: 'text/html' }), name: outName(fileName || 'page.html', to), stats };
}

// ------------------------------------------------------------------------------------ EPUB
export async function translateEpub(input, { translate, mode = 'replace', to, name: fileName, onProgress, signal } = {}) {
  const zip = await Zip.read(input);
  const container = await zip.text('META-INF/container.xml');
  if (!container) throw new Error('This file isn’t a valid EPUB book.');
  const opfPath = /full-path\s*=\s*"([^"]+)"/.exec(container)?.[1];
  const opfSrc = opfPath && await zip.text(opfPath);
  if (!opfSrc) throw new Error('This file isn’t a valid EPUB book.');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const opf = parseXml(opfSrc);
  const resolve = href => {
    const parts = (dir + decodeURIComponent(href.split('#')[0])).split('/');
    const out = [];
    for (const p of parts) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); }
    return out.join('/');
  };
  const items = Array.from(opf.getElementsByTagName('item'));
  const chapters = items.filter(i => /xhtml|html/.test(i.getAttribute('media-type') || '')).map(i => resolve(i.getAttribute('href')));
  const ncx = items.filter(i => i.getAttribute('media-type') === 'application/x-dtbncx+xml').map(i => resolve(i.getAttribute('href')));

  const b = new Batcher({ translate, signal, onProgress });
  Object.assign(b, { mode, to });
  const docs = [];
  for (const path of chapters) {
    const src = await zip.text(path);
    if (!src) continue;
    let doc;
    try { doc = parseXml(src, 'application/xhtml+xml'); } catch { continue; }
    docs.push({ path, src, doc, apply: htmlDocument(doc, b) });
    checkAbort(signal);
  }
  const ncxDocs = [];
  for (const path of ncx) {
    const src = await zip.text(path);
    if (!src) continue;
    const doc = parseXml(src);
    const texts = Array.from(doc.getElementsByTagName('text'));
    texts.forEach(t => b.add(t.textContent));
    ncxDocs.push({ path, src, doc, texts });
  }
  if (!b.size) throw new Error('There’s no text to translate in this book.');
  const stats = { segments: b.size, chars: b.chars, chapters: docs.length };
  await b.run();
  for (const d of docs) { d.apply(); zip.set(d.path, serializeXml(d.doc, d.src)); }
  for (const d of ncxDocs) {
    for (const t of d.texts) if (b.has(t.textContent)) t.textContent = b.mode === 'bilingual' ? `${t.textContent} / ${b.get(t.textContent).trim()}` : b.get(t.textContent);
    zip.set(d.path, serializeXml(d.doc, d.src));
  }
  if (mode !== 'bilingual') {
    const lang = opf.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', 'language')[0];
    if (lang) { lang.textContent = to; zip.set(opfPath, serializeXml(opf, opfSrc)); }
    if (isRtl(to)) {
      const spine = opf.getElementsByTagName('spine')[0];
      spine?.setAttribute('page-progression-direction', 'rtl');
      zip.set(opfPath, serializeXml(opf, opfSrc));
    }
  }
  checkAbort(signal);
  return { blob: await zip.toBlob('application/epub+zip'), name: outName(fileName || 'book.epub', to, 'epub'), stats };
}
