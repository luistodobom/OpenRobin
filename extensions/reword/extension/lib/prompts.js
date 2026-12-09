// Prompts shared by every engine. Each returns { system, prompt, schema? }; engines run them
// (lib/engines/*) and lib/ai.js parses the answer. Small on-device models do best with short,
// concrete instructions, a single job per prompt and, for structured answers, a JSON schema.
import { DIALECTS, RULES } from './settings.js';
import { langName } from './languages.js';

const inLang = lang => lang ? ` The text is in ${langName(lang, 'en')}; keep it in ${langName(lang, 'en')}.` : '';
const dialectNote = (lang, dialect) => (!lang || lang === 'en') && DIALECTS[dialect] ? ` Use ${DIALECTS[dialect]} spelling and conventions.` : '';

export function checkPrompt(text, { lang, dialect, oxfordComma }) {
  return {
    system: 'You are a meticulous proofreader. Correct spelling, grammar, punctuation and capitalization errors in the user\'s text. ' +
      'Keep the original wording, tone and formatting, including line breaks; do not rephrase sentences that are already correct, do not add or remove content. ' +
      (oxfordComma ? 'Use the Oxford comma in lists of three or more. ' : '') +
      'Reply with only the corrected text, nothing else.' + inLang(lang) + dialectNote(lang, dialect),
    prompt: text,
  };
}

const STYLE_SCHEMA = {
  type: 'object',
  properties: {
    suggestions: {
      type: 'array', maxItems: 6,
      items: {
        type: 'object',
        properties: {
          original: { type: 'string', description: 'exact words copied from the text' },
          replacement: { type: 'string' },
          category: { type: 'string', enum: ['clarity', 'fluency', 'passive', 'inclusive', 'informal', 'tone'] },
          reason: { type: 'string', description: 'one short sentence' },
        },
        required: ['original', 'replacement', 'category', 'reason'],
      },
    },
  },
  required: ['suggestions'],
};

export function stylePrompt(text, { lang, dialect, rules }) {
  const on = Object.entries(RULES).filter(([k]) => rules[k] && k !== 'oxfordComma').map(([k, r]) => `- ${k}: ${r.help}`);
  return {
    system: 'You are an editor. Suggest a few improvements to the user\'s text, only where they clearly help. ' +
      'Each suggestion replaces a short phrase (at most one sentence) copied exactly from the text. Ignore spelling and grammar mistakes. ' +
      'Allowed categories:\n' + on.join('\n') + '\nIf the text is already good, return an empty list.' + inLang(lang) + dialectNote(lang, dialect),
    prompt: text,
    schema: STYLE_SCHEMA,
  };
}

export const REWRITE_STYLES = {
  improve: { label: 'Improve it', ask: 'Improve the writing: make it clearer, more fluent and more engaging, keeping the meaning and roughly the length.' },
  fix: { label: 'Fix mistakes', ask: 'Correct only spelling, grammar and punctuation. Keep everything else.' },
  shorten: { label: 'Shorten it', ask: 'Make it shorter and more concise, keeping the key points.' },
  expand: { label: 'Expand it', ask: 'Make it longer and more detailed, keeping the meaning and tone.' },
  formal: { label: 'More formal', ask: 'Rewrite it in a more formal, professional tone.' },
  casual: { label: 'More casual', ask: 'Rewrite it in a more casual, relaxed tone.' },
  friendly: { label: 'Friendlier', ask: 'Rewrite it to sound warmer and friendlier.' },
  confident: { label: 'More confident', ask: 'Rewrite it to sound more confident and assertive; remove hedging words.' },
  simplify: { label: 'Simplify', ask: 'Rewrite it in plain, simple language that anyone can understand.' },
  fluent: { label: 'Sound fluent', ask: 'Rewrite it so it sounds natural to a native speaker.' },
  human: { label: 'Sound more human', ask: 'Rewrite it so it sounds natural and personal, like a person wrote it, not a machine. Vary sentence length; avoid clichés.' },
  bullets: { label: 'Make a list', ask: 'Turn it into a short bulleted list using "- " at the start of each line.' },
};

export function rewritePrompt(text, { style, custom, lang, dialect }) {
  const ask = custom || REWRITE_STYLES[style]?.ask || REWRITE_STYLES.improve.ask;
  return {
    system: 'You rewrite text as asked. Reply with only the rewritten text: no preamble, no quotes, no explanation.' + inLang(lang) + dialectNote(lang, dialect),
    prompt: `${ask}\n\nText:\n${text}`,
  };
}

