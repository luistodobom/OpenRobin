// One-time: downloads Gemini Nano + a few translation packs into test/.profile-nano.
import { chromium } from 'playwright';
import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { CHROME } from './chrome.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const port = 9100;
const proc = spawn(CHROME, [`--user-data-dir=${path.join(here, '.profile-nano')}`, `--remote-debugging-port=${port}`, '--no-first-run', '--headless=new', 'https://example.com'], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 3000));
const b = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = b.contexts()[0].pages()[0];
await page.waitForLoadState();
const pairs = [['en', 'es'], ['en', 'pt'], ['en', 'fr'], ['fr', 'en'], ['es', 'en'], ['en', 'ar'], ['de', 'en'], ['en', 'de'], ['en', 'ja']];
// Downloads need a user gesture: one click per create() call.
await page.evaluate(() => { document.body.innerHTML = '<button id=b style="position:fixed;inset:0">go</button>'; });
const out = {};
const viaClick = async (code, arg) => {
  await page.evaluate(([c, a]) => { window.__r = null; document.getElementById('b').onclick = () => { window.__r = new Function('a', `return (${c})(a)`)(a).then(v => (window.__r = { v }), e => (window.__r = { e: e.message })); }; }, [code.toString(), arg]);
  await page.click('#b');
  for (;;) { const r = await page.evaluate(() => window.__r); if (r && (r.v !== undefined || r.e)) return r; await new Promise(r => setTimeout(r, 500)); }
};
out.lm = await viaClick(async () => { await LanguageModel.create(); return LanguageModel.availability(); });
for (const [s, t] of pairs) out[`${s}>${t}`] = await viaClick(async ([s, t]) => { await Translator.create({ sourceLanguage: s, targetLanguage: t }); return Translator.availability({ sourceLanguage: s, targetLanguage: t }); }, [s, t]);
out.ld = await viaClick(async () => { await LanguageDetector.create(); return 'ok'; });
console.log(out);
await b.close(); proc.kill();
