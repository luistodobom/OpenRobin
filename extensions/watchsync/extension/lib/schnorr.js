// Minimal BIP-340 Schnorr signatures over secp256k1, written for WatchSync's Nostr signalling.
//
// Nostr relays only accept signed events, so each party session makes a throwaway key pair and
// signs its handshake messages with it. The key identifies nothing and is never stored. The
// handshake contents are separately encrypted with the room key (see signal.js), so these
// signatures are only what relays require, not what WatchSync relies on for security.
//
// Plain BigInt arithmetic: about 20 ms per signature, and we sign a handful of events per party.
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = [
  0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
];

const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };
function inv(a, m = P) {
  let [x, y, u, v] = [mod(a, m), m, 1n, 0n];
  while (x !== 0n) { const q = y / x; [x, y, u, v] = [y - q * x, x, v - q * u, u]; }
  return mod(v, m);
}
// Jacobian coordinates [X, Y, Z]; null is the point at infinity.
function dbl(p) {
  if (!p) return null;
  const [X, Y, Z] = p;
  if (Y === 0n) return null;
  const S = mod(4n * X * Y * Y), M = mod(3n * X * X);
  const X3 = mod(M * M - 2n * S);
  return [X3, mod(M * (S - X3) - 8n * Y ** 4n), mod(2n * Y * Z)];
}
function add(p, q) {
  if (!p) return q; if (!q) return p;
  const [X1, Y1, Z1] = p, [X2, Y2, Z2] = q;
  const Z1Z1 = mod(Z1 * Z1), Z2Z2 = mod(Z2 * Z2);
  const U1 = mod(X1 * Z2Z2), U2 = mod(X2 * Z1Z1);
  const S1 = mod(Y1 * Z2 * Z2Z2), S2 = mod(Y2 * Z1 * Z1Z1);
  if (U1 === U2) return S1 === S2 ? dbl(p) : null;
  const H = mod(U2 - U1), R = mod(S2 - S1), H2 = mod(H * H), H3 = mod(H2 * H);
  const X3 = mod(R * R - H3 - 2n * U1 * H2);
  return [X3, mod(R * (U1 * H2 - X3) - S1 * H3), mod(H * Z1 * Z2)];
}
function mul(k, [x, y] = G) {
  let r = null, a = [x, y, 1n];
  for (; k > 0n; k >>= 1n) { if (k & 1n) r = add(r, a); a = dbl(a); }
  return r;
}
function affine(p) {
  const zi = inv(p[2]);
  return [mod(p[0] * zi * zi), mod(p[1] * zi * zi * zi)];
}

const hex = b => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
const unhex = h => Uint8Array.from(h.match(/../g) || [], x => parseInt(x, 16));
const num = b => BigInt('0x' + (hex(b) || '0'));
const bytes32 = n => unhex(n.toString(16).padStart(64, '0'));
const concat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
export const sha256 = async b => new Uint8Array(await crypto.subtle.digest('SHA-256', b));
async function tagged(tag, ...msg) {
  const t = await sha256(new TextEncoder().encode(tag));
  return sha256(concat(t, t, ...msg));
}

export function randomSecret() {
  for (;;) {
    const d = num(crypto.getRandomValues(new Uint8Array(32)));
    if (d > 0n && d < N) return hex(bytes32(d));
  }
}
export function publicKey(secretHex) {
  return hex(bytes32(affine(mul(num(unhex(secretHex))))[0]));
}

// BIP-340 sign. msg: 32 bytes (Uint8Array). Returns a 64-byte signature as hex.
export async function sign(secretHex, msg, aux = crypto.getRandomValues(new Uint8Array(32))) {
  const d0 = num(unhex(secretHex));
  if (d0 <= 0n || d0 >= N) throw new Error('bad key');
  const [px, py] = affine(mul(d0));
  const d = py & 1n ? N - d0 : d0;
  const t = bytes32(d ^ num(await tagged('BIP0340/aux', aux)));
  const pb = bytes32(px);
  const k0 = mod(num(await tagged('BIP0340/nonce', t, pb, msg)), N);
  if (k0 === 0n) throw new Error('bad nonce');
  const [rx, ry] = affine(mul(k0));
  const k = ry & 1n ? N - k0 : k0;
  const rb = bytes32(rx);
  const e = mod(num(await tagged('BIP0340/challenge', rb, pb, msg)), N);
  return hex(concat(rb, bytes32(mod(k + e * d, N))));
}

// BIP-340 verify (used by the tests; WatchSync authenticates messages with the room key instead).
export async function verify(pubHex, msg, sigHex) {
  const x = num(unhex(pubHex));
  if (x >= P) return false;
  const y2 = mod(x ** 3n + 7n);
  let y = 1n, b = y2, e = (P + 1n) / 4n;
  for (; e > 0n; e >>= 1n) { if (e & 1n) y = mod(y * b); b = mod(b * b); }
  if (mod(y * y) !== y2) return false;
  if (y & 1n) y = P - y;
  const sig = unhex(sigHex);
  const r = num(sig.slice(0, 32)), s = num(sig.slice(32));
  if (r >= P || s >= N) return false;
  const ev = mod(num(await tagged('BIP0340/challenge', sig.slice(0, 32), unhex(pubHex), msg)), N);
  const R = add(mul(s), mul(N - ev, [x, y]));
  if (!R) return false;
  const [Rx, Ry] = affine(R);
  return !(Ry & 1n) && Rx === r;
}

export { hex, unhex };
