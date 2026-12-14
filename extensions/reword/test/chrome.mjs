// Launches the installed Google Chrome (branded Chrome ignores --load-extension, so the
// extension is loaded over CDP with Extensions.loadUnpacked) with a fresh profile that is an
// APFS copy-on-write clone of test/.profile-nano, which already holds Gemini Nano (~4 GB).
// First time: run `node test/setup-nano.mjs` to download the model into that profile.
import { chromium } from 'playwright';
import { spawn, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export async function launch({ ext = path.join(here, '..', 'dist', 'chrome'), headless = true, name = 'run', grantHosts = false } = {}) {
  const base = path.join(here, '.profile-nano');
  const prof = path.join(here, `.profile-${name}-${process.pid}`);
  fs.rmSync(prof, { recursive: true, force: true });
  if (fs.existsSync(base)) execFileSync('cp', ['-cR', base, prof]);
  for (const f of ['SingletonLock', 'SingletonSocket', 'SingletonCookie', 'DevToolsActivePort']) { try { fs.unlinkSync(path.join(prof, f)); } catch {} }
  const port = 9200 + Math.floor(Math.random() * 700);
  const proc = spawn(CHROME, [`--user-data-dir=${prof}`, `--remote-debugging-port=${port}`, '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check',
    '--window-size=1280,800', ...(headless ? ['--headless=new'] : []), 'about:blank'], { stdio: 'ignore' });
  let browser;
  for (let i = 0; i < 40 && !browser; i++) { await new Promise(r => setTimeout(r, 250)); browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); }
  const cdp = await browser.newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: ext });
  const ctx = browser.contexts()[0];
  let sw;
  for (let i = 0; i < 60 && !sw; i++) { sw = ctx.serviceWorkers().find(w => w.url().includes(id)); if (!sw) await new Promise(r => setTimeout(r, 200)); }
  const close = async () => { await browser.close().catch(() => {}); proc.kill(); await new Promise(r => setTimeout(r, 300)); fs.rmSync(prof, { recursive: true, force: true }); };
  return { browser, ctx, sw, id, url: p => `chrome-extension://${id}/${p}`, close };
}

// Read ReWord's in-page UI (its shadow root is open).
export const ui = (page, fn, arg) => page.evaluate(([f, a]) => {
  const root = document.querySelector('reword-ui')?.shadowRoot;
  return new Function('root', 'arg', `return (${f})(root, arg)`)(root, a);
}, [fn.toString(), arg]);
