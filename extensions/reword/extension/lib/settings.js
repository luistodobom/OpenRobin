// Central definition of user settings and their defaults (storage.sync), plus the personal
// dictionary and per-site switches, which are also synced.
const uiLang = (() => { try { return (chrome.i18n?.getUILanguage?.() || navigator.language || 'en'); } catch { return 'en'; } })();
const base = uiLang.split('-')[0].toLowerCase();
const region = (uiLang.split('-')[1] || '').toUpperCase();

export const DIALECTS = { 'en-US': 'American English', 'en-GB': 'British English', 'en-CA': 'Canadian English', 'en-AU': 'Australian English', 'en-IN': 'Indian English' };
const defaultDialect = base === 'en' && DIALECTS[`en-${region}`] ? `en-${region}` : (region === 'UK' ? 'en-GB' : 'en-US');

export const RULES = {
  clarity: { label: 'Clarity and wordiness', help: 'Suggest shorter, clearer ways to say the same thing.' },
  fluency: { label: 'Fluency', help: 'Make phrasing sound natural to native speakers.' },
  passive: { label: 'Passive voice', help: 'Suggest the active voice when it reads better.' },
  inclusive: { label: 'Inclusive language', help: 'Point out wording that may exclude or offend people.' },
  informal: { label: 'Informal language', help: 'Flag slang and contractions in formal writing.' },
  oxfordComma: { label: 'Oxford comma', help: 'Add a comma before “and” or “or” in lists of three or more.' },
};

export const DEFAULTS = {
  // Writing
  checkEnabled: true,        // underline mistakes as you type
  styleSuggestions: true,    // second pass: clarity, fluency, tone (blue underlines)
  dialect: defaultDialect,
  rules: { clarity: true, fluency: true, passive: true, inclusive: true, informal: false, oxfordComma: false },
  showButton: true,          // the ReWord button in the corner of text fields
  defineOnDoubleClick: false,// a small definition card when you double-click a word on a page
  selectionBubble: true,     // the bubble with Translate / Rewrite when you select text

  // Translation
  targetLang: base === 'zh' ? (region === 'TW' || region === 'HK' ? 'zh-Hant' : 'zh') : base,
  pageMode: 'bilingual',     // bilingual | replace
  neverTranslate: [],        // language codes never offered for page translation
  subtitles: true,           // bilingual subtitles on videos
  docMode: 'replace',        // replace | bilingual (documents)

  citeStyle: 'apa',          // apa | mla | chicago
  toolbarIcon: 'black',      // black | white (Chrome doesn't expose the toolbar colour)
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  const s = { ...DEFAULTS, ...stored };
  s.rules = { ...DEFAULTS.rules, ...(stored.rules || {}) };
  return s;
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}

// Personal dictionary (words never flagged) and sites where checking is off. Each in its
// own key so the 8 KB per-item sync quota isn't shared with the rest.
export async function getDictionary() {
  const { dictionary = [] } = await chrome.storage.sync.get('dictionary');
  return dictionary;
}
export async function addToDictionary(word) {
  const d = await getDictionary();
  if (!d.includes(word)) { d.push(word); d.sort((a, b) => a.localeCompare(b)); await chrome.storage.sync.set({ dictionary: d }); }
}
export async function removeFromDictionary(word) {
  const d = (await getDictionary()).filter(w => w !== word);
  await chrome.storage.sync.set({ dictionary: d });
}
export async function getDisabledSites() {
  const { disabledSites = [] } = await chrome.storage.sync.get('disabledSites');
  return disabledSites;
}
export async function setSiteEnabled(host, on) {
  const list = new Set(await getDisabledSites());
  if (on) list.delete(host); else list.add(host);
  await chrome.storage.sync.set({ disabledSites: [...list].sort() });
}
