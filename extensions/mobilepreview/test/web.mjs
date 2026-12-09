// Real public sites, as listed in SPEC.md. For each: does it display on every device, does the
// page see the device (width, user agent), does drag-scrolling work. Screenshots go to
// test/out/web-*.png — look at them.
//
//   node test/web.mjs [--only=wiki]
import fs from 'fs';
import { launch, openPreview, waitLoaded, deviceFrames, pointIn, out, sleep } from './lib.mjs';

const SITES = {
  wikipedia: 'https://en.wikipedia.org/wiki/Smartphone',
  mdn: 'https://developer.mozilla.org/en-US/docs/Web/CSS/Media_queries',
  github: 'https://github.com/luistodobom/OpenRobin',
  hn: 'https://news.ycombinator.com/',
  bbc: 'https://www.bbc.com/news',
  tailwind: 'https://tailwindcss.com/',
  webdev: 'https://web.dev/',
  google: 'https://www.google.com/',
  osm: 'https://www.openstreetmap.org/',
  bootstrap: 'https://getbootstrap.com/',
};
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
const L = await launch({ name: 'web', viewport: { width: 1440, height: 900 } });
const devices = [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }, { id: 'ipad-mini' }];
const results = {};
for (const [name, url] of Object.entries(SITES)) {
  if (only && !name.includes(only)) continue;
  const r = results[name] = { url };
  const p = await openPreview(L, url, { devices, wait: false });
  try { await waitLoaded(p, 30000); } catch { r.timeout = true; }
  await sleep(2500);
  const st = await p.evaluate(() => mobilePreview.instances.map(i => ({ dev: i.dev.name, loaded: i.loaded, url: i.url, msg: i.slot.querySelector('.msg')?.innerText || '' })));
  r.devices = st;
  const fr = await deviceFrames(p);
  r.seen = [];
  for (const f of fr) r.seen.push(await f.evaluate(() => ({ iw: innerWidth, ua: navigator.userAgent.slice(13, 40), scrollW: document.scrollingElement?.scrollWidth, title: document.title.slice(0, 40) })).catch(e => ({ err: e.message.slice(0, 60) })));
  // Drag to scroll on the iPhone.
  try {
    const box = await p.locator('.dev iframe').first().boundingBox();
    const y0 = await fr[0].evaluate(() => scrollY);
    const cx = box.x + box.width / 2, cy = box.y + box.height * 0.75;
    await p.mouse.move(cx, cy); await p.mouse.down();
    for (let k = 1; k <= 8; k++) { await p.mouse.move(cx, cy - k * 25); await sleep(10); }
    await p.mouse.up(); await sleep(900);
    r.dragScroll = [y0, await fr[0].evaluate(() => scrollY)];
    r.synced = await Promise.all(fr.map(f => f.evaluate(() => Math.round(scrollY)).catch(() => -1)));
  } catch (e) { r.dragErr = e.message.slice(0, 80); }
  await fr[0].evaluate(() => scrollTo(0, 0)).catch(() => {}); await sleep(600);
  await p.screenshot({ path: `${out}/web-${name}.png` });
  console.log(name, JSON.stringify({ loaded: st.map(s => s.loaded ? 'ok' : s.msg ? 'MSG' : 'no'), urls: st.map(s => s.url.replace(/^https?:\/\//, '').slice(0, 40)), iw: r.seen.map(s => s.iw), sw: r.seen.map(s => s.scrollW), drag: r.dragScroll, synced: r.synced }));
  await p.close();
}
fs.writeFileSync(`${out}/web-results.json`, JSON.stringify(results, null, 2));
await L.ctx.close();
