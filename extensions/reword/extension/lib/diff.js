// Turns "original text" + "corrected text" (what the model returns) into a list of small,
// independent edits with character offsets into the original. Working from a corrected copy
// rather than asking the model for offsets is far more reliable with small on-device models:
// they are good at fixing text and bad at counting characters.

const TOKEN = /\s+|[\p{L}\p{M}\p{N}_'’]+(?:[-.][\p{L}\p{M}\p{N}_'’]+)*|[^\s\p{L}\p{M}\p{N}]/gu;
const isSpace = t => /^\s+$/.test(t);
const isWord = t => /[\p{L}\p{N}]/u.test(t);

function tokenize(s) {
  const out = [];
  for (const m of s.matchAll(TOKEN)) out.push({ t: m[0], i: m.index });
  return out;
}

// Longest common subsequence on tokens (texts are checked a paragraph at a time, so n·m stays small).
function lcs(a, b) {
  const n = a.length, m = b.length;
  if (n * m > 4e6) return null;
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i].t === b[j].t ? dp[(i + 1) * w + j + 1] + 1 : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const pairs = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i].t === b[j].t) { pairs.push([i, j]); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  return pairs;
}

function lev(a, b) {
  if (Math.abs(a.length - b.length) > 4) return 99;
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

const stripPunct = s => s.replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();

// Kind of change, for the card's label and the underline colour.
export function classify(orig, repl) {
  const o = orig.trim(), r = repl.trim();
  if (o.toLowerCase() === r.toLowerCase() && o !== r) return 'capitalization';
  if (stripPunct(o) === stripPunct(r)) return 'punctuation';
  const ow = o.split(/\s+/).filter(isWord), rw = r.split(/\s+/).filter(isWord);
  if (ow.length === 1 && rw.length === 1) {
    const a = stripPunct(o).toLowerCase(), b = stripPunct(r).toLowerCase();
    if (a === b) return 'punctuation'; // "dont" → "don't"
    if (a.length >= 4 && lev(a, b) <= Math.max(1, Math.floor(a.length / 4))) return 'spelling';
    return 'word';
  }
  if (ow.join('') === rw.join('')) return 'spelling'; // "alot" → "a lot", "every one" → "everyone"
  return 'grammar';
}

export const EXPLAIN = {
  spelling: 'This word may be misspelled.',
  word: 'This word doesn’t fit here. It may be the wrong word or the wrong form.',
  capitalization: 'Capitalization looks wrong here.',
  punctuation: 'Punctuation is missing or incorrect.',
  grammar: 'This phrase is grammatically incorrect.',
};

// Returns [{ start, end, original, replacement, type }] with offsets into `orig`.
export function diffEdits(orig, corr, { maxWords = 6 } = {}) {
  if (orig === corr) return [];
  const a = tokenize(orig), b = tokenize(corr);
  const pairs = lcs(a, b);
  if (!pairs) return [];
  // Walk the gaps between matched tokens.
  const raw = [];
  let pi = 0, pj = 0;
  for (const [i, j] of [...pairs, [a.length, b.length]]) {
    if (i > pi || j > pj) raw.push({ a0: pi, a1: i, b0: pj, b1: j });
    pi = i + 1; pj = j + 1;
  }
  // Gaps separated only by matched whitespace are one change ("alot" → "a lot").
  for (let k = raw.length - 1; k > 0; k--) {
    const p = raw[k - 1], c = raw[k];
    if (a.slice(p.a1, c.a0).every(x => isSpace(x.t))) { p.a1 = c.a1; p.b1 = c.b1; raw.splice(k, 1); }
  }
  const at = (toks, k, s) => (k < toks.length ? toks[k].i : s.length);
  const edits = [];
  for (let { a0, a1, b0, b1 } of raw) {
    // Pure whitespace changes ("two  spaces") are noise for most writers: skip them.
    const ao = a.slice(a0, a1).map(x => x.t).join(''), bo = b.slice(b0, b1).map(x => x.t).join('');
    if (!ao.trim() && !bo.trim()) continue;
    // A deletion is shown as "this word + the next one → the next one" (or previous at the end),
    // an insertion as "previous word → previous word + insertion", so there is always something
    // to underline and the card reads naturally.
    if (!ao.trim() || !bo.trim()) {
      const grow = (dir) => {
        // extend over adjacent whitespace + one word in both texts (they're equal there)
        if (dir > 0) {
          while (a1 < a.length && b1 < b.length && isSpace(a[a1].t) && a[a1].t === b[b1].t) { a1++; b1++; }
          if (a1 < a.length && b1 < b.length && a[a1].t === b[b1].t) { a1++; b1++; return true; }
        } else {
          while (a0 > 0 && b0 > 0 && isSpace(a[a0 - 1].t) && a[a0 - 1].t === b[b0 - 1].t) { a0--; b0--; }
          if (a0 > 0 && b0 > 0 && a[a0 - 1].t === b[b0 - 1].t) { a0--; b0--; return true; }
        }
        return false;
      };
      if (!ao.trim()) { if (!grow(-1)) grow(1); } // insertion: attach to previous word
      else if (!grow(1)) grow(-1);               // deletion: attach to next word
    }
    // trim shared whitespace at both ends
    while (a0 < a1 && b0 < b1 && isSpace(a[a0].t) && a[a0].t === b[b0].t) { a0++; b0++; }
    while (a1 > a0 && b1 > b0 && isSpace(a[a1 - 1].t) && a[a1 - 1].t === b[b1 - 1].t) { a1--; b1--; }
    const start = at(a, a0, orig), end = at(a, a1, orig);
    const original = orig.slice(start, end);
    const replacement = corr.slice(at(b, b0, corr), at(b, b1, corr));
    if (!original.trim() || original === replacement) continue;
    const words = original.split(/\s+/).filter(isWord).length;
    if (words > maxWords) continue; // that's a rewrite, not a correction
    edits.push({ start, end, original, replacement, type: classify(original, replacement) });
  }
  // Merge edits that touch or overlap (grown deletions/insertions next to another change).
  edits.sort((x, y) => x.start - y.start);
  const merged = [];
  for (const e of edits) {
    const last = merged[merged.length - 1];
    if (last && e.start <= last.end) {
      // Rebuild from the corrected text is not possible here without the token map, so keep the
      // first and drop the overlapping one; it will be found again on the next check.
      continue;
    }
    merged.push(e);
  }
  return merged;
}

// How much of the text the model changed (0..1); used to discard runaway rewrites.
export function changeRatio(orig, edits) {
  const words = orig.split(/\s+/).filter(isWord).length || 1;
  const changed = edits.reduce((n, e) => n + Math.max(1, e.original.split(/\s+/).filter(isWord).length), 0);
  return changed / words;
}
