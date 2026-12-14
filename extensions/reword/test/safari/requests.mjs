// Prints the test requests (one JSON per line) built from the real prompts in lib/prompts.js.
//   node requests.mjs [burst N]
import * as P from '../../extension/lib/prompts.js';

const rules = { clarity: true, fluency: true, passive: true, inclusive: true, informal: false, oxfordComma: false };
const para = 'Their going to the store tomorow, and they was hoping to buy some apple and a few banana. The meeting was attended by all of the people who were in the team.';
const reqs = [
  { op: 'status' },
  { op: 'generate', system: 'Reply in one short sentence.', prompt: 'What is the capital of Portugal?' },
  { op: 'generate', ...P.checkPrompt(para, { lang: 'en', dialect: 'en-US', oxfordComma: false }) },
  { op: 'generate', ...P.stylePrompt(para, { lang: 'en', dialect: 'en-US', rules }) },
  { op: 'generate', ...P.tonePrompt('I need this report on my desk by 5pm today. No excuses this time, we already missed two deadlines.') },
  { op: 'generate', ...P.definePrompt('bank', { sentence: 'We sat on the bank of the river.', lang: 'en' }) },
  { op: 'generate', ...P.translatePrompt(['Good morning!', 'Where is the train station?', 'The meeting starts at 10:00.'], { from: 'en', to: 'es' }) },
  { op: 'generate', ...P.detectPrompt('Ceci est une phrase écrite en français.') },
  { op: 'generate', ...P.rewritePrompt('hey can u send me the file asap thx', { style: 'formal', lang: 'en', dialect: 'en-US' }) },
  { op: 'detect', text: 'Ceci est une phrase écrite en français.' },
  { op: 'detect', text: 'Dies ist ein deutscher Satz über das Wetter.' },
  { op: 'canTranslate', from: 'en', to: 'es' },
  { op: 'canTranslate', from: 'fr', to: 'en' },
  { op: 'canTranslate', from: 'en', to: 'xx' },
  { op: 'translate', texts: ['Good morning!', '  Where is the train station? ', ''], from: 'en', to: 'es' },
  { op: 'translate', texts: ['Bonjour tout le monde.'], from: 'fr', to: 'en' },
  { op: 'generate', system: 'Repeat the text.', prompt: 'lorem ipsum dolor sit amet '.repeat(800) },
  // a schema type ReWordModel can't convert → plain prompting + JSON extraction
  { op: 'generate', system: 'Name a colour and a number.', prompt: 'Go.', schema: { type: 'object', properties: { colour: { type: 'string' }, n: { type: 'weird' } }, required: ['colour', 'n'] } },
  { op: 'nope' },
];
if (process.argv[2] === 'burst') {
  const n = +process.argv[3] || 20;
  for (let i = 0; i < n; i++) console.log(JSON.stringify({ op: 'generate', ...P.checkPrompt(`Sentence number ${i}: i has went to the shop yesterday.`, { lang: 'en' }) }));
} else for (const r of reqs) console.log(JSON.stringify(r));
