// Generates revision logs in Google Docs' own format (…/revisions/load and …/revisions/tiles)
// by simulating people writing: typing with typos and corrections, pauses, pastes from outside,
// a cut-and-paste move, a large deletion, a second author and a second tab.
//
//   node test/fixtures/make.mjs     → test/fixtures/{essay,auto,slides}.json
//
// Each file holds { title, kind, tiles, changelog, expect } where `expect` lists what the
// analysis must find (checked by test/engine.mjs and test/run.mjs).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const dir = path.dirname(fileURLToPath(import.meta.url));

// Deterministic random numbers.
function rng(seed) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

const A = '14684862767438074265', B = '09876543210987654321';
const USERS = {
  [A]: { name: 'Alex Writer', color: '#26A69A', anonymous: false },
  [B]: { name: 'Sam Editor', color: '#7E57C2', anonymous: false },
};

class Doc {
  constructor(t0, seed) {
    this.t = t0; this.rev = 0; this.log = []; this.text = { '': '\n' }; this.rand = rng(seed); this.cursor = { '': 0 };
    this.push({ ty: 'is', ibi: 1, s: '\n' }, A);
  }
  push(cmd, user, tab = '') {
    const c = tab ? { ...cmd, tid: tab } : cmd;
    this.log.push([c, Math.round(this.t), user, ++this.rev, `s${user.slice(0, 4)}`, this.rev]);
  }
  wait(ms) { this.t += ms; }
  type(str, user = A, { tab = '', cps = 5, typos = 0.03 } = {}) {
    for (const ch of str) {
      if (/[a-z]/.test(ch) && this.rand() < typos) {
        const wrong = String.fromCharCode(97 + Math.floor(this.rand() * 26));
        this.insert(wrong, user, tab); this.wait(1000 / cps);
        this.wait(250); this.backspace(user, tab); this.wait(1000 / cps);
      }
      this.insert(ch, user, tab);
      this.wait((1000 / cps) * (0.5 + this.rand()) + (ch === '.' ? 800 : 0));
    }
  }
  insert(s, user = A, tab = '') {
    this.ensure(tab);
    const at = this.cursor[tab];
    this.text[tab] = this.text[tab].slice(0, at) + s + this.text[tab].slice(at);
    this.cursor[tab] = at + s.length;
    this.push({ ty: 'is', ibi: at + 1, s }, user, tab);
  }
  backspace(user = A, tab = '') { this.del(this.cursor[tab] - 1, 1, user, tab); }
  del(at, len, user = A, tab = '') {
    const removed = this.text[tab].slice(at, at + len);
    this.text[tab] = this.text[tab].slice(0, at) + this.text[tab].slice(at + len);
    if (this.cursor[tab] > at) this.cursor[tab] = Math.max(at, this.cursor[tab] - len);
    this.push({ ty: 'ds', si: at + 1, ei: at + len }, user, tab);
    return removed;
  }
  moveTo(at, tab = '') { this.cursor[tab] = at; }
  end(tab = '') { this.cursor[tab] = this.text[tab].length - 1; }
  style(user = A) { this.push({ ty: 'as', st: 'text', si: 1, ei: 5, sm: { ts_bd: true } }, user); }
  ensure(tab) { if (!(tab in this.text)) { this.text[tab] = '\n'; this.cursor[tab] = 0; this.push({ ty: 'is', ibi: 1, s: '\n' }, A, tab); } }
  tiles() {
    const tileInfo = [];
    for (let i = 0; i < this.log.length; i += 50) {
      const slice = this.log.slice(i, i + 50);
      tileInfo.push({ start: slice[0][3], end: slice.at(-1)[3], endMillis: slice.at(-1)[1], users: [...new Set(slice.map(e => e[2]))] });
    }
    return { tileInfo, userMap: USERS, firstRev: 1 };
  }
}

