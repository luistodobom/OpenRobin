// Office Open XML: Word (.docx), PowerPoint (.pptx) and Excel (.xlsx).
// Only the text inside the XML parts changes; styles, images, tables, numbers and formulas are
// copied as they are (the zip writer copies untouched parts byte for byte).
import { Zip } from './zip.js';
import { Batcher, segmentsOf, segText, applySegment, parseXml, serializeXml, insertOrdered, isRtl, regionTag, outName, checkAbort } from './common.js';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

// Schema order of children (CT_RPr, CT_PPr) — Word rejects files with elements out of order.
const RPR_ORDER = ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath', 'rPrChange'];
const PPR_ORDER = ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'];
const CJK = /^(zh|ja|ko)/;

const elems = (root, ns, name) => Array.from(root.getElementsByTagNameNS(ns, name));
const wEl = (doc, name) => doc.createElementNS(W, `w:${name}`);
const preserve = t => t.setAttributeNS(XML_NS, 'xml:space', 'preserve');

function setWLang(lang, to) {
  const tag = regionTag(to);
  if (CJK.test(to)) lang.setAttributeNS(W, 'w:eastAsia', tag);
  else if (isRtl(to)) lang.setAttributeNS(W, 'w:bidi', tag);
  else lang.setAttributeNS(W, 'w:val', tag);
}

function child(parent, ns, name) {
  for (const c of parent.children) if (c.namespaceURI === ns && c.localName === name) return c;
  return null;
}

// ------------------------------------------------------------------------------- DOCX
const WORD_PARTS = /^word\/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$/;
const docxSeg = p => segmentsOf(p, {
  isText: n => n.nodeType === 1 && n.namespaceURI === W && n.localName === 't',
  isBreak: n => n.nodeType === 1 && n.namespaceURI === W && /^(tab|br|cr|ptab)$/.test(n.localName),
  // nested paragraphs (text boxes) are their own paragraphs; field codes and deletions are not text
  skip: n => n.nodeType === 1 && ((n.namespaceURI === W && /^(p|txbxContent|fldSimple|del|instrText|delText)$/.test(n.localName)) || n.localName === 'AlternateContent'),
});

function markWordParagraph(p, to, force) {
  const rtl = isRtl(to);
  const doc = p.ownerDocument;
  if (rtl) {
    let pPr = child(p, W, 'pPr');
    if (!pPr) pPr = p.insertBefore(wEl(doc, 'pPr'), p.firstChild);
    if (!child(pPr, W, 'bidi')) insertOrdered(pPr, wEl(doc, 'bidi'), PPR_ORDER);
  }
  for (const r of elems(p, W, 'r')) {
    if (!child(r, W, 't')) continue;
    let rPr = child(r, W, 'rPr');
    if (!rPr && !rtl && !force) continue;
    if (!rPr) rPr = r.insertBefore(wEl(doc, 'rPr'), r.firstChild);
    let lang = child(rPr, W, 'lang');
    if (!lang && (force || rtl)) lang = insertOrdered(rPr, wEl(doc, 'lang'), RPR_ORDER);
    if (lang) setWLang(lang, to);
    if (rtl && !child(rPr, W, 'rtl')) insertOrdered(rPr, wEl(doc, 'rtl'), RPR_ORDER);
  }
}

// a copy of a paragraph that can sit next to the original without duplicate ids/anchors
function cleanClone(p) {
  const c = p.cloneNode(true);
  const drop = /^(bookmarkStart|bookmarkEnd|commentRangeStart|commentRangeEnd|commentReference|footnoteReference|endnoteReference|drawing|pict|object|permStart|permEnd)$/;
  for (const el of Array.from(c.getElementsByTagName('*'))) {
    if ((el.namespaceURI === W && drop.test(el.localName)) || el.localName === 'AlternateContent') el.remove();
  }
  for (const a of Array.from(c.attributes)) if (/^(paraId|textId|rsidR|rsidRDefault|rsidRPr|rsidP)$/.test(a.localName)) c.removeAttributeNode(a);
  return c;
}

