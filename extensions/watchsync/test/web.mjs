// Real public sites: host + guest (two separate browser profiles) start a party on the page,
// connect through the real relays, and the host plays, pauses and seeks the site's own player.
// Screenshots of both sides go to test/out/web/.
//
//   node test/web.mjs                 # all sites
//   node test/web.mjs --only=youtube  # one site
import fs from 'fs';
import path from 'path';
import { buildExt, member, sleep, until, newRoom, out, DESKTOP_UA } from './lib.mjs';

export const SITES = [
  { name: 'youtube', url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' },
  { name: 'archive', url: 'https://archive.org/details/BigBuckBunny_124' },
  { name: 'wikimedia', url: 'https://commons.wikimedia.org/wiki/File:Elephants_Dream_(2006).webm' },
  { name: 'ted', url: 'https://www.ted.com/talks/ken_robinson_do_schools_kill_creativity' },
  { name: 'w3schools', url: 'https://www.w3schools.com/html/html5_video.asp' },
  { name: 'twitch', url: 'https://www.twitch.tv/videos/2290000000' },
];

// The page's main video (largest), looking into open shadow roots like the agent does.
const MAIN = `(() => { const out = []; const walk = r => { for (const v of r.querySelectorAll('video')) out.push(v); for (const e of r.querySelectorAll('*')) if (e.shadowRoot) walk(e.shadowRoot); }; walk(document); return out.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]; })()`;
const act = (page, what, t) => page.evaluate(([MAIN, what, t]) => {
  const v = eval(MAIN); if (!v) return 'no video';
  // A viewer uses the site's own controls; on YouTube those go through its player API.
  const yt = document.getElementById('movie_player');
  if (what === 'seek') { if (yt?.seekTo) yt.seekTo(t, true); else v.currentTime = t; }
  if (what === 'pause') { if (yt?.pauseVideo) yt.pauseVideo(); else v.pause(); }
  if (what === 'play') { v.muted = true; if (yt?.playVideo) yt.playVideo(); else return Promise.race([v.play().then(() => 'ok', e => `play failed: ${e.name}`), new Promise(r => setTimeout(() => r('play pending'), 5000))]); }
  return 'ok';
}, [MAIN, what, t]);
const only = process.argv.find(a => a.startsWith('--only='))?.slice(7);
const dir = path.join(out, 'web');
fs.mkdirSync(dir, { recursive: true });
const ext = buildExt();
const summary = {};

// Decline cookie / consent dialogs (the most private choice) so the player is reachable.
async function declineConsent(page) {
  for (const label of ['Reject all', 'Reject All', 'Decline', 'Decline all', 'Only necessary', 'Necessary only', 'Refuse all', 'Disagree']) {
    const b = page.getByRole('button', { name: label, exact: true }).first();
    if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await sleep(800); return label; }
  }
  return null;
}
async function ensureVideo(page) {
  if (await until(async () => (await page.$('video')) && true, 8000)) return true;
  // Some pages only create the player when you click its poster.
  for (const sel of ['.mw-tmh-play', '.mw-tmh-player', '.vjs-big-play-button', 'button[aria-label^="Play" i]', '[class*="play-button" i]']) {
    const el = page.locator(sel).first();
    if (await el.isVisible().catch(() => false)) { await el.click().catch(() => {}); break; }
  }
  return !!(await until(async () => (await page.$('video')) && true, 10000));
}
async function prime(page) { return act(page, 'play'); }
const vid = page => page.evaluate(MAIN => { const v = eval(MAIN); return v ? { time: v.currentTime, paused: v.paused, ready: v.readyState, dur: v.duration } : null; }, MAIN);

