// Signed-in sites. A local HTTPS site that behaves like the big ones do: it only accepts its
// session (cookies of every SameSite kind) on ordinary page visits, forbids framing, reads a
// CSRF cookie from scripts, and has a service worker that answers page loads. You sign in in a
// normal tab, then open the preview. No real accounts are involved.
//   node test/session.mjs
import https from 'https';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { launch, openPreview, sleep, root } from './lib.mjs';

const certs = path.join(root, '.build-certs');
fs.mkdirSync(certs, { recursive: true });
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test',
  '-keyout', path.join(certs, 'key.pem'), '-out', path.join(certs, 'cert.pem')], { stdio: 'ignore' });

let failures = 0;
const check = (ok, name, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `  (${JSON.stringify(detail).slice(0, 220)})` : ''}`); };

const SW = `
self.addEventListener('install', () => skipWaiting());
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  const p = new URL(e.request.url).pathname;
  if (p.startsWith('/cached')) e.respondWith(new Response('<title>shell</title>from worker', { headers: { 'content-type': 'text/html', 'x-frame-options': 'DENY' } }));
  if (p.startsWith('/through') || p.startsWith('/open')) e.respondWith(fetch(e.request));
});`;
let tokens = 0;
const hits = [];
const server = https.createServer({ key: fs.readFileSync(path.join(certs, 'key.pem')), cert: fs.readFileSync(path.join(certs, 'cert.pem')) }, (req, res) => {
  const u = new URL(req.url, 'https://x'), h = req.headers, host = h.host.split(':')[0];
  hits.push({ host, path: u.pathname, dest: h['sec-fetch-dest'], ua: h['user-agent'] });
  if (u.pathname === '/sw.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(SW); }
  if (u.pathname === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain', 'x-frame-options': 'DENY' }); return res.end('User-agent: *'); }
  if (host === 'short.test') { res.writeHead(301, { location: `https://app.test:${port}/cached` }); return res.end(); }
  // Moves to app.test by script with a token that works once, like twitter.com to x.com.
  const move = to => { res.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY' }); res.end(`<title>moving</title><script>location.replace(${JSON.stringify(to)})</script>`); };
  if (host === 'old.test' && u.pathname !== '/setup') return move(`${app}/migrate?tok=1`);
  if (u.pathname === '/migrate') return move(tokens++ ? `${app}/token-used` : `${app}/cached`);
  const headers = { 'content-type': 'text/html', 'x-frame-options': 'DENY', 'content-security-policy': "frame-ancestors 'none'" };
  if (u.pathname === '/login') headers['set-cookie'] = ['sid=secret; Path=/; Secure; HttpOnly; SameSite=Lax', 'strict=s; Path=/; Secure; HttpOnly; SameSite=Strict', 'ct0=token; Path=/; Secure; SameSite=Lax', 'plain=p; Path=/; Secure'];
  res.writeHead(200, headers);
  const c = h.cookie || '';
  const visit = h['sec-fetch-dest'] === 'document' || h['sec-fetch-site'] === 'same-origin';
  const user = c.includes('sid=secret') && c.includes('strict=s') && visit ? 'Ada' : '';
  res.end(`<!doctype html><title>app</title><script>window.early = document.cookie; window.server = ${JSON.stringify({ user, ua: h['user-agent'], dest: h['sec-fetch-dest'], site: h['sec-fetch-site'] })};</script>
    <p>${user ? `Signed in as ${user}` : 'Please sign in'}</p><a id="next" href="/cached-next">next</a>`);
});
await new Promise(r => server.listen(0, r));
const port = server.address().port, app = `https://app.test:${port}`;

const L = await launch({ name: 'session', args: ['--host-resolver-rules=MAP *.test 127.0.0.1', '--ignore-certificate-errors'] });
const errors = [];
const device = async (url, devices = [{ id: 'iphone-16-pro' }]) => {
  const p = await openPreview(L, url, { devices, wait: false });
  p.on('pageerror', e => errors.push(e.message));
  await p.waitForFunction(() => window.mobilePreview?.instances.length && mobilePreview.instances.every(i => i.loaded || i.slot.querySelector('.msg')), null, { timeout: 30000 });
  await sleep(1500);
  return p;
};
const page = p => p.frames().find(f => f.url().startsWith(app) && !/robots|favicon/.test(f.url()));
const look = p => page(p)?.evaluate(() => ({ text: document.body.innerText, early: window.early, now: document.cookie, server: window.server, ua: navigator.userAgent, w: innerWidth, touch: document.documentElement.className }));