export function writePrompt(instruction, { context, lang, dialect }) {
  return {
    system: 'You are a writing assistant. Write exactly what the user asks for, ready to paste: no preamble, no notes, no placeholders like [Name] unless unavoidable.' +
      (lang ? ` Write in ${langName(lang, 'en')}.` : '') + dialectNote(lang, dialect),
    prompt: context ? `Context (the text already written, or the message being replied to):\n${context}\n\nTask: ${instruction}` : instruction,
  };
}

export const TONES = ['confident', 'friendly', 'formal', 'informal', 'neutral', 'optimistic', 'appreciative', 'urgent', 'concerned', 'direct', 'curious', 'apologetic', 'assertive', 'sad', 'angry', 'excited', 'worried', 'respectful'];
export function tonePrompt(text) {
  return {
    system: 'You describe how a text sounds to a reader. Pick up to three tones from the list, strongest first, and give one short sentence of advice (or none if it sounds fine).',
    prompt: text,
    schema: {
      type: 'object',
      properties: {
        tones: { type: 'array', maxItems: 3, items: { type: 'string', enum: TONES } },
        advice: { type: 'string' },
      },
      required: ['tones', 'advice'],
    },
  };
}

export function feedbackPrompt(text, { audience }) {
  return {
    system: 'You are a thoughtful reader. In 2–4 short bullet points, say how the reader is likely to react to this text and what one or two changes would improve it. Be specific and kind.',
    prompt: `${audience ? `Reader: ${audience}\n` : ''}Text:\n${text}`,
  };
}

export function definePrompt(word, { sentence, lang, answerLang }) {
  return {
    system: 'You are a dictionary. Define the word as it is used in the sentence, in one short sentence, and give up to 6 common synonyms that could replace it in that sentence.' +
      (answerLang ? ` Write the part of speech and the definition in ${langName(answerLang, 'en')}.` : '') +
      (lang ? ` Synonyms must be ${langName(lang, 'en')} words.` : ''),
    prompt: `Word: ${word}\nSentence: ${sentence || word}`,
    schema: {
      type: 'object',
      properties: {
        partOfSpeech: { type: 'string' },
        definition: { type: 'string' },
        synonyms: { type: 'array', maxItems: 6, items: { type: 'string' } },
      },
      required: ['partOfSpeech', 'definition', 'synonyms'],
    },
  };
}

export function explainPrompt(text, { lang }) {
  return {
    system: `Explain the meaning of the text for a learner, in ${langName(lang, 'en')}: what it says, and any idioms, slang or technical terms in it. Be brief (2–5 sentences).`,
    prompt: text,
  };
}

export function translatePrompt(texts, { from, to }) {
  const src = from ? langName(from, 'en') : 'the source language';
  return {
    system: `You are a professional translator. Translate each item from ${src} into ${langName(to, 'en')}. ` +
      'Keep meaning, tone, numbers, names, URLs, code and placeholders like {1} or <1> unchanged. Return exactly one translation per item, in the same order.',
    prompt: JSON.stringify({ items: texts }),
    schema: {
      type: 'object',
      properties: { translations: { type: 'array', minItems: texts.length, maxItems: texts.length, items: { type: 'string' } } },
      required: ['translations'],
    },
  };
}

export function detectPrompt(text) {
  return {
    system: 'Identify the language of the text. Answer with its ISO 639-1 code only.',
    prompt: text.slice(0, 400),
    schema: { type: 'object', properties: { code: { type: 'string' } }, required: ['code'] },
  };
}

// Parse a JSON answer, tolerating code fences or text around it (engines without schema
// enforcement sometimes add them).
export function parseJSON(s) {
  if (typeof s !== 'string') return s;
  try { return JSON.parse(s); } catch {}
  const m = s.match(/[{[][\s\S]*[}\]]/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  throw new Error('The model returned an unexpected answer.');
}

// Models sometimes wrap the answer in quotes or add "Here is…" lines; strip that.
export function cleanText(s, original = '') {
  let t = String(s ?? '').replace(/\r\n/g, '\n');
  t = t.replace(/^\s*(?:sure[,!.]?|okay[,!.]?|certainly[,!.]?)?\s*(?:here(?:'s| is| are)[^\n]*:)\s*\n+/i, '');
  t = t.replace(/^```[a-z]*\n([\s\S]*?)\n```$/i, '$1');
  if (/^".*"$/s.test(t.trim()) && !/^".*"$/s.test(original.trim())) t = t.trim().slice(1, -1);
  // keep the original's leading/trailing whitespace
  const lead = original.match(/^\s*/)[0], trail = original.match(/\s*$/)[0];
  return original ? lead + t.trim() + trail : t.trim();
}
