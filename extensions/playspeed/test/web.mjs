// Live-site checks of the shipped extension: on each real public page, wait for the player,
// then check the overlay, the speed keys, the toolbar popup and whether pitch can be applied
// (and is audible: the output isn't silent). Screenshots go to test/out/web-*.png.
//
//   node test/web.mjs [name ...] [--headed]
import fs from 'fs';
import path from 'path';
import { fixtureServer, buildExt, launch, agent, sleep, until, checker, out, DESKTOP_UA } from './lib.mjs';

const { server, base } = await fixtureServer();
const SITES = [
  { name: 'youtube', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
  // A real YouTube embed inside a third-party page (a local article page).
  { name: 'youtube-embed', url: `${base}/embed.html?EMBED_SRC=${encodeURIComponent('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ')}`, frame: /youtube(-nocookie)?\.com\/embed/ },
  { name: 'vimeo', url: 'https://vimeo.com/76979871' },
  { name: 'wikimedia', url: 'https://commons.wikimedia.org/wiki/File:Big_Buck_Bunny_4K.webm' },
  { name: 'archive-audio', url: 'https://archive.org/details/loc-jukebox-127520-1812-overture', audio: true },
  { name: 'ted', url: 'https://www.ted.com/talks/sir_ken_robinson_do_schools_kill_creativity' },
  { name: 'npr', url: 'https://www.npr.org/programs/morning-edition/nx-s1-6002431/morning-edition-for-december-3-2026', audio: true },
  { name: 'twitch', url: 'https://www.twitch.tv/' },
  { name: 'mdn-video', url: 'https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/video' , frame: /mdnplay|interactive-examples|mdn\.github/ },
];

const headed = process.argv.includes('--headed');
const only = process.argv.slice(2).filter(a => !a.startsWith('--'));
const ext = buildExt('.build-web');
const { results, check } = checker();
const { ctx, extId } = await launch('web', ext, { headless: !headed, userAgent: DESKTOP_UA });
const E = p => `chrome-extension://${extId}/pages/${p}`;

// Privacy-preserving answers to consent dialogs (never "accept all").
async function declineConsent(page) {
  for (const f of page.frames()) {
    for (const label of ['Reject all', 'Reject All', 'Decline', 'Only necessary', 'Necessary only', 'Refuse all', 'Continue without accepting', 'Reject']) {
      const b = f.getByRole('button', { name: label, exact: true }).first();
      if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await sleep(800); return true; }
    }
  }
  return false;
}

