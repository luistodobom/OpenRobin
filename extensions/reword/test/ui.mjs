// Screenshots of every extension page in light and dark (real Chrome, dist/chrome).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { launch } from './chrome.mjs';
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, 'out', 'ui');
fs.mkdirSync(out, { recursive: true });
execFileSync('node', [path.join(here, '..', 'scripts', 'build.mjs'), 'chrome'], { stdio: 'ignore' });
const { ctx, url, close } = await launch({ name: 'ui' });
const errors = [];
for (const scheme of ['light', 'dark']) {
  for (const [p, size] of [['popup.html', { width: 340, height: 460 }], ['options.html', { width: 1280, height: 1600 }], ['documents.html', { width: 1280, height: 800 }]]) {
    const pg = await ctx.newPage();
    pg.on('pageerror', e => errors.push(`${p}: ${e.message}`));
    pg.on('console', m => { if (m.type() === 'error') errors.push(`${p}: ${m.text()}`); });
    await pg.emulateMedia({ colorScheme: scheme });
    await pg.setViewportSize(size);
    await pg.goto(url(`pages/${p}`));
    await pg.waitForTimeout(1500);
    await pg.screenshot({ path: `${out}/${p.replace('.html', '')}-${scheme}.png`, fullPage: p === 'options.html' });
    await pg.close();
  }
}
console.log('errors:', errors);
await close();