export async function translateDocx(input, opts) {
  return ooxml(input, opts, 'docx', async (zip, b, collect) => {
    const parts = zip.names().filter(n => WORD_PARTS.test(n));
    const docs = [];
    for (const name of parts) {
      const src = await zip.text(name);
      const doc = parseXml(src);
      const paras = elems(doc, W, 'p');
      for (const p of paras) for (const seg of docxSeg(p)) collect(segText(seg));
      docs.push({ name, src, doc, paras });
    }
    return async () => {
      for (const { name, src, doc, paras } of docs) {
        let changed = false;
        for (const p of paras) {
          const segs = docxSeg(p);
          if (!segs.some(s => b.has(segText(s)))) continue;
          let target = p;
          if (b.mode === 'bilingual') {
            target = cleanClone(p);
            // the section break belongs after the last paragraph of the section
            const sect = child(child(p, W, 'pPr') || p, W, 'sectPr');
            if (sect) sect.remove();
            else { const s2 = child(child(target, W, 'pPr') || target, W, 'sectPr'); s2?.remove(); }
            p.after(target);
          }
          for (const seg of docxSeg(target)) if (applySegment(seg, b)) seg.forEach(preserve);
          markWordParagraph(target, b.to, b.mode === 'bilingual');
          changed = true;
        }
        if (changed) zip.set(name, serializeXml(doc, src));
      }
      // document language (spell checking, hyphenation, fonts)
      for (const name of ['word/styles.xml', 'word/settings.xml']) {
        const src = await zip.text(name);
        if (!src) continue;
        const doc = parseXml(src);
        if (name.endsWith('styles.xml')) {
          const rPrDef = doc.getElementsByTagNameNS(W, 'rPrDefault')[0];
          let rPr = rPrDef && child(rPrDef, W, 'rPr');
          if (rPrDef && !rPr) rPr = rPrDef.appendChild(wEl(doc, 'rPr'));
          if (rPr && b.mode !== 'bilingual') {
            const lang = child(rPr, W, 'lang') || insertOrdered(rPr, wEl(doc, 'lang'), RPR_ORDER);
            setWLang(lang, b.to);
          }
          if (b.mode !== 'bilingual') for (const l of elems(doc, W, 'lang')) setWLang(l, b.to);
        } else {
          const tfl = doc.getElementsByTagNameNS(W, 'themeFontLang')[0];
          if (tfl && b.mode !== 'bilingual') setWLang(tfl, b.to);
        }
        zip.set(name, serializeXml(doc, src));
      }
    };
  });
}

// ------------------------------------------------------------------------------- PPTX
const PPT_PARTS = /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+|diagrams\/(data|drawing)\d+|charts\/chart\d+)\.xml$/;
const aSeg = p => segmentsOf(p, {
  isText: n => n.nodeType === 1 && n.namespaceURI === A && n.localName === 't',
  isBreak: n => n.nodeType === 1 && n.namespaceURI === A && n.localName === 'br',
  skip: n => n.nodeType === 1 && n.namespaceURI === A && /^(fld|p)$/.test(n.localName),
});

function markDrawingParagraph(p, to) {
  const doc = p.ownerDocument;
  const pre = p.prefix ? p.prefix + ':' : '';
  if (isRtl(to)) {
    let pPr = child(p, A, 'pPr');
    if (!pPr) pPr = p.insertBefore(doc.createElementNS(A, pre + 'pPr'), p.firstChild);
    pPr.setAttribute('rtl', '1');
  }
  const tag = regionTag(to);
  for (const r of elems(p, A, 'r')) {
    let rPr = child(r, A, 'rPr');
    if (!rPr) rPr = r.insertBefore(doc.createElementNS(A, pre + 'rPr'), r.firstChild);
    rPr.setAttribute('lang', tag);
    if (CJK.test(to)) rPr.setAttribute('altLang', tag);
  }
  const end = child(p, A, 'endParaRPr');
  if (end) end.setAttribute('lang', tag);
}

