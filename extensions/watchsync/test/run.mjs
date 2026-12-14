// End-to-end party test: two independent browser profiles (host + guest) with the extension
// loaded, connected through the real public relays, on a local fixture video page.
// Checks play / pause / seek sync both ways, chat, host-only control, reload recovery,
// queue and reactions, and writes screenshots to test/out.
//
//   node test/run.mjs [--headed]
import fs from 'fs';
import path from 'path';
import { fixtureServer, buildExt, member, sleep, until, newRoom, out } from './lib.mjs';

const headed = process.argv.includes('--headed');
const { server, base } = await fixtureServer();
const ext = buildExt();
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` — ${detail}` : ''}`); };

const A = await member('host', ext, { headless: !headed });
const B = await member('guest', ext, { headless: !headed });
await A.setProfile({ name: 'Ana', avatar: '🦊', color: '#0b57d0' });
await B.setProfile({ name: 'Ben', avatar: '🐼', color: '#146c2e' });

try {
  await A.page.goto(`${base}/video.html`);
  await A.page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  const t0 = Date.now();
  await A.enter({ room: newRoom() });
  const fa = await A.frame();
  check('host sidebar opens', fa);
  const invite = await fa.evaluate(() => wsParty.inviteUrl());
  check('invite link has room key in fragment', /#watchsync=[\w-]{43}\.[\w-]{8}$/.test(invite), invite.replace(/=.*/, '=…'));

  await B.page.goto(invite);
  await B.page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  await B.enter({ invite });
  const fb = await B.frame();
  const connected = await until(async () => (await fa.evaluate(() => wsParty.mesh.connected.length)) === 1 && (await fb.evaluate(() => wsParty.mesh.connected.length)) === 1, 30000);
  check('guest connects to host (P2P via relays)', connected, `${Date.now() - t0} ms from party start`);
  await until(async () => (await fb.evaluate(() => [...wsParty.people.values()].map(p => p.name))).includes('Ana'), 5000);
  check('profiles exchanged', (await fb.evaluate(() => [...wsParty.people.values()].map(p => p.name))).includes('Ana'));

  // Host plays -> guest plays
  await A.page.evaluate(() => document.querySelector('video').play());
  const playing = await until(async () => !(await B.video()).paused, 6000);
  check('host play → guest plays', playing);
  await sleep(3000);
  let a = await A.video(), b = await B.video();
  check('playing in sync', Math.abs(a.time - b.time) < 0.6, `Δ ${(a.time - b.time).toFixed(2)} s`);

  // Host pauses
  await A.page.evaluate(() => document.querySelector('video').pause());
  await until(async () => (await B.video()).paused, 5000);
  await sleep(800);
  a = await A.video(); b = await B.video();
  check('host pause → guest paused at same time', b.paused && Math.abs(a.time - b.time) < 0.4, `Δ ${(a.time - b.time).toFixed(2)} s`);

  // Host seeks
  await A.page.evaluate(() => { document.querySelector('video').currentTime = 95; });
  await until(async () => Math.abs((await B.video()).time - 95) < 0.5, 6000);
  b = await B.video();
  check('host seek → guest seeks', Math.abs(b.time - 95) < 0.5, `guest at ${b.time.toFixed(2)}`);

  // Guest seeks and plays -> host follows (everyone has control by default)
  await B.page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 40; });
  await until(async () => Math.abs((await A.video()).time - 40) < 0.6, 6000);
  await B.page.evaluate(() => document.querySelector('video').play());
  await until(async () => !(await A.video()).paused, 6000);
  await sleep(2500);
  a = await A.video(); b = await B.video();
  check('guest seek + play → host follows', !a.paused && Math.abs(a.time - b.time) < 0.6, `Δ ${(a.time - b.time).toFixed(2)} s`);

  // Chat
  await fa.evaluate(() => wsParty.sendChat({ text: 'Hello *Ben*! Look at 1:05' }));
  const got = await until(async () => (await fb.evaluate(() => wsParty.chat.map(m => m.text))).find(t => t?.includes('Hello')), 5000);
  check('chat message delivered', got);
  const tsBtn = await fb.locator('#msgs .ts').filter({ hasText: '1:05' }).count();
  check('timestamp in chat is clickable', tsBtn > 0);
  await fb.locator('#msgs .ts').filter({ hasText: '1:05' }).first().click();
  await until(async () => Math.abs((await A.video()).time - 65) < 1.5, 6000);
  a = await A.video();
  check('clicking a timestamp moves everyone', Math.abs(a.time - 65) < 1.5, `host at ${a.time.toFixed(1)}`);

  // Image in chat (P2P)
  await fb.evaluate(async () => {
    const c = new OffscreenCanvas(64, 64); const g = c.getContext('2d'); g.fillStyle = '#e8710a'; g.fillRect(0, 0, 64, 64);
    const b = await c.convertToBlob({ type: 'image/png' });
    const r = new FileReader(); const url = await new Promise(res => { r.onload = () => res(r.result); r.readAsDataURL(b); });
    wsParty.sendChat({ img: url });
  });
  const img = await until(async () => (await fa.evaluate(() => wsParty.chat.some(m => m.img))), 5000);
  check('image sent peer-to-peer', img);

  await fb.locator('#reacts button').first().click();
  check('reaction buttons present', (await fb.locator('#reacts button').count()) === 8);

  // Queue
  await fa.evaluate(u => wsParty.queueAdd(u, 'Second clip'), `${base}/video.html?ep=2`);
  const q = await until(async () => (await fb.evaluate(() => wsParty.queue.items.length)) === 1, 5000);
  check('queue syncs', q);
  // Right-click → "Add link to WatchSync queue" on the guest's page.
  const gTab = await B.tabId();
  await B.sw.evaluate(([id, u]) => globalThis.wsMenu({ menuItemId: 'watchsync-queue-link', linkUrl: u, linkText: 'Third clip' }, { id }), [gTab, `${base}/video.html?ep=3`]);
  const q3 = await until(async () => (await fa.evaluate(() => wsParty.queue.items.map(i => i.title))).includes('Third clip'), 5000);
  check('context menu adds to the queue (and it syncs)', q3);
  // Popup status is published for the guest's tab.
  const pst = await until(async () => (await B.sw.evaluate(id => chrome.storage.session.get(`status:${id}`), gTab))[`status:${gTab}`]?.people?.length === 2, 5000);
  check('popup status published', pst);

  // Host-only control
  await fa.evaluate(() => { const c = document.getElementById('hostOnly'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
  await until(async () => (await fb.evaluate(() => wsParty.room.hostOnly)), 5000);
  await A.page.evaluate(() => document.querySelector('video').pause());
  await until(async () => (await B.video()).paused, 5000);
  await sleep(500);
  const before = (await A.video()).time;
  await B.page.evaluate(() => { document.querySelector('video').currentTime = 150; });
  await sleep(2500);
  a = await A.video(); b = await B.video();
  check('host-only: guest seek is reverted, host unaffected', Math.abs(a.time - before) < 0.3 && Math.abs(b.time - before) < 0.6, `host ${a.time.toFixed(1)}, guest ${b.time.toFixed(1)}`);
  await fa.evaluate(() => { const c = document.getElementById('hostOnly'); c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); });

  await A.page.screenshot({ path: path.join(out, 'host.png') });
  await B.page.screenshot({ path: path.join(out, 'guest.png') });

  // Guest reloads: reconnects and resyncs without anyone doing anything.
  await A.page.evaluate(() => { const v = document.querySelector('video'); v.currentTime = 30; v.play(); });
  await sleep(1500);
  const r0 = Date.now();
  await B.page.reload();
  const fb2 = await B.frame(B.page, 20000);
  const re = await until(async () => (await fb2.evaluate(() => wsParty.mesh.connected.length)) === 1, 30000);
  check('guest reload → reconnects', re, `${Date.now() - r0} ms`);
  await until(async () => { const v = await B.video(); const h = await A.video(); return !v.paused && Math.abs(v.time - h.time) < 1; }, 10000);
  a = await A.video(); b = await B.video();
  check('after reload → back in sync', !b.paused && Math.abs(a.time - b.time) < 1, `Δ ${(a.time - b.time).toFixed(2)} s`);
  const hist = await fb2.evaluate(() => wsParty.chat.filter(m => m.text?.includes('Hello')).length);
  check('chat history kept across reload', hist === 1);

  // Host moves to another video: guest follows (followHost default on).
  await A.page.goto(`${base}/video.html?ep=2`);
  const fa2 = await A.frame(A.page, 20000);
  await until(async () => (await fa2.evaluate(() => wsParty.mesh.connected.length)) === 1, 30000);
  await A.page.waitForFunction(() => document.querySelector('video').readyState >= 1);
  await A.page.evaluate(() => document.querySelector('video').play());
  const followed = await until(async () => B.page.url().includes('ep=2'), 20000);
  check('guest follows host to the next video', followed, B.page.url().replace(/#.*/, ''));

  // Leave
  const fbNow = await B.frame(B.page, 20000);
  await fbNow.evaluate(() => document.getElementById('mLeave').click());
  const gone = await until(async () => !(await B.page.evaluate(() => !!document.querySelector('watchsync-sidebar'))), 5000);
  check('leave removes sidebar', gone);
  const squeezed = await B.page.evaluate(() => !!document.getElementById('watchsync-squeeze'));
  check('leave restores page layout', !squeezed);
  const hostSees = await until(async () => (await fa2.evaluate(() => [...wsParty.people.values()].length)) === 0, 15000);
  check('host sees guest leave', hostSees);
} catch (e) {
  check('run', false, e.stack);
} finally {
  const errs = [...A.errors, ...B.errors];
  check('no page/extension errors', errs.length === 0, errs.slice(0, 5).join(' | '));
  fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
  await A.ctx.close(); await B.ctx.close(); server.close();
  const failed = results.filter(r => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
