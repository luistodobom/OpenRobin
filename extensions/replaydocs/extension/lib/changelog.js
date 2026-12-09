// Turns Google Docs' revision log into a compact, columnar list of text edits.
//
// The log (…/revisions/load) is a list of entries [command, timeMs, userId, revision, sessionId, …].
// A command is an object with a type `ty`:
//   is   insert string `s` at 1-based index `ibi`
//   iss  the same, as a suggestion
//   ds   delete the inclusive 1-based range `si`…`ei`
//   dss  the same, as a suggestion
//   mlti several commands in `mts`
//   as / ae / ue / de / …  styles, entities (images, lists…), counted as formatting edits
// Multi-tab documents tag commands with the tab they apply to; any string property that looks
// like a tab id ("t.abc123") is used, and everything else goes to the first tab.
// Google Slides logs a different model (arrays with numeric opcodes, see applySlides).

export const K_INSERT = 1, K_DELETE = 2, K_FORMAT = 3, K_OTHER = 4;

const TAB_RE = /^t\.[0-9a-z_-]+$/i;

export function createLog() {
  return {
    n: 0, cap: 0,
    t: new Float64Array(0), u: new Uint16Array(0), k: new Uint8Array(0), tab: new Uint16Array(0),
    at: new Uint32Array(0), len: new Uint32Array(0), rev: new Uint32Array(0),
    s: [],           // inserted text per op (null for other kinds)
    users: [],       // [{ id, name, color, anonymous }]
    tabs: [{ id: 't.0', name: '' }],
    pages: [],       // Slides: [{ id, index, type, order }]
    kind: '',        // 'presentation' once Slides commands are seen
    lastRev: 0,
  };
}

function grow(log, need) {
  if (need <= log.cap) return;
  const cap = Math.max(need, log.cap * 2, 1024);
  for (const [key, T] of [['t', Float64Array], ['u', Uint16Array], ['k', Uint8Array], ['tab', Uint16Array], ['at', Uint32Array], ['len', Uint32Array], ['rev', Uint32Array]]) {
    const a = new T(cap); a.set(log[key].subarray(0, log.n)); log[key] = a;
  }
  log.cap = cap;
}

function push(log, t, u, k, tab, at, len, rev, s) {
  grow(log, log.n + 1);
  const i = log.n++;
  log.t[i] = t; log.u[i] = u; log.k[i] = k; log.tab[i] = tab; log.at[i] = at; log.len[i] = len; log.rev[i] = rev;
  log.s[i] = s ?? null;
}

export function userIndex(log, id, info) {
  let i = log.users.findIndex(x => x.id === id);
  if (i < 0) {
    i = log.users.length;
    log.users.push({ id, name: info?.name || '', color: info?.color || '', anonymous: !!info?.anonymous });
  } else if (info) {
    const x = log.users[i];
    if (info.name) x.name = info.name;
    if (info.color) x.color = info.color;
    if ('anonymous' in info) x.anonymous = !!info.anonymous;
  }
  return i;
}

function tabIndex(log, id) {
  if (!id) return 0;
  let i = log.tabs.findIndex(x => x.id === id);
  if (i < 0) {
    // The first tab of a tabbed document is "t.0"; documents without tabs never name one.
    i = log.tabs.length; log.tabs.push({ id, name: '' });
  }
  return i;
}

function findTab(cmd) {
  for (const key in cmd) {
    const v = cmd[key];
    if (typeof v === 'string' && TAB_RE.test(v) && key !== 's') return v;
  }
  return null;
}

// Google Slides commands are arrays whose first element is an opcode. Seen in real logs:
//   [3,  shapeId, type, transform, props, pageId]  create a shape on a page
//   [12, pageId, index, pageType, …]               create a page (pageType 0 = slide, 1 = layout)
//   [15, shapeId, null, index, text]               insert text in a shape (0-based index)
//   [16, shapeId, null, start, end]                delete text in a shape (end exclusive)
//   [17, shapeId, null, start, end, …]             text style
// Each shape's text is kept as its own buffer (a "tab" in the log) tagged with its page.
function applySlides(log, cmd, t, u, rev) {
  const op = cmd[0];
  if (Array.isArray(op)) { for (const c of cmd) if (Array.isArray(c)) applySlides(log, c, t, u, rev); return; }
  if (op === 15 && typeof cmd[4] === 'string' && typeof cmd[1] === 'string') {
    if (cmd[4].length) push(log, t, u, K_INSERT, shapeIndex(log, cmd[1]), Math.max(0, cmd[3] | 0), cmd[4].length, rev, cmd[4]);
    return;
  }
  if (op === 16 && typeof cmd[1] === 'string' && typeof cmd[3] === 'number' && typeof cmd[4] === 'number') {
    if (cmd[4] > cmd[3]) push(log, t, u, K_DELETE, shapeIndex(log, cmd[1]), cmd[3], cmd[4] - cmd[3], rev, null);
    return;
  }
  if (op === 3 && typeof cmd[1] === 'string') {
    const i = shapeIndex(log, cmd[1]);
    if (typeof cmd[5] === 'string') log.tabs[i].page = cmd[5];
  } else if (op === 12 && typeof cmd[1] === 'string') {
    log.pages = log.pages || [];
    const p = log.pages.find(x => x.id === cmd[1]);
    const rec = { id: cmd[1], index: +cmd[2] || 0, type: +cmd[3] || 0, order: log.pages.length };
    if (p) Object.assign(p, rec, { order: p.order }); else log.pages.push(rec);
  }
  push(log, t, u, K_FORMAT, 0, 0, 0, rev, null);
}

