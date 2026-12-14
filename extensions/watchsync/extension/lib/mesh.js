// Peer-to-peer mesh for one watch party.
//
// Every party member connects directly to every other member over WebRTC (a data channel for
// chat and playback, plus camera/mic tracks when video chat is on). There is no server:
//
//   1. The room key (32 random bytes, only ever in the invite link's #fragment) gives a topic
//      and an AES-GCM key.
//   2. A newcomer posts an encrypted "hello" under that topic on a few public Nostr relays.
//   3. For each pair, the member with the smaller id posts an encrypted SDP offer, the other an
//      answer (complete SDPs, no trickle, so it is two notes per pair).
//   4. Once the data channel is open, relays are out of the loop. Later renegotiation (adding
//      a camera) goes over the data channel itself ("perfect negotiation").
//
// Relays see only random-looking topic hashes and ciphertext, signed by a throwaway key.
import { RelayPool, Identity, KIND, DEFAULT_RELAYS } from './nostr.js';
import { sha256, hex } from './schnorr.js';

export const DEFAULT_ICE = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
];
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => btoa(String.fromCharCode(...u8));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const CHUNK = 15000;
const CONNECT_TIMEOUT = 25000;

export async function roomCrypto(keyBytes) {
  const tag = s => sha256(new Uint8Array([...enc.encode(s), ...keyBytes]));
  const topic = hex(await tag('watchsync/topic/v1')).slice(0, 40);
  const aes = await crypto.subtle.importKey('raw', await tag('watchsync/aes/v1'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const ad = enc.encode(topic);
  return {
    topic,
    async seal(obj) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: ad }, aes, enc.encode(JSON.stringify(obj))));
      return b64(new Uint8Array([...iv, ...ct]));
    },
    async open(s) {
      const u = unb64(s);
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12), additionalData: ad }, aes, u.slice(12));
      return JSON.parse(dec.decode(pt));
    },
  };
}