for (const site of SITES) {
  if (only && !only.split(',').includes(site.name)) continue;
  const watchdog = setTimeout(() => { console.log(site.name, 'TIMEOUT', JSON.stringify(summary[site.name]?.checks)); process.exit(2); }, 150000);
  const r = summary[site.name] = { url: site.url, checks: {} };
  const c = (k, v) => { r.checks[k] = v; if (process.env.V) console.log('  ', site.name, k, v); };
  const A = await member(`w-${site.name}-a`, ext, { userAgent: DESKTOP_UA }), B = await member(`w-${site.name}-b`, ext, { userAgent: DESKTOP_UA });
  try {
    await A.page.goto(site.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(2500); await declineConsent(A.page);
    const hasVideo = await ensureVideo(A.page);
    if (!hasVideo) { c('video found', false); throw new Error('no <video> on the page'); }
    c('prime host', await prime(A.page));
    await A.enter({ room: newRoom() });
    const fa = await A.frame(A.page, 20000);
    const invite = await fa.evaluate(() => wsParty.inviteUrl());
    await B.page.goto(invite, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(2500); await declineConsent(B.page);
    await ensureVideo(B.page);
    c('prime guest', await prime(B.page));
    c('invite kept in URL after load', B.page.url().includes('#watchsync='));
    await B.enter({ invite });
    const fb = await B.frame(B.page, 20000);
    const conn = await until(async () => (await fb.evaluate(() => wsParty.mesh.connected.length)) === 1, 30000);
    c('connected', !!conn);
    if (!conn) throw new Error('not connected');
    await sleep(1500);
    // Host pause → guest pause
    await act(A.page, 'pause');
    c('host pause → guest paused', !!(await until(async () => (await vid(B.page))?.paused, 8000)));
    // Host seek → guest seek
    const dur = (await vid(A.page))?.dur;
    const target = Math.min(60, (Number.isFinite(dur) ? dur : 120) * 0.5);
    await act(A.page, 'seek', target);
    const sk = await until(async () => Math.abs((await vid(B.page)).time - target) < 1.5, 10000);
    c('host seek → guest seeks', !!sk);
    // Host play → guest plays, in sync
    await act(A.page, 'play');
    c('host play → guest plays', !!(await until(async () => !(await vid(B.page)).paused, 10000)));
    await sleep(5000);
    const [a, b] = [await vid(A.page), await vid(B.page)];
    c('in sync after 5 s', `${Math.abs(a.time - b.time).toFixed(2)} s apart` + (Math.abs(a.time - b.time) < 1.6 ? '' : ' (FAIL)'));
    // Guest action reaches the host
    // Guest toggles playback (the party may be paused waiting for someone's buffering).
    if ((await vid(B.page)).paused) {
      await act(B.page, 'play');
      c('guest play → host plays', !!(await until(async () => !(await vid(A.page))?.paused, 10000)));
    } else {
      await act(B.page, 'pause');
      c('guest pause → host paused', !!(await until(async () => (await vid(A.page))?.paused, 8000)));
    }
    if (process.env.V) {
      const dump = f => f.evaluate(() => wsParty.log.slice(-8).map(l => `${l.t}:${l.ev || ''}@${l.time?.toFixed?.(1)}${l.ok === false ? ' notok' : ''}`).join(' ')).catch(e => e.message);
      console.log('   host log:', await dump(fa)); console.log('   guest log:', await dump(fb));
      console.log('   host S:', JSON.stringify(await fa.evaluate(() => wsParty.S)), 'guest S:', JSON.stringify(await fb.evaluate(() => wsParty.S)));
    }
    await A.page.screenshot({ path: path.join(dir, `${site.name}-host.png`) });
    await B.page.screenshot({ path: path.join(dir, `${site.name}-guest.png`) });
  } catch (e) {
    r.error = e.message.split('\n')[0];
    await A.page.screenshot({ path: path.join(dir, `${site.name}-host.png`) }).catch(() => {});
    await B.page.screenshot({ path: path.join(dir, `${site.name}-guest.png`) }).catch(() => {});
  }
  r.errors = [...A.errors, ...B.errors].filter(e => /watchsync|party|agent/i.test(e)).slice(0, 3);
  console.log(site.name, JSON.stringify(r.checks), r.error || '', r.errors.length ? r.errors : '');
  await A.ctx.close(); await B.ctx.close();
  clearTimeout(watchdog);
}
fs.writeFileSync(path.join(dir, 'results.json'), JSON.stringify(summary, null, 2));
process.exit(0);
