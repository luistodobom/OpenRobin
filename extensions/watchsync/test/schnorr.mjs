// BIP-340 test vectors for lib/schnorr.js (from the BIP's test-vectors.csv).
import { sign, verify, publicKey, unhex, randomSecret } from '../extension/lib/schnorr.js';
import assert from 'node:assert/strict';

const V = [
  ['0000000000000000000000000000000000000000000000000000000000000003', 'F9308A019258C31049344F85F89D5229B531C845836F99B08601F113BCE036F9',
    '0000000000000000000000000000000000000000000000000000000000000000', '0000000000000000000000000000000000000000000000000000000000000000',
    'E907831F80848D1069A5371B402410364BDF1C5F8307B0084C55F1CE2DCA821525F66A4A85EA8B71E482A74F382D2CE5EBEEE8FDB2172F477DF4900D310536C0'],
  ['B7E151628AED2A6ABF7158809CF4F3C762E7160F38B4DA56A784D9045190CFEF', 'DFF1D77F2A671C5F36183726DB2341BE58FEAE1DA2DECED843240F7B502BA659',
    '0000000000000000000000000000000000000000000000000000000000000001', '243F6A8885A308D313198A2E03707344A4093822299F31D0082EFA98EC4E6C89',
    '6896BD60EEAE296DB48A229FF71DFE071BDE413E6D43F917DC8DCF8C78DE33418906D11AC976ABCCB20B091292BFF4EA897EFCB639EA871CFA95F6DE339E4B0A'],
];
for (const [sk, pk, aux, msg, sig] of V) {
  assert.equal(publicKey(sk.toLowerCase()), pk.toLowerCase());
  assert.equal(await sign(sk.toLowerCase(), unhex(msg), unhex(aux)), sig.toLowerCase());
  assert.ok(await verify(pk.toLowerCase(), unhex(msg), sig.toLowerCase()));
}
const sk = randomSecret(), m = crypto.getRandomValues(new Uint8Array(32));
const t = performance.now();
const s = await sign(sk, m);
console.log(`sign ${(performance.now() - t).toFixed(1)} ms`);
assert.ok(await verify(publicKey(sk), m, s));
m[0] ^= 1;
assert.ok(!(await verify(publicKey(sk), m, s)));
console.log('schnorr: all vectors pass');