function gathered(pc, ms = 3000) {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(res => {
    const t = setTimeout(done, ms);
    function done() { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', chk); res(); }
    function chk() { if (pc.iceGatheringState === 'complete') done(); }
    pc.addEventListener('icegatheringstatechange', chk);
  });
}

class Peer {
  constructor(mesh, id, session) {
    this.mesh = mesh; this.id = id; this.session = session;
    this.polite = mesh.id > id;
    this.makingOffer = false; this.ignoreOffer = false;
    this.open = false; this.closed = false;
    this.parts = new Map();
    this.pc = new RTCPeerConnection({ iceServers: mesh.iceServers });
    this.dc = this.pc.createDataChannel('watchsync', { negotiated: true, id: 0, ordered: true });
    this.dc.onopen = () => {
      this.open = true; clearTimeout(this.timer);
      mesh._peerOpen(this);
    };
    this.dc.onclose = () => this.close('channel closed');
    this.dc.onmessage = e => this.#onData(e.data);
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === 'failed' || s === 'closed') this.close(s);
    };
    this.pc.onicecandidate = e => { if (this.open && e.candidate) this.sendRaw({ _ice: e.candidate }); };
    this.pc.onnegotiationneeded = async () => {
      if (!this.open) return; // the first offer/answer goes through the relays (see Mesh)
      try {
        this.makingOffer = true;
        await this.pc.setLocalDescription();
        this.sendRaw({ _sdp: this.pc.localDescription });
      } catch {} finally { this.makingOffer = false; }
    };
    this.pc.ontrack = e => {
      const stream = e.streams[0] || new MediaStream([e.track]);
      this.stream = stream;
      mesh._emit('track', { id: this.id, stream });
      e.track.addEventListener('ended', () => mesh._emit('track', { id: this.id, stream }));
      stream.onremovetrack = () => mesh._emit('track', { id: this.id, stream });
    };
    this.timer = setTimeout(() => { if (!this.open) this.close('timeout'); }, CONNECT_TIMEOUT);
  }
  async #onData(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m._chunk) {
      const p = this.parts.get(m._chunk) || [];
      p[m.i] = m.d; this.parts.set(m._chunk, p);
      if (p.filter(x => x !== undefined).length === m.n) { this.parts.delete(m._chunk); return this.#onData(p.join('')); }
      return;
    }
    if (m._sdp) {
      const d = m._sdp;
      const collision = d.type === 'offer' && (this.makingOffer || this.pc.signalingState !== 'stable');
      this.ignoreOffer = !this.polite && collision;
      if (this.ignoreOffer) return;
      try {
        await this.pc.setRemoteDescription(d);
        if (d.type === 'offer') { await this.pc.setLocalDescription(); this.sendRaw({ _sdp: this.pc.localDescription }); }
      } catch {}
      return;
    }
    if (m._ice) { try { await this.pc.addIceCandidate(m._ice); } catch {} return; }
    this.mesh._emit('message', { id: this.id, data: m });
  }
  sendRaw(obj) {
    if (!this.open || this.dc.readyState !== 'open') return false;
    const s = JSON.stringify(obj);
    try {
      if (s.length <= CHUNK) this.dc.send(s);
      else {
        const id = Math.random().toString(36).slice(2), n = Math.ceil(s.length / CHUNK);
        for (let i = 0; i < n; i++) this.dc.send(JSON.stringify({ _chunk: id, i, n, d: s.slice(i * CHUNK, (i + 1) * CHUNK) }));
      }
      return true;
    } catch { return false; }
  }
  syncTracks(stream) {
    if (!this.open) return;
    const senders = this.pc.getSenders();
    const tracks = stream ? stream.getTracks() : [];
    for (const s of senders) if (s.track && !tracks.includes(s.track)) {
      const same = tracks.find(t => t.kind === s.track.kind);
      if (same) s.replaceTrack(same).catch(() => {}); else try { this.pc.removeTrack(s); } catch {}
    }
    for (const t of tracks) if (!this.pc.getSenders().some(s => s.track === t)) {
      const idle = this.pc.getSenders().find(s => !s.track && s.__kind === t.kind);
      if (idle) idle.replaceTrack(t).catch(() => {});
      else { const s = this.pc.addTrack(t, stream); s.__kind = t.kind; }
    }
  }
  close(reason) {
    if (this.closed) return;
    this.closed = true; clearTimeout(this.timer);
    try { this.dc.close(); } catch {}
    try { this.pc.close(); } catch {}
    this.mesh._peerClosed(this, reason);
  }
}

export class Mesh extends EventTarget {
  constructor({ key, id, relays = DEFAULT_RELAYS, iceServers = DEFAULT_ICE }) {
    super();
    this.key = key; this.id = id;
    this.session = Math.random().toString(36).slice(2, 10);
    this.relays = relays; this.iceServers = iceServers;
    this.peers = new Map();
    this.stream = null;
    this.ident = new Identity();
    this.lastHelloTo = new Map();
    this.closed = false;
  }
  _emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  async start() {
    this.crypto = await roomCrypto(this.key);
    this.pool = new RelayPool(this.relays, { kinds: [KIND], '#x': [this.crypto.topic], since: Math.floor(Date.now() / 1000) - 30 }, {
      onEvent: ev => this.#onSignal(ev),
      onStatus: (st, url) => {
        this._emit('relays', { open: this.pool.openCount, total: this.relays.length });
        // A relay (re)connected: say hello on it so nobody misses us.
        if (st.find(s => s.url === url)?.open) this.#hello();
      },
    });
    this.pool.start();
    // Re-announce now and then, in case a hello or offer got lost (cheap: peers we are
    // already connected to ignore it).
    let n = 0;
    const tick = () => {
      if (this.closed) return;
      n++;
      this.#hello();
      this.helloTimer = setTimeout(tick, n < 8 ? 8000 : 45000);
    };
    this.helloTimer = setTimeout(tick, 8000);
    return this.pool.ready();
  }

