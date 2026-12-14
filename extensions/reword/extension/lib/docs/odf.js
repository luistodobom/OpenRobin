// OpenDocument: Writer (.odt), Impress (.odp) and Calc (.ods). Text sits in <text:p>/<text:h>
// paragraphs (with <text:span> formatting) in content.xml, and headers/footers in styles.xml.
// Spreadsheet cells that hold numbers, dates or formulas are left alone.
import { Zip } from './zip.js';
import { Batcher, segmentsOf, segText, applySegment, parseXml, serializeXml, isRtl, regionTag, outName, checkAbort } from './common.js';

const TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const OFFICE = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
const TABLE = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';
const STYLE = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';
const FO = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';
const DC = 'http://purl.org/dc/elements/1.1/';

const MIME = {
  odt: 'application/vnd.oasis.opendocument.text',
  odp: 'application/vnd.oasis.opendocument.presentation',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
};

const isPara = n => n.nodeType === 1 && n.namespaceURI === TEXT && (n.localName === 'p' || n.localName === 'h');
const seg = p => segmentsOf(p, {
  isText: n => n.nodeType === 3,
  isBreak: n => n.nodeType === 1 && n.namespaceURI === TEXT && (n.localName === 'tab' || n.localName === 'line-break'),
  // nested paragraphs (notes, frames, annotations) are handled on their own; note numbers aren't text
  skip: n => n.nodeType === 1 && (isPara(n) || (n.namespaceURI === TEXT && /^(note-citation|bookmark|bookmark-start|bookmark-end|reference-mark)$/.test(n.localName)) || (n.namespaceURI === OFFICE && n.localName === 'annotation') || n.localName === 'frame'),
});

// a paragraph inside a spreadsheet cell that holds a number/date/formula result
function isValueCell(p) {
  for (let n = p.parentNode; n && n.nodeType === 1; n = n.parentNode) {
    if (n.namespaceURI === TABLE && n.localName === 'table-cell') {
      const t = n.getAttributeNS(OFFICE, 'value-type');
      return (t && t !== 'string') || n.hasAttributeNS(TABLE, 'formula');
    }
  }
  return false;
}

export async function translateOdf(input, { translate, mode = 'replace', to, name, onProgress, signal } = {}) {
  const zip = await Zip.read(input);
  const mime = (await zip.text('mimetype'))?.trim();
  const kind = Object.keys(MIME).find(k => MIME[k] === mime) || (/\.(od[tps])$/i.exec(name || '')?.[1].toLowerCase()) || 'odt';
  if (!zip.has('content.xml')) throw new Error('This file isn’t a valid OpenDocument file.');
  const b = new Batcher({ translate, signal, onProgress });
  const docs = [];
  for (const part of ['content.xml', 'styles.xml']) {
    const src = await zip.text(part);
    if (!src) continue;
    const doc = parseXml(src);
    // <text:s text:c="n"/> is n spaces: turn into plain spaces so words don't run together
    for (const s of Array.from(doc.getElementsByTagNameNS(TEXT, 's'))) {
      const c = +(s.getAttributeNS(TEXT, 'c') || 1);
      s.replaceWith(doc.createTextNode(' '.repeat(Math.max(1, c))));
    }
    const paras = [...doc.getElementsByTagNameNS(TEXT, 'p'), ...doc.getElementsByTagNameNS(TEXT, 'h')].filter(p => !isValueCell(p));
    for (const p of paras) for (const sg of seg(p)) b.add(segText(sg));
    docs.push({ part, src, doc, paras });
  }
  checkAbort(signal);
  if (!b.size) throw new Error('There’s no text to translate in this document.');
  const segments = b.size, chars = b.chars;
  await b.run();
  for (const { part, src, doc, paras } of docs) {
    for (const p of paras) {
      if (!seg(p).some(s => b.has(segText(s)))) continue;
      let target = p;
      if (mode === 'bilingual') {
        target = p.cloneNode(true);
        for (const el of Array.from(target.getElementsByTagName('*'))) if (el.localName === 'frame' || el.localName === 'annotation' || el.localName === 'note' || el.localName.startsWith('bookmark')) el.remove();
        target.removeAttributeNS?.('http://www.w3.org/XML/1998/namespace', 'id');
        target.removeAttributeNS?.(TEXT, 'id');
        p.after(target);
      }
      for (const sg of seg(target)) applySegment(sg, b);
    }
    // document language: every text style that names one, and the default style
    if (mode !== 'bilingual') {
      const [lang, country] = regionTag(to).split('-');
      for (const tp of Array.from(doc.getElementsByTagNameNS(STYLE, 'text-properties'))) {
        if (tp.hasAttributeNS(FO, 'language') || tp.parentNode?.localName === 'default-style') {
          const asian = /^(zh|ja|ko)/.test(to), ctl = isRtl(to);
          const sfx = asian ? '-asian' : ctl ? '-complex' : '';
          if (sfx) { tp.setAttributeNS(STYLE, `style:language${sfx}`, lang); tp.setAttributeNS(STYLE, `style:country${sfx}`, country || 'none'); }
          else { tp.setAttributeNS(FO, 'fo:language', lang); tp.setAttributeNS(FO, 'fo:country', country || 'none'); }
        }
      }
      if (isRtl(to)) {
        for (const ds of Array.from(doc.getElementsByTagNameNS(STYLE, 'default-style'))) {
          if (ds.getAttributeNS(STYLE, 'family') !== 'paragraph') continue;
          let pp = Array.from(ds.children).find(c => c.localName === 'paragraph-properties');
          if (!pp) pp = ds.insertBefore(doc.createElementNS(STYLE, 'style:paragraph-properties'), ds.firstChild);
          pp.setAttributeNS(STYLE, 'style:writing-mode', 'rl-tb');
          pp.setAttributeNS(FO, 'fo:text-align', 'end');
        }
      }
    }
    zip.set(part, serializeXml(doc, src));
  }
  const metaSrc = await zip.text('meta.xml');
  if (metaSrc && mode !== 'bilingual') {
    const meta = parseXml(metaSrc);
    const l = meta.getElementsByTagNameNS(DC, 'language')[0];
    if (l) { l.textContent = regionTag(to); zip.set('meta.xml', serializeXml(meta, metaSrc)); }
  }
  checkAbort(signal);
  return { blob: await zip.toBlob(MIME[kind]), name: outName(name || `document.${kind}`, to, kind), stats: { segments, chars } };
}
