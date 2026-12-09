// Languages offered as translation targets (BCP 47). Names come from Intl.DisplayNames in the
// user's own language. The list is the union of what Chrome's Translator, Apple's model and
// Gemma handle well; an engine that can't do a pair says so when asked (see lib/ai.js).
export const LANGS = ['ar', 'bg', 'bn', 'ca', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fa', 'fi', 'fil', 'fr', 'he', 'hi', 'hr', 'hu', 'id', 'it', 'ja', 'kn', 'ko', 'lt', 'lv', 'mr', 'ms', 'nb', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sr', 'sv', 'sw', 'ta', 'te', 'th', 'tr', 'uk', 'ur', 'vi', 'zh', 'zh-Hant'];
export const RTL = new Set(['ar', 'he', 'fa', 'ur', 'iw', 'ps', 'yi']);

const ui = (() => { try { return chrome.i18n.getUILanguage(); } catch { return navigator.language || 'en'; } })();
let names;
export function langName(code, inLang = ui) {
  if (!code) return '';
  try {
    names ||= new Intl.DisplayNames([inLang], { type: 'language' });
    const n = names.of(code === 'zh' ? 'zh-Hans' : code);
    return n ? n[0].toLocaleUpperCase(inLang) + n.slice(1) : code;
  } catch { return code; }
}
// Normalise codes from detectors/pages ("pt-BR" → "pt", "iw" → "he", "zh-TW" → "zh-Hant").
export function normLang(code) {
  if (!code) return '';
  const c = String(code).replace('_', '-');
  const [b, r = ''] = c.split('-');
  const l = b.toLowerCase();
  if (l === 'iw') return 'he';
  if (l === 'no' || l === 'nn') return 'nb';
  if (l === 'tl') return 'fil';
  if (l === 'zh') return /^(tw|hk|mo|hant)$/i.test(r) ? 'zh-Hant' : 'zh';
  return l;
}
export const sortedLangs = () => LANGS.map(c => ({ code: c, name: langName(c) })).sort((a, b) => a.name.localeCompare(b.name));
