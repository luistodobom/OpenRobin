// Citations for a web page in APA 7, MLA 9 and Chicago (17th, notes-bibliography) style,
// built from the page's own metadata (see content/page.js → pageInfo.cite). No network.
//
// meta = { title, authors: [{ name, org }], site, published: 'YYYY-MM-DD…', url, accessed: Date }
// Returns { text, html } — html has the title or site in <i> where the style wants italics.

export const STYLES = { apa: 'APA', mla: 'MLA', chicago: 'Chicago' };

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MLA_MONTHS = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Parse a date string into { y, m, d } (m and d may be missing). Accepts ISO and anything Date understands.
export function parseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return { y: s.getFullYear(), m: s.getMonth(), d: s.getDate() };
  const iso = /^(\d{4})(?:[-/](\d{2})(?:[-/](\d{2}))?)?/.exec(String(s).trim());
  if (iso) return { y: +iso[1], m: iso[2] ? +iso[2] - 1 : undefined, d: iso[3] ? +iso[3] : undefined };
  const t = new Date(s);
  return isNaN(t) ? null : { y: t.getFullYear(), m: t.getMonth(), d: t.getDate() };
}

// "Ada King Lovelace" → { first: 'Ada King', last: 'Lovelace' }; "Lovelace, Ada" stays right.
export function splitName(a) {
  if (a.org) return { org: a.name.trim() };
  const n = a.name.replace(/\s+/g, ' ').trim();
  if (n.includes(',')) { const [last, first] = n.split(',').map(x => x.trim()); return { first, last }; }
  const parts = n.split(' ');
  if (parts.length === 1) return { org: n };
  // keep particles with the surname: "Ludwig van Beethoven" → "van Beethoven"
  let i = parts.length - 1;
  while (i > 1 && /^(van|von|de|da|del|della|di|du|la|le|bin|al|ten|ter)$/i.test(parts[i - 1])) i--;
  return { first: parts.slice(0, i).join(' '), last: parts.slice(i).join(' ') };
}
const initials = first => first.split(/[\s-]+/).filter(Boolean).map(p => `${p[0].toUpperCase()}.`).join(' ');

const sentence = s => s.replace(/[\s.]+$/, '');
const end = s => /[.?!]$/.test(s) ? s : `${s}.`;
const bareUrl = u => u.replace(/^https?:\/\//, '').replace(/\/$/, '');

function apaAuthors(list) {
  const f = list.map(a => a.org || `${a.last}, ${initials(a.first)}`);
  if (f.length === 1) return f[0];
  if (f.length <= 20) return `${f.slice(0, -1).join(', ')}, & ${f.at(-1)}`;
  return `${f.slice(0, 19).join(', ')}, … ${f.at(-1)}`;
}
function mlaAuthors(list) {
  const name = (a, inverted) => a.org || (inverted ? `${a.last}, ${a.first}` : `${a.first} ${a.last}`);
  if (list.length === 1) return name(list[0], true);
  if (list.length === 2) return `${name(list[0], true)}, and ${name(list[1])}`;
  return `${name(list[0], true)}, et al`;
}
function chicagoAuthors(list) {
  const name = (a, inverted) => a.org || (inverted ? `${a.last}, ${a.first}` : `${a.first} ${a.last}`);
  if (list.length === 1) return name(list[0], true);
  if (list.length <= 10) return `${list.slice(0, -1).map((a, i) => name(a, i === 0)).join(', ')}, and ${name(list.at(-1))}`;
  return `${list.slice(0, 7).map((a, i) => name(a, i === 0)).join(', ')}, et al`;
}

export function cite(meta, style = 'apa') {
  const title = sentence((meta.title || '').trim()) || 'Untitled';
  const site = (meta.site || '').trim();
  const url = meta.url || '';
  const authors = (meta.authors || []).filter(a => a?.name?.trim()).map(splitName);
  const pub = parseDate(meta.published);
  const acc = parseDate(meta.accessed || new Date());
  // Don't repeat the site as its own author ("BBC. (2024). Title. BBC.")
  const siteIsAuthor = authors.length === 1 && authors[0].org && site && authors[0].org.toLowerCase() === site.toLowerCase();

  if (style === 'apa') {
    const date = !pub ? 'n.d.' : pub.m == null ? `${pub.y}` : `${pub.y}, ${MONTHS[pub.m]}${pub.d ? ` ${pub.d}` : ''}`;
    const tail = `${site && !siteIsAuthor ? `${end(site)} ` : ''}${url}`.trim();
    if (!authors.length) {
      return {
        text: `${end(title)} (${date}). ${tail}`.trim(),
        html: `<i>${esc(title)}</i>. (${esc(date)}). ${esc(tail)}`.trim(),
      };
    }
    const who = end(apaAuthors(authors));
    return {
      text: `${who} (${date}). ${end(title)} ${tail}`.trim(),
      html: `${esc(who)} (${esc(date)}). <i>${esc(title)}</i>${/[.?!]$/.test(title) ? '' : '.'} ${esc(tail)}`.trim(),
    };
  }

  if (style === 'mla') {
    const d = x => [x.d, x.m != null ? MLA_MONTHS[x.m] : null, x.y].filter(v => v != null).join(' ');
    const who = authors.length && !siteIsAuthor ? `${end(mlaAuthors(authors))} ` : '';
    const parts = [site && `\u0001${site}\u0002`, pub && d(pub), bareUrl(url)].filter(Boolean);
    const body = `${who}“${end(title)}” ${parts.join(', ')}.${pub ? '' : ` Accessed ${d(acc)}.`}`;
    return {
      text: body.replace(/[\u0001\u0002]/g, ''),
      html: esc(body).replace(/\u0001/g, '<i>').replace(/\u0002/g, '</i>'),
    };
  }

  // Chicago, bibliography entry for a web page
  const d = x => x.m == null ? `${x.y}` : `${MONTHS[x.m]}${x.d ? ` ${x.d},` : ''} ${x.y}`;
  const who = authors.length && !siteIsAuthor ? `${end(chicagoAuthors(authors))} ` : '';
  const when = pub ? `${pub.m == null ? '' : 'Published '}${d(pub)}.` : `Accessed ${d(acc)}.`;
  const text = `${who}“${end(title)}” ${site ? `${end(site)} ` : ''}${when} ${url}${url ? '.' : ''}`.replace(/\s+/g, ' ').trim();
  return { text, html: esc(text) };
}