export async function translatePptx(input, opts) {
  return ooxml(input, opts, 'pptx', async (zip, b, collect) => {
    const docs = [];
    for (const name of zip.names().filter(n => PPT_PARTS.test(n))) {
      const src = await zip.text(name);
      const doc = parseXml(src);
      const paras = elems(doc, A, 'p');
      for (const p of paras) for (const seg of aSeg(p)) collect(segText(seg));
      docs.push({ name, src, doc, paras });
    }
    return async () => {
      for (const { name, src, doc, paras } of docs) {
        let changed = false;
        const grown = new Set();
        for (const p of paras) {
          if (!aSeg(p).some(s => b.has(segText(s)))) continue;
          let target = p;
          if (b.mode === 'bilingual') { target = p.cloneNode(true); p.after(target); grown.add(p.parentNode); }
          for (const seg of aSeg(target)) applySegment(seg, b);
          markDrawingParagraph(target, b.to);
          changed = true;
        }
        // twice the text in the same boxes: let "shrink text on overflow" boxes start smaller
        for (const body of grown) {
          const fit = body.getElementsByTagNameNS(A, 'normAutofit')[0];
          if (fit && !(fit.hasAttribute('fontScale') && +fit.getAttribute('fontScale') < 70000)) { fit.setAttribute('fontScale', '70000'); fit.setAttribute('lnSpcReduction', '10000'); }
        }
        if (changed) zip.set(name, serializeXml(doc, src));
      }
    };
  });
}

// ------------------------------------------------------------------------------- XLSX
// Text lives in the shared string table (<si>), inline strings (<is>) and comments (<text>).
// Numbers, dates and formulas are separate cell values, which are never read or written.
const XL_PARTS = /^xl\/(sharedStrings|worksheets\/sheet\d+|comments\d*)\.xml$/;
const xlSeg = si => segmentsOf(si, {
  isText: n => n.nodeType === 1 && n.namespaceURI === S && n.localName === 't',
  skip: n => n.nodeType === 1 && n.namespaceURI === S && /^(rPh|phoneticPr)$/.test(n.localName),
});

export async function translateXlsx(input, opts) {
  return ooxml(input, opts, 'xlsx', async (zip, b, collect) => {
    const docs = [];
    for (const name of zip.names().filter(n => XL_PARTS.test(n))) {
      const src = await zip.text(name);
      const doc = parseXml(src);
      const items = [...elems(doc, S, 'si'), ...elems(doc, S, 'is'), ...(name.includes('comments') ? elems(doc, S, 'text') : [])];
      if (!items.length) continue;
      for (const it of items) for (const seg of xlSeg(it)) collect(segText(seg));
      docs.push({ name, src, doc, items });
    }
    return async () => {
      for (const { name, src, doc, items } of docs) {
        let changed = false;
        for (const it of items) {
          for (const seg of xlSeg(it)) {
            const text = segText(seg);
            if (!b.has(text)) continue;
            if (b.mode === 'bilingual') {
              const last = seg[seg.length - 1];
              last.textContent += '\n' + b.get(text).trim();
            } else applySegment(seg, b);
            seg.forEach(preserve);
            changed = true;
          }
        }
        if (changed) zip.set(name, serializeXml(doc, src));
      }
    };
  });
}

// ------------------------------------------------------------------------------- shared
async function ooxml(input, { translate, mode = 'replace', to, name, onProgress, signal } = {}, kind, prepare) {
  const zip = await Zip.read(input);
  if (!zip.has('[Content_Types].xml')) throw new Error('This file isn’t a valid Office document.');
  const b = new Batcher({ translate, signal, onProgress });
  b.mode = mode; b.to = to;
  const apply = await prepare(zip, b, t => b.add(t));
  checkAbort(signal);
  if (!b.size) throw new Error('There’s no text to translate in this document.');
  const segments = b.size, chars = b.chars;
  await b.run();
  await apply();
  checkAbort(signal);
  const blob = await zip.toBlob(MIME[kind]);
  return { blob, name: outName(name || `document.${kind}`, to, kind), stats: { segments, chars } };
}