const P1 = 'The lighthouse stood at the edge of the cliff, white against the grey sky. Every night its beam swept across the water, and every night the keeper climbed the stairs to trim the wick.';
const P2 = ' Nobody in the village could remember a night when the light had failed.';
const PASTE = 'Lighthouses were once tended by keepers who lived on site, often with their families, in isolated conditions. The introduction of electrification and automatic lamp changers in the twentieth century made keepers unnecessary. Many historic lighthouses have since been converted into museums, hotels and holiday homes, while others remain active aids to navigation maintained by coastguard agencies around the world. ';
const P3 = '\nWhen the storm came in November, the keeper wrote in his log that the waves reached the lantern room.';
const NOTE = '\nNotes: check the dates of the storm.';
const SAM = ' (Sam: great opening!)';

function essay() {
  const t0 = Date.UTC(2026, 10, 3, 16, 0, 0);
  const d = new Doc(t0, 7);
  d.type(P1);
  d.wait(40e3);
  d.type(P2);
  d.style();
  // Session 2, the next day: a paste from outside and more writing.
  d.wait(26 * 3600e3);
  d.end();
  d.insert('\n' + PASTE);
  d.wait(8e3);
  d.type(P3);
  // Cut the first sentence and paste it at the end (a move inside the document).
  d.wait(20e3);
  const firstSentenceEnd = d.text[''].indexOf('. ') + 2;
  const cut = d.del(0, firstSentenceEnd);
  d.wait(3e3);
  d.end();
  d.insert(' ' + cut.trim());
  // Session 3: a second author comments in a second tab, then a large deletion.
  d.wait(3 * 3600e3);
  d.type(NOTE, B, { tab: 't.notes1' });
  d.wait(5e3);
  d.end(); d.type(SAM, B, { typos: 0 });
  d.wait(30e3);
  const at = d.text[''].indexOf('Many historic');
  const len = d.text[''].indexOf('world. ') + 7 - at;
  d.del(at, len);
  return {
    title: 'The Lighthouse (essay)', kind: 'document', tiles: d.tiles(), changelog: d.log,
    expect: {
      text: d.text[''], notes: d.text['t.notes1'], sessions: 3, pastes: 1, moves: 1, bigDeletes: 1, users: 2, tabs: 2,
      flags: ['paste'], noFlags: ['speed', 'nocorrections'],
    },
  };
}

// Text "typed" by an auto-typer: fast, evenly spaced, no corrections.
function auto() {
  const t0 = Date.UTC(2026, 10, 5, 20, 0, 0);
  const d = new Doc(t0, 3);
  const long = (P1 + P2 + ' ' + PASTE).repeat(4);
  d.type(long, A, { cps: 14, typos: 0 });
  return {
    title: 'Auto-typed', kind: 'document', tiles: d.tiles(), changelog: d.log,
    expect: { text: d.text[''], sessions: 1, pastes: 0, flags: ['speed', 'nocorrections', 'lowrevision'] },
  };
}

