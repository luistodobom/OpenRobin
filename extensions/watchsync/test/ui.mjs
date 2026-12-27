// Screenshots of every WatchSync surface in light and dark: popup (idle, invite, in a party),
// settings, and the party sidebar with two people, chat, queue and the people list.
//   node test/ui.mjs
import fs from 'fs';
import path from 'path';
import { fixtureServer, buildExt, member, sleep, until, newRoom, out } from './lib.mjs';

const dir = path.join(out, 'ui');
fs.mkdirSync(dir, { recursive: true });
const { server, base } = await fixtureServer();
const ext = buildExt();
const errors = [];
// Real mouse click on an element inside the sidebar frame (Playwright can't locate frames that
// sit in a closed shadow root, so compute the position: the sidebar is docked right).
async function tap(page, frame, sel) {
  const r = await frame.$eval(sel, el => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, fw: innerWidth }; });
  const vw = page.viewportSize().width;
  // Hover first: the first event into an out-of-process frame can be spent on routing.
  await page.mouse.move(vw - r.fw + r.x - 10, r.y); await sleep(150);
  await page.mouse.click(vw - r.fw + r.x, r.y);
}

for (const scheme of ['light', 'dark']) {
  const A = await member(`ui-a-${scheme}`, ext, { scheme, headless: !process.env.HEADED });
  const B = await member(`ui-b-${scheme}`, ext, { scheme });
  await A.setProfile({ name: 'Ana', avatar: '🦊', color: '#0b57d0' });
  await B.setProfile({ name: 'Ben', avatar: '🐼', color: '#146c2e' });
  const pages = [];
  const open = async (m, p, size, tabUrl) => {
    const pg = await m.ctx.newPage();
    pg.on('pageerror', e => errors.push(`${scheme} ${p}: ${e.message}`));
    await pg.setViewportSize(size);
    if (tabUrl) {
      // A popup opened as a page sees itself as the active tab; point it at the video tab.
      const tabId = await m.tabId(m.page);
      await pg.addInitScript(([id, url]) => {
        const q = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.query = async o => (o?.active ? [{ id, url, title: 'Test clip', incognito: false }] : q(o));
      }, [tabId, tabUrl]);
    }
    await pg.goto(`chrome-extension://${m.extId}/pages/${p}`);
    await sleep(700);
    pages.push(pg);
    return pg;
  };

  await A.page.goto(`${base}/video.html`);
  // Popup, idle
  // Idle popups come from B: opening another page in A's browser stops headless Chromium
  // routing real mouse clicks into A's sidebar frame, which the taps below need.
  await B.page.goto(`${base}/video.html`);
  let pg = await open(B, 'popup.html', { width: 340, height: 300 }, `${base}/video.html`);
  await pg.screenshot({ path: `${dir}/popup-idle-${scheme}.png`, fullPage: true }); await pg.close();
  pg = await open(B, 'popup.html', { width: 340, height: 300 }, `${base}/video.html`);
  await pg.click('#joinToggle'); await sleep(200);
  await pg.screenshot({ path: `${dir}/popup-join-${scheme}.png`, fullPage: true }); await pg.close();

  // Party with two people
  await A.enter({ room: newRoom() });
  const fa = await A.frame();
  const invite = await fa.evaluate(() => wsParty.inviteUrl());
  pg = await open(B, 'popup.html', { width: 340, height: 300 }, invite);
  await pg.screenshot({ path: `${dir}/popup-invite-${scheme}.png`, fullPage: true }); await pg.close();
  await B.page.goto(invite);
  await B.enter({ invite });
  const fb = await B.frame();
  await until(async () => (await fa.evaluate(() => wsParty.mesh.connected.length)) === 1, 30000);
  await sleep(800);
  await A.page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 42; v.play(); });
  await sleep(1500);
  await fb.evaluate(() => wsParty.sendChat({ text: 'Ready when you are 🍿' }));
  await sleep(300);
  await fa.evaluate(() => wsParty.sendChat({ text: 'The *best* part starts at 1:24, watch the bird' }));
  await sleep(300);
  await fb.evaluate(() => wsParty.sendChat({ text: 'Haha _no way_' }));
  await sleep(1200);
  await A.page.screenshot({ path: `${dir}/sidebar-chat-${scheme}.png` });
  await tap(A.page, fa, '#moreBtn'); await sleep(300);
  await A.page.screenshot({ path: `${dir}/sidebar-menu-${scheme}.png` });
  await tap(A.page, fa, '#moreBtn'); await sleep(200);
  await fa.evaluate(u => wsParty.queueAdd(u, 'Elephants Dream'), 'https://commons.wikimedia.org/wiki/File:Elephants_Dream_(2006).webm');
  await fa.evaluate(u => wsParty.queueAdd(u, 'Sintel'), 'https://durian.blender.org/');
  await sleep(2800); await tap(A.page, fa, '.tabs [data-tab="queue"]'); await sleep(300);
  await A.page.screenshot({ path: `${dir}/sidebar-queue-${scheme}.png` });
  await tap(A.page, fa, '.tabs [data-tab="people"]'); await sleep(300);
  await A.page.screenshot({ path: `${dir}/sidebar-people-${scheme}.png` });
  await tap(A.page, fa, '.tabs [data-tab="chat"]');
  // Video chat (fake camera)
  await fa.evaluate(() => wsParty.startCall());
  await fb.evaluate(() => wsParty.startCall());
  await sleep(3000);
  await A.page.screenshot({ path: `${dir}/sidebar-call-${scheme}.png` });
  const tiles = await fa.evaluate(() => document.querySelectorAll('#tiles .tile').length);
  const remoteVideo = await fa.evaluate(() => [...document.querySelectorAll('#tiles .tile:not(.me) video')].some(v => v.videoWidth > 0));
  console.log(scheme, 'call tiles', tiles, 'remote video frames', remoteVideo);
  if (remoteVideo && await fa.evaluate(() => document.pictureInPictureEnabled)) {
    const pip = '.tile:not(.me) .pip';
    await tap(A.page, fa, pip);
    await fa.waitForFunction(() => document.pictureInPictureElement?.matches('.tile:not(.me) video'));
    await tap(A.page, fa, pip);
    await fa.waitForFunction(() => !document.pictureInPictureElement);
  }
  // Hidden sidebar + reopen pill
  await tap(A.page, fa, '#hide'); await sleep(500);
  const hidden = await A.page.evaluate(() => getComputedStyle(document.documentElement).width);
  console.log(scheme, 'page width with sidebar hidden', hidden);
  await fb.evaluate(() => wsParty.sendChat({ text: 'Did you see that?' }));
  await sleep(800);
  await A.page.screenshot({ path: `${dir}/page-hidden-${scheme}.png` });

  // Popup in a party
  pg = await open(A, 'popup.html', { width: 340, height: 300 }, `${base}/video.html`);
  await sleep(500);
  await pg.screenshot({ path: `${dir}/popup-party-${scheme}.png`, fullPage: true }); await pg.close();
  // Settings
  pg = await open(A, 'options.html', { width: 1100, height: 900 });
  await pg.screenshot({ path: `${dir}/options-${scheme}.png`, fullPage: true }); await pg.close();
  errors.push(...A.errors, ...B.errors);
  await A.ctx.close(); await B.ctx.close();
}
server.close();
console.log(errors.length ? errors : 'no errors');