function shapeIndex(log, id) {
  const key = `shape:${id}`;
  let i = log.tabs.findIndex(x => x.id === key);
  if (i < 0) { i = log.tabs.length; log.tabs.push({ id: key, name: '', shape: id, page: '' }); }
  return i;
}

function applyCommand(log, cmd, t, u, rev, tab) {
  if (!cmd || typeof cmd !== 'object') return;
  if (Array.isArray(cmd)) { log.kind = 'presentation'; applySlides(log, cmd, t, u, rev); return; }
  const own = findTab(cmd);
  const tb = own ? tabIndex(log, own) : tab;
  switch (cmd.ty) {
    case 'is': case 'iss':
      if (typeof cmd.s === 'string' && cmd.s.length) push(log, t, u, K_INSERT, tb, Math.max(0, (cmd.ibi ?? 1) - 1), cmd.s.length, rev, cmd.s);
      return;
    case 'ds': case 'dss': {
      const si = cmd.si ?? 1, ei = cmd.ei ?? si;
      if (ei >= si) push(log, t, u, K_DELETE, tb, Math.max(0, si - 1), ei - si + 1, rev, null);
      return;
    }
    case 'mlti':
      for (const c of cmd.mts || []) applyCommand(log, c, t, u, rev, tb);
      return;
    case undefined: break;
    default:
      // Wrappers we don't know yet that hold a list of commands.
      for (const key in cmd) {
        const v = cmd[key];
        if (Array.isArray(v) && v.length && v.every(c => c && typeof c === 'object' && 'ty' in c)) {
          for (const c of v) applyCommand(log, c, t, u, rev, tb);
          return;
        }
        if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.ty === 'string') { applyCommand(log, v, t, u, rev, tb); return; }
      }
      push(log, t, u, K_FORMAT, tb, 0, 0, rev, null);
      return;
  }
  push(log, t, u, K_OTHER, tb, 0, 0, rev, null);
}

// Adds one …/revisions/load response (already parsed) to the log.
export function appendChangelog(log, data) {
  for (const entry of data?.changelog || []) {
    const [cmd, t, uid, rev] = entry;
    if (typeof rev === 'number' && rev <= log.lastRev) continue; // already have it (overlapping batch)
    const u = userIndex(log, String(uid ?? ''), null);
    applyCommand(log, cmd, +t || 0, u, rev | 0, 0);
    if (typeof rev === 'number') log.lastRev = Math.max(log.lastRev, rev);
  }
}

// Users from …/revisions/tiles ("userMap": { id: { name, color, anonymous } }).
export function addUsers(log, userMap) {
  for (const [id, info] of Object.entries(userMap || {})) userIndex(log, id, info);
}

// Plain-object form for IndexedDB / messages (typed arrays trimmed to length).
export function packLog(log) {
  const n = log.n;
  return {
    n, lastRev: log.lastRev, users: log.users, tabs: log.tabs, pages: log.pages || [], kind: log.kind || '', s: log.s.slice(0, n),
    t: log.t.slice(0, n), u: log.u.slice(0, n), k: log.k.slice(0, n), tab: log.tab.slice(0, n),
    at: log.at.slice(0, n), len: log.len.slice(0, n), rev: log.rev.slice(0, n),
  };
}

export function unpackLog(p) {
  return { ...p, cap: p.n, s: p.s.slice() };
}

// Parses the ")]}'\n{…}" JSON Google returns.
export function parseGoogleJSON(text) {
  return JSON.parse(text.replace(/^\)\]\}'\s*/, ''));
}
