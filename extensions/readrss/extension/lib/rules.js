// Rules ("filters" / keyword alerts): if a post matches, do something with it.
//   { id, field: 'title'|'any'|'author'|'link', op: 'contains'|'not'|'regex', value,
//     scope: '' (all feeds) | 'folder:<name>' | 'feed:<id>', action: 'hide'|'highlight'|'notify'|'read'|'star', enabled }
import { htmlToText } from './feed.js';

export const FIELDS = { title: 'Title', any: 'Title or content', author: 'Author', link: 'Link' };
export const OPS = { contains: 'contains', not: 'doesn’t contain', regex: 'matches regex' };
export const ACTIONS = { hide: 'Hide it', highlight: 'Highlight it', notify: 'Notify me', read: 'Mark it read', star: 'Star it' };

export async function getRules() {
  const { rules = [] } = await chrome.storage.local.get('rules');
  return rules;
}
export async function setRules(rules) { await chrome.storage.local.set({ rules }); }

function compile(rule) {
  if (rule.op === 'regex') {
    try { return new RegExp(rule.value, 'i'); } catch { return null; }
  }
  // "contains": comma-separated alternatives, case-insensitive, whole phrase
  const terms = String(rule.value || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
  return terms.length ? { test: s => terms.some(t => s.toLowerCase().includes(t)) } : null;
}

export function validRegex(v) { try { new RegExp(v, 'i'); return true; } catch { return false; } }

function inScope(rule, item, feed) {
  if (!rule.scope) return true;
  if (rule.scope.startsWith('feed:')) return rule.scope.slice(5) === item.feedId;
  if (rule.scope.startsWith('folder:')) return (feed?.folder || '') === rule.scope.slice(7);
  return true;
}

function fieldText(rule, item) {
  switch (rule.field) {
    case 'title': return item.title || '';
    case 'author': return item.author || '';
    case 'link': return item.link || '';
    default: return `${item.title || ''}\n${item.summary || ''}\n${htmlToText(item.content || '')}`;
  }
}

// Returns the set of actions that apply to this item.
export function matchRules(rules, item, feed) {
  const acts = new Set();
  for (const r of rules) {
    if (r.enabled === false || !inScope(r, item, feed)) continue;
    const re = compile(r);
    if (!re) continue;
    const hit = re.test(fieldText(r, item));
    if (r.op === 'not' ? !hit : hit) acts.add(r.action);
  }
  return acts;
}

// Applies actions to an item object (mutates). `notify` is returned for the caller.
export function applyActions(item, acts) {
  if (acts.has('hide')) item.hidden = 1;
  if (acts.has('highlight')) item.highlight = 1;
  if (acts.has('read')) item.read = 1;
  if (acts.has('star')) item.starred = 1;
  return acts.has('notify');
}
