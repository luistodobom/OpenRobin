// Reads a Google Docs / Slides revision log from inside the document's own tab.
//
// The functions passed to chrome.scripting.executeScript must be self-contained (they are
// serialised and run in the page's isolated world), so each one repeats the little it needs.
// They only talk to the document's own origin (docs.google.com), with the session the tab
// already has, exactly like File → Version history does.

// Runs in the Docs tab. Returns what the extension needs to start: ids, title, revision count,
// authors. `tokenFromMain` is the token read from the page's main world (fallback).
export function pageInfo(tokenFromMain) {
  const m = location.pathname.match(/^(\/(document|presentation)(?:\/u\/\d+)?\/d\/([\w-]+))/);
  if (!m) return { error: 'not-doc' };
  const [, base, kind, id] = m;
  let token = tokenFromMain || '';
  if (!token) {
    for (const s of document.scripts) {
      const t = s.textContent;
      if (!t || t.length < 50) continue;
      const hit = t.match(/"info_params"\s*:\s*\{[^{}]*?"token"\s*:\s*"([^"]+)"/);
      if (hit) { token = hit[1]; break; }
    }
  }
  const title = (document.title || '').replace(/\s+-\s+Google (Docs|Slides)$/, '').trim();
  // Tabs of a multi-tab document, from the outline's tab list (best effort; names only).
  const tabs = [];
  for (const el of document.querySelectorAll('[id^="t."], [data-tab-id], [data-id^="t."]')) {
    const tid = el.getAttribute('data-tab-id') || el.getAttribute('data-id') || el.id;
    if (!/^t\.[\w-]+$/.test(tid) || tabs.some(t => t.id === tid)) continue;
    const name = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 80);
    tabs.push({ id: tid, name });
  }
  return { base, kind, id, token, title, tabs, url: location.origin + base + '/edit' };
}

// Runs in the Docs tab: GET a path under the document and return its text.
export async function pageGet(path) {
  try {
    const r = await fetch(path, { credentials: 'include', headers: { 'x-same-domain': '1' } });
    const text = await r.text();
    return { status: r.status, text };
  } catch (e) {
    return { status: 0, error: String(e && e.message || e) };
  }
}

// Main-world probe for the token Docs keeps in a global.
export function mainToken() {
  try { return (window._docs_flag_initialData && window._docs_flag_initialData.info_params && window._docs_flag_initialData.info_params.token) || ''; }
  catch { return ''; }
}

// URLs of the two endpoints (extension side).
export function tilesPath(info) {
  const q = new URLSearchParams({ id: info.id, start: '1', showDetailedRevisions: 'false', filterNamed: 'false', includes_info_params: 'true' });
  if (info.token) q.set('token', info.token);
  return `${info.base}/revisions/tiles?${q}`;
}
export function loadPath(info, start, end) {
  const q = new URLSearchParams({ id: info.id, start: String(start), end: String(end), includes_info_params: 'true' });
  if (info.token) q.set('token', info.token);
  return `${info.base}/revisions/load?${q}`;
}