// A Google Slides log in its own format (arrays with numeric opcodes; see changelog.js).
function slides() {
  const t0 = Date.UTC(2026, 10, 6, 9, 0, 0);
  const log = [];
  let t = t0, rev = 0;
  const add = (cmd, user = A, dt = 300) => { t += dt; log.push([cmd, t, user, ++rev, 'sx', rev]); };
  // Revision 1: master, a layout with placeholder text, the first slide and its notes page.
  add([[12, 'p2', 0, 1, [1, 'simple-light-2', 2, 'TITLE']], [3, 'p2_i0', 108, [1, 0, 0, 1, 0, 0], [55, 0], 'p2'], [15, 'p2_i0', null, 0, '\n\n\n\n'],
    [12, 'p', 0, 0, [1, 'simple-light-2', 2, 'TITLE']], [3, 'i0', 108, [1, 0, 0, 1, 0, 0], [54, 4], 'p'], [3, 'i1', 108, [1, 0, 0, 1, 0, 0], [54, 13], 'p'],
    [3, 'i3', 108, [1, 0, 0, 1, 0, 0], [54, 1], 'p:notes']]);
  const typeIn = (shape, text, user = A) => { let at = 0; for (const ch of text) add([15, shape, null, at++, ch], user); return at; };
  typeIn('i0', 'Quarterly reveiw');
  add([16, 'i0', null, 13, 16]);            // delete "eiw"
  typeIn2('i0', 13, 'iew');
  typeIn('i1', 'Growth in every region');
  add([17, 'i1', null, 0, 6, [], [4, [null, 1]], [], 1]);
  t += 40 * 60e3;
  add([[12, 'g2', 1, 0, [1, 'simple-light-2', 2, 'TITLE_AND_BODY']], [3, 'g2_i0', 108, [1, 0, 0, 1, 0, 0], [54, 4], 'g2']], B);
  typeIn('g2_i0', 'Next steps', B);
  typeIn('i3', 'Mention the new office.', B);
  function typeIn2(shape, at, text) { for (const ch of text) add([15, shape, null, at++, ch]); }
  const d = { tiles: () => ({ tileInfo: [{ start: 1, end: rev, endMillis: t, users: [A, B] }], userMap: USERS, firstRev: 1 }) };
  return { title: 'Quarterly review', kind: 'presentation', tiles: d.tiles(), changelog: log,
    expect: { sessions: 2, users: 2, edits: null, shapes: { i0: 'Quarterly review', i1: 'Growth in every region', g2_i0: 'Next steps', i3: 'Mention the new office.' } } };
}

// A longer essay for store screenshots and the demo video: four sessions over three days,
// a teacher's comment, and one paste from a website.
function story() {
  const t0 = Date.UTC(2026, 10, 9, 17, 5, 0);
  const d = new Doc(t0, 11);
  const S1 = 'Why Lighthouses Still Matter\n\nFor more than two thousand years, people have built towers of light along dangerous coasts. The Pharos of Alexandria guided ships into one of the busiest harbours of the ancient world, and its name still means lighthouse in several languages.';
  const S2 = ' Today most ships navigate by satellite, so it is easy to think lighthouses are relics. I want to argue the opposite: they still save lives, they shaped the communities around them, and they remind us what careful attention looks like.\n\n';
  const S3 = 'First, satellites fail. A ship that loses power or GPS in a storm still needs a fixed point it can see. Coastguards keep hundreds of lights active for exactly this reason, and sailors still learn to read each light by its colour and rhythm.';
  const PASTE2 = '\n\nThe Fresnel lens, invented by Augustin-Jean Fresnel in 1822, uses concentric rings of prisms to bend light into a narrow beam, allowing a single lamp to be seen more than twenty nautical miles away.';
  const S4 = '\n\nSecond, lighthouses built towns. Keepers and their families needed supplies, schools and doctors, and small harbours grew around them. My grandmother grew up in one of those villages and still talks about the sound of the foghorn at night.';
  const S5 = '\n\nFinally, the keeper\u2019s job was about attention: trimming the wick, winding the clockwork, writing the log every hour. It is a good model for any work that matters.';
  d.type(S1, A, { cps: 4.5 });
  d.wait(90e3);
  d.type(S2, A, { cps: 4.2 });
  d.wait(22 * 3600e3);
  d.end(); d.type(S3, A, { cps: 4.8 });
  d.wait(60e3);
  d.end(); d.insert(PASTE2);
  d.wait(25e3);
  d.end(); d.type(S4, A, { cps: 4.4 });
  d.wait(26 * 3600e3);
  // Rewrites the start of the conclusion, then finishes.
  d.end(); d.type(S5, A, { cps: 4.0 });
  d.wait(5 * 3600e3);
  d.end(); d.type('\n\n[Teacher: strong argument \u2014 add a source for the Pharos.]', B, { cps: 6, typos: 0 });
  return { title: 'Why Lighthouses Still Matter', kind: 'document', tiles: d.tiles(), changelog: d.log, expect: { text: d.text[''] } };
}

for (const [name, f] of Object.entries({ essay, auto, slides, story })) {
  fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(f()));
  console.log(`test/fixtures/${name}.json`);
}
