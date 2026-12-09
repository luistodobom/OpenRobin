// Chrome Web Store listing screenshots (1280×800) of the real extension on public pages.
// Usage: node scripts/store-screenshots.mjs  →  marketing/screenshots/*.png
import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'marketing', 'screenshots');
const tmp = path.join(root, 'test', '.store-shots');
const ext = path.join(tmp, 'ext');
fs.rmSync(tmp, { recursive: true, force: true });
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'extension'), ext, { recursive: true });
const mf = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json'), 'utf8'));
mf.host_permissions = ['<all_urls>']; // headless has no toolbar click or permission prompt
fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(mf));

// Neutral public pages with no ads or banners, and not the ones used in testing.
const PAGES = {
  article: 'https://en.wikipedia.org/wiki/Lighthouse',
  docs: 'https://docs.python.org/3/tutorial/introduction.html',
};
const W = 1280, H = 800;

const ctx = await chromium.launchPersistentContext(path.join(tmp, 'profile'), {
  channel: 'chromium', headless: true, viewport: { width: W, height: H }, deviceScaleFactor: 1,
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
});
let [sw] = ctx.serviceWorkers(); if (!sw) sw = await ctx.waitForEvent('serviceworker');
const extId = sw.url().split('/')[2];
const E = p => `chrome-extension://${extId}/pages/${p}`;

async function preview(url, devices, scheme = 'light') {
  await sw.evaluate(d => chrome.storage.local.set({ layout: { devices: d, zoom: 'fit' } }), devices);
  const p = await ctx.newPage();
  await p.emulateMedia({ colorScheme: scheme });
  await p.goto(E(`preview.html?url=${encodeURIComponent(url)}`));
  await p.waitForFunction(() => window.mobilePreview?.instances.length && window.mobilePreview.instances.every(i => i.loaded), null, { timeout: 30000 });
  await p.waitForTimeout(2500); // fonts, images, theme colour
  return p;
}
const shot = (p, name) => p.screenshot({ path: path.join(out, name) });

// Close "get our app" banners the way a visitor would, with the banner's own close button.
// (Wikipedia's campaign banners load a few seconds after the page.)
async function closeAppBanners(p) {
  await p.waitForTimeout(5000);
  for (const f of p.frames()) {
    if (f === p.mainFrame()) continue;
    const n = await f.evaluate(() => {
      const close = [...document.querySelectorAll('#centralNotice [class*="close" i], #centralNotice [aria-label*="close" i]')]
        .filter(e => e.offsetWidth);
      close.at(-1)?.click();
      return close.length;
    }).catch(() => 0);
    if (n) console.log('closed a banner in', f.url());
  }
  await p.waitForTimeout(800);
}

// 1. The main view: one page on a phone, an Android phone and a tablet at once.
let p = await preview(PAGES.article, [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }, { id: 'ipad-mini' }]);
await closeAppBanners(p);
await shot(p, '1-devices.png');
await p.close();

// 2. The device picker: 70+ phones, tablets, laptops and your own sizes.
p = await preview(PAGES.docs, [{ id: 'iphone-16-pro' }, { id: 'galaxy-s25' }]);
await p.click('#addBtn');
await p.fill('#pickerQ', '');
await p.waitForTimeout(400);
await shot(p, '2-picker.png');
await p.close();

// 3. Responsive size you drag to any width, next to a phone in landscape.
p = await preview(PAGES.docs, [{ id: 'responsive', w: 640, h: 820 }, { id: 'galaxy-s25', landscape: true }]);
await shot(p, '3-responsive.png');
await p.close();

// 4. Dark mode, with the screenshot menu open.
p = await preview(PAGES.article, [{ id: 'galaxy-s25' }, { id: 'iphone-16-pro' }], 'dark');
await closeAppBanners(p);
await p.click('#shotAllBtn');
await p.waitForTimeout(400);
await shot(p, '4-dark.png');
await p.close();

await ctx.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('wrote', fs.readdirSync(out).join(', '));
