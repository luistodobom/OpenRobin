// "Load full article": fetch the post's web page and pull out its main text, for feeds that
// only publish a summary. A small readability-style heuristic: prefer the page's own markup
// (<article>, articleBody, <main>), otherwise the block that holds the most paragraph text.
export async function fetchArticle(url, { timeout = 20000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let r;
  try {
    r = await fetch(url, { signal: ctl.signal, credentials: 'omit', redirect: 'follow' });
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? 'The site took too long to answer.' : 'Couldn’t load the page.');
  } finally { clearTimeout(timer); }
  if (!r.ok) throw new Error(`The site answered with error ${r.status}.`);
  const html = await r.text();
  return extractArticle(html, r.url || url);
}

const textLen = el => (el?.textContent || '').replace(/\s+/g, ' ').trim().length;
const linkDensity = el => { const t = textLen(el) || 1; let l = 0; for (const a of el.querySelectorAll('a')) l += textLen(a); return l / t; };

export function extractArticle(html, base) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const title = doc.querySelector('meta[property="og:title"]')?.content || doc.title || '';
  for (const el of doc.querySelectorAll('script,style,noscript,template,iframe:not([src*="youtube"]):not([src*="vimeo"]),form,nav,header:not(article header),footer,aside,[role=navigation],[role=banner],[role=contentinfo],[aria-hidden=true],.share,.social,.related,.newsletter,.comments,#comments,.advert,.ad,[class*="cookie"],[id*="cookie"]')) el.remove();

  const pick = () => {
    const cands = [
      ...doc.querySelectorAll('[itemprop="articleBody"]'),
      ...doc.querySelectorAll('article'),
      ...doc.querySelectorAll('.post-content,.entry-content,.article-content,.article-body,.post-body,.story-body,#article-body'),
      ...doc.querySelectorAll('main,[role=main]'),
    ].filter(el => textLen(el) > 400 && linkDensity(el) < 0.5);
    if (cands.length) {
      // The most specific candidate that still holds most of the text.
      cands.sort((a, b) => textLen(b) - textLen(a));
      const best = cands[0];
      const inner = cands.filter(c => best.contains(c) && c !== best && textLen(c) > textLen(best) * 0.7).sort((a, b) => textLen(a) - textLen(b))[0];
      return inner || best;
    }
    // Score the parents of paragraphs.
    const score = new Map();
    for (const p of doc.querySelectorAll('p,pre,blockquote')) {
      const n = textLen(p);
      if (n < 40) continue;
      const add = (el, w) => el && score.set(el, (score.get(el) || 0) + n * w);
      add(p.parentElement, 1); add(p.parentElement?.parentElement, 0.5);
    }
    let best = null, top = 0;
    for (const [el, s] of score) { const v = s * (1 - linkDensity(el)); if (v > top) { top = v; best = el; } }
    return best;
  };
  const el = pick();
  if (!el || textLen(el) < 200) throw new Error('Couldn’t find the article text on this page.');
  // Drop the duplicate headline at the top.
  const h = el.querySelector('h1');
  if (h && textLen(h) < 300) h.remove();
  return { title, html: el.innerHTML, base };
}