for (const site of SITES.filter(s => !only.length || only.includes(s.name))) {
  const page = await ctx.newPage();
  const tag = `[${site.name}]`;
  try {
    await page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(2500);
    await declineConsent(page);
    let frame = page.mainFrame();
    if (site.frame) {
      frame = await until(async () => page.frames().find(f => site.frame.test(f.url())), 15000) || frame;
      // Many embeds only create their <video> after a click (click-to-load players).
      const fe = await frame.frameElement().catch(() => null);
      await fe?.scrollIntoViewIfNeeded().catch(() => {});
      await sleep(500);
      const fb = await fe?.boundingBox();
      if (fb) { await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2); await sleep(2500); }
    }
    // Start playback the way a user would: a click on the player, or play() if that's not enough.
    const findMedia = ms => until(async () => { const x = await agent(frame, 'snapshot'); return x.hasMedia && (x.duration || x.time || !x.paused) ? x : null; }, ms);
    let snap = await findMedia(8000);
    if (!snap) {
      // Click-to-load players: press the page's own Play button.
      for (const f of [frame, ...page.frames()]) {
        const b = f.locator('button[aria-label*="Play" i], button[title*="Play" i], [role=button][aria-label*="Play" i], .vjs-big-play-button, .play-button').first();
        if (await b.isVisible().catch(() => false)) { await b.click({ timeout: 3000 }).catch(() => {}); break; }
      }
      snap = await findMedia(12000) || await until(async () => { const x = await agent(frame, 'snapshot'); return x.hasMedia ? x : null; }, 3000);
    }
    if (!snap) { check(`${tag} player found`, false, 'no <video>/<audio> found (bot wall or click-to-load player?)'); await page.screenshot({ path: path.join(out, `web-${site.name}.png`) }); continue; }
    check(`${tag} player found`, true, `${snap.isVideo ? 'video' : 'audio'} · ${snap.title.slice(0, 50)}`);
    await agent(frame, 'play');
    await sleep(2500);
    // keys
    const box = await agent(frame, 'videoRect');
    const off = site.frame ? await (await frame.frameElement()).boundingBox() : { x: 0, y: 0 };
    if (box && box.width > 160) {
      await page.mouse.move(off.x + box.x + box.width / 2, off.y + box.y + box.height / 2);
      await sleep(400);
      const ov = (await agent(frame, 'overlays')).find(o => o.shown);
      check(`${tag} overlay shown on the video`, !!ov, ov ? `${ov.text} at ${Math.round(ov.rect.x)},${Math.round(ov.rect.y)}` : '');
    }
    await agent(frame, 'act', 'faster'); await agent(frame, 'act', 'faster');
    await sleep(500);
    const rate = await agent(frame, 'rates');
    const live = !isFinite((await agent(frame, 'snapshot')).duration) || (await agent(frame, 'snapshot')).duration === 0;
    if (live && !rate.includes(1.5)) check(`${tag} live stream: the site holds 1× and PlaySpeed follows it`, (await agent(frame, 'snapshot')).speed === 1);
    else check(`${tag} speed 1.5× applied`, rate.includes(1.5), `rates ${rate.join(',')}`);
    // real key press on the page (focus the page body area first)
    if (box && box.width > 160 && !site.frame && !live) {
      await page.keyboard.press('+');
      await sleep(300);
      const r2 = (await agent(frame, 'snapshot')).speed;
      check(`${tag} “+” key on the page → 1.75×`, r2 === 1.75, `speed ${r2}`);
    }
    // pitch
    await agent(frame, 'patch', { semis: 3 });
    await sleep(2500);
    const s = await agent(frame, 'snapshot');
    const pk = await agent(frame, 'peak');
    if (!s.fx.ok || !pk) console.log(JSON.stringify(await agent(frame, 'media')));
    if (s.fx.ok) check(`${tag} pitch +3 applied and audible`, pk && pk.routed && pk.db > -110, JSON.stringify({ fx: s.fx, db: pk?.db, src: pk?.src, co: pk?.co, playing: !s.paused }));
    else check(`${tag} pitch unavailable is explained (not silenced)`, ['cors', 'protected'].includes(s.fx.reason) && !pk, s.fx.reason);
    // popup
    const id = (await until(() => agent(frame, 'ident')))?.tabId;
    const pop = await ctx.newPage();
    await pop.addInitScript(id => { const q = chrome.tabs.query.bind(chrome.tabs); chrome.tabs.query = async i => i?.active ? [{ id }] : q(i); }, id);
    await pop.setViewportSize({ width: 360, height: 600 });
    await pop.goto(E('panel.html'));
    const ok = await pop.waitForSelector('#main:not([hidden])', { timeout: 6000 }).then(() => true, () => false);
    check(`${tag} toolbar popup controls the player`, ok && (await pop.locator('#speedOut').textContent()).startsWith('1.'), ok ? await pop.locator('#title').textContent() : '');
    await pop.screenshot({ path: path.join(out, `web-${site.name}-popup.png`) });
    await pop.close();
    await page.bringToFront();
    if (box && box.width > 160) await page.mouse.move(off.x + box.x + box.width / 2, off.y + box.y + box.height / 2);
    await sleep(300);
    await page.screenshot({ path: path.join(out, `web-${site.name}.png`) });
    await agent(frame, 'act', 'resetAll');
    await sleep(300);
    const back = await agent(frame, 'rates');
    check(`${tag} reset puts 1× back`, back.every(r => r === 1), back.join(','));
  } catch (e) {
    check(`${tag} finished`, false, e.message.split('\n')[0]);
    await page.screenshot({ path: path.join(out, `web-${site.name}.png`) }).catch(() => {});
  } finally {
    await page.close().catch(() => {});
  }
}
fs.writeFileSync(path.join(out, 'web-results.json'), JSON.stringify(results, null, 2));
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
await ctx.close();
server.close();
process.exitCode = failed ? 1 : 0;
