// Checks which public relays forward WatchSync's ephemeral handshake events between two
// subscribers (the only thing WatchSync uses relays for). Real network.
//   node test/relays.mjs [wss://extra-relay ...]
import { RelayPool, Identity, KIND, DEFAULT_RELAYS } from '../extension/lib/nostr.js';

const urls = [...DEFAULT_RELAYS, ...process.argv.slice(2)];
const topic = crypto.randomUUID().replace(/-/g, '');
const results = {};
await Promise.all(urls.map(async url => {
  const got = [];
  const filter = { kinds: [KIND], '#x': [topic] };
  const a = new RelayPool([url], filter, { onEvent: e => got.push(['a', e.content]) });
  const b = new RelayPool([url], filter, { onEvent: e => got.push(['b', e.content]) });
  a.start(); b.start();
  const ok = (await a.ready(6000)) && (await b.ready(6000));
  if (!ok) { results[url] = 'no connection'; a.close(); b.close(); return; }
  await new Promise(r => setTimeout(r, 800));
  const id = new Identity();
  const t0 = Date.now();
  a.publish(await id.event(KIND, [['x', topic]], 'ping'));
  for (let i = 0; i < 50 && !got.some(g => g[0] === 'b'); i++) await new Promise(r => setTimeout(r, 100));
  results[url] = got.some(g => g[0] === 'b') ? `ok (${Date.now() - t0} ms)` : 'not delivered';
  a.close(); b.close();
}));
console.table(results);
process.exit(0);