try {
  const tab = await L.ctx.newPage();
  await tab.goto(`${app}/login`);
  await tab.goto(`${app}/home`);
  check(/Ada/.test(await tab.innerText('body')), 'signed in in a normal tab');

  let p = await device(`${app}/home`), r = await look(p);
  check(/Signed in as Ada/.test(r?.text), 'device is signed in with the same session', r?.text);
  check(r?.server.dest === 'document' && r.server.site === 'none' && /iPhone/.test(r.server.ua), 'server sees an ordinary visit from the device', r?.server);
  check(/ct0=token/.test(r?.early) && /plain=p/.test(r.early), 'first script on the page can read its cookies', r?.early);
  check(!/sid|strict/.test(r?.now), 'HttpOnly cookies stay hidden from scripts', r?.now);
  await page(p).evaluate(() => { document.cookie = 'made=here; Path=/; Secure; Max-Age=600'; document.cookie = 'sid=stolen; Path=/; Secure'; document.cookie = 'plain=; Path=/; Max-Age=0'; document.cookie = 'bad=1; Domain=other.test; Secure'; });
  check(/made=here/.test((await look(p)).now), 'a cookie set by a script is readable at once');
  await sleep(700);
  const jar = (await L.ctx.cookies(`${app}/`)).map(c => `${c.name}=${c.value}`);
  check(jar.includes('made=here') && !jar.some(c => c.startsWith('plain=')), 'cookies set and deleted by scripts are saved as in a tab', jar);
  check(jar.includes('sid=secret') && !jar.some(c => c.startsWith('bad=')), 'HttpOnly and foreign cookies can’t be overwritten', jar);
  await tab.evaluate(() => { document.cookie = 'ct0=rotated; Path=/; Secure; SameSite=Lax'; });
  await sleep(700);
  check(/ct0=rotated/.test((await look(p)).now), 'a cookie changed elsewhere reaches the device');
  await p.close();

  // The site's service worker now answers page loads.
  await tab.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
  for (const [url, what] of [[`${app}/cached`, 'cached by the service worker'], [`${app}/through`, 'fetched by the service worker'], [`https://short.test:${port}/`, 'reached by a redirect to a site with a service worker']]) {
    p = await device(url); r = await look(p);
    check(/Signed in as Ada/.test(r?.text) && /iPhone/.test(r.server.ua), `page ${what}: shown, signed in, as the device`, r ? { text: r.text, ua: r.server.ua.slice(0, 30) } : await p.locator('.msg').innerText().catch(() => 'nothing'));
    check(r?.w === 402 && /mp-touch/.test(r.touch) && /ct0=/.test(r.early), '  right size, touch and cookies', r && { w: r.w, touch: r.touch, early: r.early });
    if (!url.endsWith('/through')) await p.close();
  }
  p = await device(`${app}/cached`);
  await page(p).evaluate(() => document.querySelector('#next').click());
  await sleep(2000); r = await look(p);
  check(/cached-next/.test(page(p)?.url()) && /Ada/.test(r?.text), 'links work there', page(p)?.url());
  check(/cached-next/.test(await p.inputValue('#url')), 'the address bar follows');
  await p.click('#back'); await sleep(2000);
  check(/\/cached$/.test(page(p)?.url()) && !(await p.locator('.msg').count()), 'Back works there', page(p)?.url());
  await p.click('#reload'); await sleep(2000);
  check(/Ada/.test((await look(p))?.text), 'Reload works there');
  await p.close();

  // A page without a worker, with a link to one its worker answers.
  p = await device(`${app}/home`);
  await page(p).evaluate(() => document.querySelector('#next').click());
  await sleep(3500); r = await look(p);
  check(/cached-next/.test(page(p)?.url()) && /Ada/.test(r?.text), 'following a link to a page the service worker answers', r?.text || await p.locator('.msg').innerText().catch(() => ''));
  await p.close();

  p = await device(`${app}/home`);
  await p.fill('#url', 'https://nope.invalid'); await p.press('#url', 'Enter');
  await p.waitForSelector('.msg', { timeout: 20000 });
  const bar = await p.locator('.host').first().textContent();
  check(bar === 'nope.invalid', 'a page that fails shows its own address on the device', bar);
  await p.close();

  // An old address with its own service worker that moves to the site by script.
  const old = await L.ctx.newPage();
  await old.goto(`https://old.test:${port}/setup`);
  await old.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
  await old.close();
  p = await device(`https://old.test:${port}/cached`); await sleep(3000); r = await look(p);
  check(/Signed in as Ada/.test(r?.text) && /\/cached$/.test(page(p).url()), 'an address that moves to another site by script ends up signed in', [p.frames().map(f => f.url()), r?.text]);
  check(tokens === 1, '  and its one-time link is used once', tokens);
  check(await p.evaluate(() => new URL(mobilePreview.instances[0].iframe.src).host.startsWith('app.test')), '  and runs on its own site, not inside the old one');
  await p.close();

  check((await tab.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)) === 1, 'the site’s service worker is left alone');
  p = await device(`${app}/cached`, [{ id: 'iphone-16-pro' }, { id: 'pixel-9' }]);
  check((await p.evaluate(() => mobilePreview.instances.every(i => i.loaded))), 'several devices at once');
  await p.screenshot({ path: path.join(root, 'out', 'session.png') });
  check(!errors.length, 'no errors in the preview page', errors);
} catch (e) { check(false, 'no exceptions', e.stack); }
await L.ctx.close(); server.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nall signed-in checks passed');
process.exitCode = failures ? 1 : 0;
