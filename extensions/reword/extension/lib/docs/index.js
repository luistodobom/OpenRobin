// Document translation: picks the handler for a file by its extension. Every handler has the
// same shape:
//   translateX(fileOrArrayBuffer, { translate, mode, to, name, onProgress, signal }) → { blob, name, stats }
// where translate(texts: string[]) → Promise<string[]>, mode is 'replace' | 'bilingual',
// onProgress(0..1), and signal is an AbortSignal (Cancel).
// Handlers are loaded on demand, so pdf.js is only loaded for PDFs.
import { extOf } from './common.js';

const H = {
  docx: () => import('./ooxml.js').then(m => m.translateDocx),
  pptx: () => import('./ooxml.js').then(m => m.translatePptx),
  xlsx: () => import('./ooxml.js').then(m => m.translateXlsx),
  odt: () => import('./odf.js').then(m => m.translateOdf),
  odp: () => import('./odf.js').then(m => m.translateOdf),
  ods: () => import('./odf.js').then(m => m.translateOdf),
  epub: () => import('./html.js').then(m => m.translateEpub),
  html: () => import('./html.js').then(m => m.translateHtml),
  htm: () => import('./html.js').then(m => m.translateHtml),
  xhtml: () => import('./html.js').then(m => m.translateHtml),
  txt: () => import('./text.js').then(m => m.translateTxt),
  text: () => import('./text.js').then(m => m.translateTxt),
  md: () => import('./text.js').then(m => m.translateMarkdown),
  markdown: () => import('./text.js').then(m => m.translateMarkdown),
  srt: () => import('./text.js').then(m => m.translateSrt),
  vtt: () => import('./text.js').then(m => m.translateVtt),
  csv: () => import('./text.js').then(m => m.translateCsv),
  tsv: () => import('./text.js').then(m => m.translateCsv),
  pdf: () => import('./pdf.js').then(m => m.translatePdf),
};

export const EXTENSIONS = Object.keys(H);
export const ACCEPT = EXTENSIONS.map(e => '.' + e).join(',');
export const isSupported = name => extOf(name) in H;

export async function translateDocument(file, opts) {
  const ext = extOf(opts.name || file.name);
  const load = H[ext];
  if (!load) throw new Error('ReWord can’t translate this kind of file yet.');
  const fn = await load();
  return fn(file, { name: file.name, ...opts });
}

// Cheap look at a file before translating: page count for PDFs.
export async function inspectDocument(file) {
  if (extOf(file.name) !== 'pdf') return {};
  const { inspectPdf } = await import('./pdf.js');
  return inspectPdf(file);
}