  async #signal(obj) {
    if (!this.pool) return;
    const content = await this.crypto.seal({ v: 1, f: this.id, s: this.session, ts: Date.now(), ...obj });
    const ev = await this.ident.event(KIND, [['x', this.crypto.topic]], content);
    this.pool.publish(ev);
  }
  #hello(to) { return this.#signal({ y: 'hello', ...(to ? { t: to } : {}) }); }

  async #onSignal(ev) {
    let m;
    try { m = await this.crypto.open(ev.content); } catch { return; }
    if (!m || m.v !== 1 || m.f === this.id || typeof m.f !== 'string') return;
    if (m.t && m.t !== this.id) return;
    if (Math.abs(Date.now() - m.ts) > 120000) return; // stale or replayed
    if (m.y === 'hello') return this.#onHello(m);
    if (m.y === 'offer' && m.ts2 === this.session) return this.#onOffer(m);
    if (m.y === 'answer' && m.ts2 === this.session) return this.#onAnswer(m);
  }

  #onHello(m) {
    const p = this.peers.get(m.f);
    if (p && p.session === m.s) return; // already connected or connecting to this page load
    if (p) p.close('replaced');          // they reloaded: drop the old connection
    if (this.id < m.f) this.#offer(m.f, m.s);
    else {
      // The other side must offer. Ask it directly (at most every few seconds).
      const last = this.lastHelloTo.get(m.f) || 0;
      if (Date.now() - last > 3000) { this.lastHelloTo.set(m.f, Date.now()); this.#hello(m.f); }
    }
  }
  async #offer(to, theirSession) {
    const p = new Peer(this, to, theirSession);
    this.peers.set(to, p);
    try {
      p.makingOffer = true;
      await p.pc.setLocalDescription(await p.pc.createOffer());
      await gathered(p.pc);
      if (p.closed) return;
      await this.#signal({ y: 'offer', t: to, ts2: theirSession, d: p.pc.localDescription.sdp });
    } catch { p.close('offer failed'); } finally { p.makingOffer = false; }
  }
  async #onOffer(m) {
    const old = this.peers.get(m.f);
    if (old) { if (old.session === m.s && old.open) return; old.close('replaced'); }
    const p = new Peer(this, m.f, m.s);
    this.peers.set(m.f, p);
    try {
      await p.pc.setRemoteDescription({ type: 'offer', sdp: m.d });
      await p.pc.setLocalDescription(await p.pc.createAnswer());
      await gathered(p.pc);
      if (p.closed) return;
      await this.#signal({ y: 'answer', t: m.f, ts2: m.s, d: p.pc.localDescription.sdp });
    } catch { p.close('answer failed'); }
  }
  async #onAnswer(m) {
    const p = this.peers.get(m.f);
    if (!p || p.session !== m.s || p.pc.signalingState !== 'have-local-offer') return;
    try { await p.pc.setRemoteDescription({ type: 'answer', sdp: m.d }); } catch { p.close('bad answer'); }
  }

  _peerOpen(p) {
    if (this.stream) p.syncTracks(this.stream);
    this._emit('open', { id: p.id });
  }
  _peerClosed(p, reason) {
    if (this.peers.get(p.id) !== p) return;
    this.peers.delete(p.id);
    if (p.open) this._emit('close', { id: p.id, reason });
    // Try again: if they are still around they will answer.
    if (!this.closed && reason !== 'replaced') setTimeout(() => { if (!this.closed && !this.peers.has(p.id)) this.#hello(); }, 1500 + Math.random() * 1500);
  }

  get connected() { return [...this.peers.values()].filter(p => p.open).map(p => p.id); }
  send(data, to = null) {
    let n = 0;
    for (const p of this.peers.values()) if ((!to || p.id === to) && p.sendRaw(data)) n++;
    return n;
  }
  setStream(stream) {
    this.stream = stream;
    for (const p of this.peers.values()) p.syncTracks(stream);
  }
  relayStatus() { return this.pool ? { open: this.pool.openCount, total: this.relays.length } : { open: 0, total: this.relays.length }; }
  close() {
    this.closed = true;
    clearTimeout(this.helloTimer);
    for (const p of [...this.peers.values()]) p.close('left');
    this.pool?.close();
  }
}
