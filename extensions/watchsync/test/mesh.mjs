// Two browsers (separate profiles) join one room through the real public relays and exchange
// data-channel messages. Verifies signalling + WebRTC without the rest of the extension.
import { chromium } from 'playwright';
import http from 'http'; import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'extension');
const server = http.createServer((req, res) => {
  if (req.url === '/') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>mesh</title>'); }
  const f = path.join(root, req.url);
  if (!f.startsWith(root) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': 'text/javascript' }); fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}/`;
const N = Number(process.argv[2] || 3);
const browser = await chromium.launch();
const key = [...crypto.getRandomValues(new Uint8Array(32))];
const pages = [];
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  p.on('console', m => console.log(`[${i}]`, m.text()));
  await p.goto(base);
  await p.evaluate(async ({ key, i }) => {
    const { Mesh } = await import('/lib/mesh.js');
    const m = new Mesh({ key: new Uint8Array(key), id: 'peer' + i + Math.random().toString(36).slice(2, 6) });
    window.got = []; window.m = m;
    m.addEventListener('open', e => console.log('open', e.detail.id));
    m.addEventListener('message', e => window.got.push(e.detail.data));
    await m.start();
  }, { key, i });
  pages.push(p);
}
const want = N - 1;
for (let k = 0; k < 120; k++) {
  const c = await Promise.all(pages.map(p => p.evaluate(() => m.connected.length)));
  if (c.every(x => x === want)) break;
  await new Promise(r => setTimeout(r, 500));
}
const conn = await Promise.all(pages.map(p => p.evaluate(() => m.connected.length)));
console.log('connected counts', conn, 'after', Date.now() - t0, 'ms');
await pages[0].evaluate(() => m.send({ hi: 'x'.repeat(50000) }));
await new Promise(r => setTimeout(r, 1000));
const got = await Promise.all(pages.map(p => p.evaluate(() => window.got.map(g => g.hi?.length))));
console.log('received', got);
await browser.close(); server.close();
process.exit(conn.every(x => x === want) && got.slice(1).every(g => g[0] === 50000) ? 0 : 1);
