// A tiny Nostr client, used only as a public "notice board" for the WebRTC handshake.
//
// WatchSync has no server. To find each other, party members post short encrypted notes
// (hello / offer / answer, see mesh.js) to a few public Nostr relays under a topic derived from
// the room key. The notes are *ephemeral* events (kind 20000–29999), which relays forward to
// current subscribers and do not store. Once two browsers are connected, everything (chat,
// playback, video) flows directly between them and the relays are no longer involved.
import { sha256, sign, publicKey, randomSecret, hex } from './schnorr.js';

export const KIND = 21059; // ephemeral, WatchSync handshake

export const DEFAULT_RELAYS = [
  // Checked with test/relays.mjs: these forward ephemeral events to subscribers.
  'wss://nos.lol',
  'wss://nostr.mom',
  'wss://relay.snort.social',
  'wss://relay.nostr.net',
];

export class Identity {
  constructor() { this.sk = randomSecret(); this.pk = publicKey(this.sk); }
  async event(kind, tags, content) {
    const created_at = Math.floor(Date.now() / 1000);
    const id = hex(await sha256(new TextEncoder().encode(JSON.stringify([0, this.pk, created_at, kind, tags, content]))));
    const sig = await sign(this.sk, Uint8Array.from(id.match(/../g), x => parseInt(x, 16)));
    return { id, pubkey: this.pk, created_at, kind, tags, content, sig };
  }
}

// Keeps a WebSocket open to each relay, (re)subscribes with `filter`, and calls onEvent once per
// distinct event id. Reconnects with back-off; gives up on a relay only while it keeps failing.
export class RelayPool {
  constructor(urls, filter, { onEvent, onStatus } = {}) {
    this.urls = [...new Set(urls)];
    this.filter = filter;
    this.onEvent = onEvent || (() => {});
    this.onStatus = onStatus || (() => {});
    this.socks = new Map();     // url -> { ws, open, tries, timer }
    this.seen = new Set();
    this.subId = 'ws' + Math.random().toString(36).slice(2, 10);
    this.closed = false;
  }
  start() { for (const u of this.urls) this.#open(u); }
  get openCount() { let n = 0; for (const s of this.socks.values()) if (s.open) n++; return n; }
  status() { return [...this.socks].map(([url, s]) => ({ url, open: s.open })); }

  #open(url) {
    if (this.closed) return;
    const prev = this.socks.get(url);
    const st = { ws: null, open: false, tries: prev?.tries || 0, timer: null };
    this.socks.set(url, st);
    let ws;
    try { ws = new WebSocket(url); } catch { return this.#retry(url, st); }
    st.ws = ws;
    ws.onopen = () => {
      st.open = true; st.tries = 0;
      ws.send(JSON.stringify(['REQ', this.subId, this.filter]));
      this.onStatus(this.status(), url);
    };
    ws.onmessage = m => {
      let msg; try { msg = JSON.parse(m.data); } catch { return; }
      if (msg[0] === 'EVENT' && msg[1] === this.subId && msg[2]?.id) {
        const ev = msg[2];
        if (this.seen.has(ev.id)) return;
        this.seen.add(ev.id);
        if (this.seen.size > 2000) this.seen = new Set([...this.seen].slice(-1000));
        this.onEvent(ev, url);
      }
    };
    ws.onclose = () => { const was = st.open; st.open = false; if (was) this.onStatus(this.status(), url); this.#retry(url, st); };
    ws.onerror = () => {};
  }
  #retry(url, st) {
    if (this.closed || st.timer) return;
    st.tries++;
    const delay = Math.min(60000, 1000 * 2 ** Math.min(st.tries, 6)) * (0.75 + Math.random() / 2);
    st.timer = setTimeout(() => this.#open(url), delay);
  }
  publish(ev) {
    const data = JSON.stringify(['EVENT', ev]);
    let sent = 0;
    for (const s of this.socks.values()) if (s.open) { try { s.ws.send(data); sent++; } catch {} }
    return sent;
  }
  // Resolves once at least one relay is open (or after `ms`).
  ready(ms = 8000) {
    if (this.openCount) return Promise.resolve(true);
    return new Promise(res => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (this.openCount || Date.now() - t0 > ms) { clearInterval(iv); res(this.openCount > 0); }
      }, 100);
    });
  }
  close() {
    this.closed = true;
    for (const s of this.socks.values()) { clearTimeout(s.timer); try { s.ws?.close(); } catch {} }
    this.socks.clear();
  }
}
