// Invite links: the page being watched plus "#watchsync=<room key>.<host id>".
//
// The room key lives in the URL *fragment*, which browsers never send to the website, so the
// site (and anyone watching network traffic) never learns it. Possessing the link is what lets
// someone join, exactly like a Teleparty or Watch2Gether room link.
const B64 = s => s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const toB64url = u8 => B64(btoa(String.fromCharCode(...u8)));
export const fromB64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));

export const newId = () => toB64url(crypto.getRandomValues(new Uint8Array(6)));
export function newRoom() {
  return { key: toB64url(crypto.getRandomValues(new Uint8Array(32))), host: newId() };
}

const RE = /[#&]watchsync=([A-Za-z0-9_-]{43})\.([A-Za-z0-9_-]{8})/;
// Accepts a full invite link, or just the "#watchsync=…" part.
export function parseInvite(text) {
  const m = RE.exec(String(text || '').trim());
  return m ? { key: m[1], host: m[2] } : null;
}
export function stripInvite(url) {
  try {
    const u = new URL(url);
    u.hash = u.hash.replace(/[#&]?watchsync=[^&]*/, '').replace(/^#$/, '');
    return u.href.replace(/#$/, '');
  } catch { return url; }
}
export function inviteLink(pageUrl, room) {
  const u = new URL(stripInvite(pageUrl));
  u.hash = `watchsync=${room.key}.${room.host}`;
  return u.href;
}
// Short, stable id for a room (used for the recent-rooms list), never the key itself.
export async function roomId(key) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('watchsync/id/' + key)));
  return toB64url(h.slice(0, 9));
}
