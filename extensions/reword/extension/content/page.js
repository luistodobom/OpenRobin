// Whole-page translation, bilingual (the translation under each paragraph) or in place.
// Paragraphs on screen go first, the rest as you scroll, and content added later (feeds,
// infinite scroll) is translated too. "Show original" puts the page back exactly as it was:
// added elements are removed and every replaced text node gets its original text back.
(() => {
  const RW = globalThis.RW;
  if (!RW || RW.page) return;
  const P = RW.page = { on: false };

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SVG', 'MATH', 'CANVAS', 'IFRAME', 'OBJECT', 'VIDEO', 'AUDIO', 'REWORD-UI']);
  const INLINE = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'DATA', 'DFN', 'EM', 'FONT', 'I', 'MARK', 'Q', 'RUBY', 'RT', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'LABEL', 'WBR', 'BR', 'IMG', 'BUTTON', 'DEL', 'INS']);
  const hasLetters = s => /\p{L}{2}/u.test(s);
  const MAIN = 'main, article, [role="main"], #content, #main, .mw-parser-output';
  const DIALOG = 'dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], [id*="consent" i], [class*="consent" i], [id*="cookie" i], [class*="cookie" i]';
  // Text that says which language the page is in: its longest paragraphs, in the main
  // content if there is one, never a cookie or consent dialog (often in another language).
  function pageSample(blocks) {
    const items = blocks || [...document.querySelectorAll('p, li, h1, h2, h3, td, blockquote')];
    const ok = items.map(b => b.loose || b.el || b).filter(el => el?.isConnected && !el.closest(DIALOG));
    const mains = ok.filter(el => el.closest(MAIN));
    const pick = (mains.length >= 3 ? mains : ok).map(el => (el.innerText || el.textContent || '').trim()).filter(hasLetters);
    pick.sort((a, b) => b.length - a.length);
    return pick.slice(0, 12).join('\n').slice(0, 1500);
  }

  // ---- translation-only mode keeps links and formatting: a block's inline elements are sent
  // as bare tags (<a>…</a>), and the translation is rebuilt around the page's own elements.
  const MARKUP_TAGS = new Set(['A', 'B', 'STRONG', 'I', 'EM', 'U', 'SPAN', 'SMALL', 'MARK', 'SUB', 'SUP', 'CITE', 'ABBR', 'Q', 'S', 'TIME', 'FONT', 'CODE', 'DFN', 'INS', 'DEL']);
  const escT = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  function serialize(el, els) {
    let out = '';
    for (const c of el.childNodes) {
      if (c.nodeType === 3) out += escT(c.data.replace(/\s+/g, ' '));
      else if (c.nodeType === 1) {
        if (c.tagName === 'CODE' && c.closest('pre')) return null;
        if (!MARKUP_TAGS.has(c.tagName)) return null;
        const t = c.tagName.toLowerCase();
        (els[t] ||= []).push(c);
        const inner = serialize(c, els);
        if (inner == null) return null;
        out += `<${t}>${inner}</${t}>`;
      } else if (c.nodeType !== 8) return null;
    }
    return out;
  }
  // Parse "text <a>more <b>bold</b></a> text" back into nodes, reusing the original elements.
  function rebuild(rec, tr) {
    const used = new Map(), next = {};
    const root = { kids: [] };
    const stack = [root];
    for (const m of tr.matchAll(/<(\/?)([a-z]+)\s*>|[^<]+|</gi)) {
      if (m[2]) {
        const t = m[2].toLowerCase();
        if (m[1]) { const top = stack.pop(); if (!top.tag || top.tag !== t || !stack.length) return null; continue; }
        const i = next[t] = (next[t] ?? -1) + 1;
        const el = rec.els[t]?.[i];
        if (!el) return null;
        const node = { tag: t, el, kids: [] };
        stack[stack.length - 1].kids.push(node);
        stack.push(node);
      } else stack[stack.length - 1].kids.push(unesc(m[0]));
    }
    if (stack.length !== 1) return null;
    for (const t in rec.els) if ((next[t] ?? -1) + 1 !== rec.els[t].length) return null; // every element must come back
    const make = n => {
      if (typeof n === 'string') return document.createTextNode(n);
      if (!undo.has(n.el)) undo.set(n.el, [...n.el.childNodes]);
      n.el.replaceChildren(...n.kids.map(make));
      return n.el;
    };
    return root.kids.map(make);
  }
  function nodeRecs(el) {
    const out = [];
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: n => (n.parentElement && skipEl(n.parentElement) && n.parentElement !== el ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) });
    for (let n; (n = w.nextNode());) if (hasLetters(n.data)) out.push({ el, node: n, kind: 'node', text: n.data.trim() });
    return out;
  }
  const undo = new Map(); // element → its original child nodes (translation-only mode)
  const dirs = new Map(); // element → original dir attribute
  function rtlOn(el) { if (el && !dirs.has(el)) { dirs.set(el, el.getAttribute('dir')); el.setAttribute('dir', 'rtl'); } }

  let state = null; // { to, from, mode, blocks: Map<el, rec>, io, mo, done, total }
  const added = new Set();   // elements we inserted (bilingual)
  const replaced = new Map(); // text node → original data (replace mode)

  function skipEl(el) {
    if (SKIP.has(el.tagName) || RW.isOurs(el)) return true;
    if (el.isContentEditable || el.getAttribute?.('translate') === 'no' || el.classList?.contains('notranslate') || el.hasAttribute?.('data-reword-tr')) return true;
    if (el.getAttribute?.('aria-hidden') === 'true') return true;
    // Side by side, menus and buttons would break the page's layout: translate the content only.
    if (state?.mode !== 'replace' && (el.tagName === 'BUTTON' || el.tagName === 'NAV' || /^(navigation|menu|menubar|tablist|toolbar|tooltip)$/.test(el.getAttribute?.('role') || ''))) return true;
    return false;
  }
  // Text for screen readers only (1-px boxes, clipped) and text hidden by indentation.
  function invisible(el, cs) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return true;
    if (cs.position === 'absolute' && (cs.clip.startsWith('rect') || /inset\(50%/.test(cs.clipPath))) return true;
    if (parseFloat(cs.textIndent) < -500 || parseFloat(cs.fontSize) < 2 || cs.opacity === '0') return true;
    return false;
  }
  // The smallest block-level elements that contain text: a paragraph, list item, heading,
  // table cell, or a div whose children are all inline.
  function collect(root) {
    const out = [];
    const visit = el => {
      if (skipEl(el)) return;
      let inlineOnly = true, text = false;
      for (const c of el.childNodes) {
        if (c.nodeType === 3) { if (hasLetters(c.data)) text = true; }
        else if (c.nodeType === 1 && !INLINE.has(c.tagName)) { const d = getComputedStyle(c).display; if (!/^inline/.test(d) && d !== 'contents' && d !== 'none') inlineOnly = false; }
      }
      if (inlineOnly) {
        if ((text || el.querySelector('a, span, b, strong, em, i')) && hasLetters(el.innerText || el.textContent || '')) {
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || invisible(el, cs)) return;
          // side by side needs room for the translation
          if (state?.mode !== 'replace' && el.getBoundingClientRect().width < 60) return;
          if (!/^inline/.test(cs.display)) out.push(el);
          else if (el.parentElement && !out.includes(el.parentElement)) out.push(el);
        }
        return;
      }
      // mixed content: loose text next to blocks is wrapped later as its own segment
      for (const c of el.children) visit(c);
      if (text) out.push({ loose: el });
    };
    visit(root);
    return out;
  }

  function blockText(el) {
    return (el.innerText ?? el.textContent).replace(/\s+\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  }

  // ------------------------------------------------------------ bar (status + Show original)
  let bar = null;
  function showBar(msg, { progress, actions = true } = {}) {
    if (window !== top) return;
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('role', 'status');
      bar.innerHTML = `${RW.icon('translate', 18)}<span class="msg"></span><span class="prog" hidden><i></i></span>
        <select class="sel" id="to" aria-label="Translate to"></select>
        <button class="btn small" data-a="orig">Show original</button><button class="ib" data-a="x" title="Close" aria-label="Close">${RW.icon('x', 18)}</button>`;
      bar.addEventListener('click', e => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'orig') P.restore();
        else if (a === 'x') { bar.remove(); bar = null; }
        else if (a === 'dl') download(e.target.closest('[data-a]'));
      });
      bar.querySelector('#to').addEventListener('change', e => { P.restore(); P.translate({ to: e.target.value }); });
      RW.ui().appendChild(bar);
      RW.topLayer();
    }
    bar.querySelector('#to').innerHTML = RW.langOptions(state?.to || RW.settings.targetLang);
    bar.querySelector('.msg').textContent = msg;
    const pr = bar.querySelector('.prog');
    pr.hidden = progress == null;
    if (progress != null) pr.firstElementChild.style.width = `${Math.round(progress * 100)}%`;
    bar.querySelector('[data-a="orig"]').hidden = !actions;
  }

  // Chrome downloads a language pack only after a click in the page; offer one.
  async function download(btn) {
    btn.disabled = true;
    const { from, to } = state;
    try {
      const T = globalThis.Translator;
      if (!T) throw new Error('unavailable');
      await T.create({ sourceLanguage: from, targetLanguage: to, monitor(m) { m.addEventListener('downloadprogress', e => showBar(`Downloading ${RW.langName(from)} → ${RW.langName(to)}…`, { progress: e.loaded, actions: false })); } });
      btn.remove();
      run();
    } catch (e) { showBar(RW.friendlyError(e) || 'Couldn’t download the language.', { actions: false }); }
  }

  // ------------------------------------------------------------ translate
  async function translateBatch(recs) {
    const texts = recs.map(r => r.text);
    const res = await RW.send('translate', { texts, from: state.from, to: state.to, priority: 1 });
    if (!state || res.to !== state.to) return;
    state.from ||= res.from;
    recs.forEach((r, i) => apply(r, res.translations[i]));
  }

  function apply(rec, tr) {
    if (!tr || !rec.el.isConnected || tr.trim() === rec.text.trim()) { rec.done = true; return; }
    const rtl = RW.RTL.has(state.to);
    if (rec.kind === 'node') {
      // one text run translated on its own
      if (!rec.node.isConnected) return;
      if (!replaced.has(rec.node)) replaced.set(rec.node, rec.node.data);
      const d = rec.node.data;
      rec.node.data = d.match(/^\s*/)[0] + tr.trim() + d.match(/\s*$/)[0];
      if (rtl) rtlOn(rec.node.parentElement);
      rec.done = true;
      return;
    }
    if (rec.kind === 'markup') {
      const built = rebuild(rec, tr);
      if (!built) {
        // the translation lost the tags: translate this block's text runs one by one instead
        rec.done = true;
        for (const r of nodeRecs(rec.el)) { state.blocks.set(r.node, r); state.total++; }
        runSoon();
        return;
      }
      undo.set(rec.el, [...rec.el.childNodes]);
      rec.el.replaceChildren(...built);
      rec.el.setAttribute('data-reword-tr', '');
      if (rtl) rtlOn(rec.el);
      rec.done = true;
      return;
    } else {
      const host = rec.loose || rec.el;
      const tag = /^(LI|TD|TH|DT|DD|H[1-6]|P|BLOCKQUOTE|FIGCAPTION|SUMMARY|LABEL|A|BUTTON|SPAN)$/.test(host.tagName) || rec.loose ? 'font' : 'font';
      const t = document.createElement(tag);
      t.setAttribute('data-reword-tr', '');
      t.className = 'reword-tr';
      t.textContent = tr;
      t.lang = state.to;
      if (rtl) t.dir = 'rtl';
      const cs = getComputedStyle(host);
      const inline = /^inline/.test(cs.display) || host.tagName === 'A' || host.tagName === 'BUTTON';
      // keep the page's own font and colour; a slightly muted copy under the original
      t.style.cssText = inline ? 'display:inline;margin-inline-start:.4em;opacity:.8' : 'display:block;margin-top:.25em;opacity:.85';
      if (inline) t.textContent = ` (${tr})`;
      host.appendChild(t);
      added.add(t);
    }
    rec.done = true;
  }

  async function run() {
    const s = state;
    if (!s) return;
    const pending = [...s.blocks.values()].filter(r => !r.done && !r.busy);
    // visible first
    const vh = innerHeight;
    const near = r => { const b = (r.loose || r.el).getBoundingClientRect?.() || new DOMRect(); return b.bottom > -vh && b.top < vh * 2 && b.width > 0; };
    // what's on screen first, the article before menus and sidebars, then top to bottom
    const rank = r => {
      const el = r.loose || r.el.parentElement || r.el;
      const b = el.getBoundingClientRect?.() || new DOMRect();
      const onScreen = b.bottom > 0 && b.top < vh ? 0 : 1;
      const main = el.closest?.(MAIN) ? 0 : 1;
      return onScreen * 4e6 + main * 2e6 + Math.max(0, b.top + vh);
    };
    const queue = pending.filter(near).map(r => [rank(r), r]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    if (!queue.length) { finishedMaybe(); return; }
    let i = 0;
    showBar(`Translating to ${RW.langName(s.to)}…`, { progress: s.done / Math.max(1, s.total) });
    while (i < queue.length && state === s) {
      const batch = [];
      let size = 0;
      while (i < queue.length && batch.length < 12 && size < 1500) { batch.push(queue[i]); size += queue[i].text.length; i++; }
      batch.forEach(r => (r.busy = true));
      try {
        await translateBatch(batch);
      } catch (e) {
        batch.forEach(r => (r.busy = false));
        if (state !== s) return;
        if (/needs-gesture|NotAllowed/.test(e.message) || e.name === 'NotAllowedError') {
          showBar(`ReWord needs to download ${RW.langName(s.from)} → ${RW.langName(s.to)} once.`, { actions: false });
          const b = document.createElement('button');
          b.className = 'btn small primary'; b.dataset.a = 'dl'; b.textContent = 'Download';
          bar?.querySelector('.msg').after(b);
          return;
        }
        showBar(RW.friendlyError(e) || 'Translation failed.', { actions: true });
        return;
      }
      batch.forEach(r => (r.busy = false));
      s.done += batch.length;
      if (state === s) showBar(`Translating to ${RW.langName(s.to)}…`, { progress: s.done / Math.max(1, s.total) });
    }
    if (state === s) { finishedMaybe(); if ([...s.blocks.values()].some(r => !r.done && near(r))) run(); }
  }
  const runSoon = RW.debounce(run, 250);

  function finishedMaybe() {
    if (!state) return;
    showBar(`Translated from ${state.from ? RW.langName(state.from) : 'the page’s language'} to ${RW.langName(state.to)}`);
  }

  function addBlocks(root) {
    for (const b of collect(root)) {
      const el = b.loose ? b.loose : b;
      if (b.loose) {
        // loose text: its own direct text nodes only
        const text = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(' ').replace(/\s+/g, ' ').trim();
        if (!hasLetters(text) || state.blocks.has(`loose:${el.__rwid ||= Math.random()}`)) continue;
        state.blocks.set(`loose:${el.__rwid}`, { el, loose: el, text });
      } else {
        if (state.blocks.has(el) || el.closest('[data-reword-tr]')) continue;
        const text = blockText(el);
        if (!hasLetters(text) || text.length > 4000) continue;
        if (state.mode === 'replace') {
          const els = {};
          const markup = serialize(el, els);
          if (markup != null && hasLetters(markup)) state.blocks.set(el, { el, kind: 'markup', text: markup.trim(), els });
          else { for (const r of nodeRecs(el)) { state.blocks.set(r.node, r); state.total++; } continue; }
        } else state.blocks.set(el, { el, text });
      }
      state.total++;
    }
  }

  P.translate = async ({ to } = {}) => {
    await RW.ready;
    if (state) P.restore();
    to = to || RW.settings.targetLang;
    const declared = (document.documentElement.lang || '').split('-')[0].toLowerCase();
    state = { to, from: '', mode: RW.settings.pageMode || 'bilingual', blocks: new Map(), done: 0, total: 0 };
    P.on = true;
    addBlocks(document.body);
    // detect the page language from its text (the lang attribute is often wrong)
    const sample = pageSample([...state.blocks.values()]) || [...state.blocks.values()].slice(0, 30).map(r => r.text).join('\n').slice(0, 1200);
    try { state.from = (await RW.send('detect', { text: sample })) || declared; } catch { state.from = declared; }
    const same = l => l && l.split('-')[0] === to.split('-')[0];
    // a page that says it's in another language gets the benefit of the doubt
    if (same(state.from) && declared && !same(declared)) state.from = declared;
    if (same(state.from) && to !== 'zh-Hant') {
      showBar(`This page is already in ${RW.langName(to)}.`, { actions: false });
      state = null; P.on = false;
      return;
    }
    // Chrome's translator needs a language pack, downloaded only after a click in the page.
    // Until then the language model translates (slower); offer the download.
    RW.send('translationStatus', { from: state.from, to }).then(st => {
      if (st !== 'download' || !state || !bar) return;
      const b = document.createElement('button');
      b.className = 'btn small'; b.dataset.a = 'dl'; b.textContent = 'Faster';
      b.title = `Download ${RW.langName(state.from)} → ${RW.langName(state.to)} for faster translation (once)`;
      bar.querySelector('.msg').after(b);
    }).catch(() => {});
    // follow new content and scrolling
    state.mo = new MutationObserver(muts => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1 && !n.hasAttribute('data-reword-tr') && !RW.isOurs(n)) addBlocks(n);
      runSoon();
    });
    state.mo.observe(document.body, { childList: true, subtree: true });
    state.onScroll = () => runSoon();
    addEventListener('scroll', state.onScroll, { passive: true, capture: true });
    run();
  };

  P.restore = () => {
    if (!state) return;
    state.mo?.disconnect();
    removeEventListener('scroll', state.onScroll, { capture: true });
    for (const el of added) el.remove();
    added.clear();
    for (const [n, d] of replaced) n.data = d;
    replaced.clear();
    // children first (inner elements were reused inside rebuilt blocks), then blocks
    for (const [el, kids] of [...undo].reverse()) el.replaceChildren(...kids);
    undo.clear();
    for (const [el, d] of dirs) { if (d == null) el.removeAttribute('dir'); else el.setAttribute('dir', d); }
    dirs.clear();
    for (const r of state.blocks.values()) r.el?.removeAttribute?.('data-reword-tr');
    state = null;
    P.on = false;
    bar?.remove(); bar = null;
  };

  P.toggle = () => (state ? P.restore() : P.translate());
  RW.handlers.translatePage = msg => (msg.to ? P.translate({ to: msg.to }) : P.toggle());
  RW.handlers.pageInfo = async () => {
    const sample = pageSample() || (document.body?.innerText || '').slice(0, 1200);
    return { lang: (document.documentElement.lang || '').split('-')[0], translated: !!state, to: state?.to, sample, cite: citeMeta() };
  };

  // What a citation needs, from the page's own metadata (Highwire/Dublin Core, Open Graph, JSON-LD).
  function citeMeta() {
    const metas = sel => [...document.querySelectorAll(sel)].map(m => (m.content || '').trim()).filter(Boolean);
    const meta = sel => metas(sel)[0] || '';
    const ld = [];
    for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const walk = o => { if (Array.isArray(o)) o.forEach(walk); else if (o && typeof o === 'object') { ld.push(o); if (o['@graph']) walk(o['@graph']); } };
        walk(JSON.parse(sc.textContent));
      } catch {}
    }
    const art = ld.find(o => /Article|Posting|BlogPosting|Report|WebPage|ScholarlyArticle/.test([].concat(o['@type'] || []).join(' ')) && (o.headline || o.name)) || {};
    const ldAuthors = [].concat(art.author || []).map(a => typeof a === 'string' ? { name: a } : { name: a?.name || '', org: /Organization/.test([].concat(a?.['@type'] || []).join(' ')) }).filter(a => a.name);
    let authors = metas('meta[name="citation_author"], meta[name="dc.creator" i], meta[name="DC.Creator"]').map(name => ({ name }));
    if (!authors.length) authors = ldAuthors;
    if (!authors.length) authors = metas('meta[name="author"], meta[property="article:author"]').filter(a => !/^https?:/.test(a)).slice(0, 1)
      .flatMap(a => a.split(/\s*(?:,|\band\b|&)\s*/).filter(Boolean)).map(name => ({ name }));
    const pub = art.publisher;
    const canonical = document.querySelector('link[rel="canonical"]')?.href;
    // "Article title | Site" → title "Article title", site "Site"
    const splitSuffix = t => {
      const m = /^(.*\S)\s+[|·–—-]\s+([^|·–—]{2,40})$/.exec(t || '');
      return m ? [m[1], m[2].trim()] : [t || '', ''];
    };
    const [docTitle, docSite] = splitSuffix(meta('meta[property="og:title"]') || document.title);
    const [, docSite2] = splitSuffix(document.title);
    let site = meta('meta[property="og:site_name"]') || meta('meta[name="citation_journal_title"]') || docSite2 || docSite
      || (typeof pub === 'string' ? pub : pub?.name) || location.hostname.replace(/^www\./, '');
    let title = meta('meta[name="citation_title"]') || docTitle || art.name || art.headline || document.title;
    const [t2, suf] = splitSuffix(title);
    if (suf && site && (suf.toLowerCase() === site.toLowerCase() || site.toLowerCase().includes(suf.toLowerCase()))) title = t2;
    const published = meta('meta[name="citation_publication_date"], meta[name="citation_date"], meta[property="article:published_time"], meta[name="dc.date" i], meta[name="date"]')
      || art.datePublished || document.querySelector('article time[datetime], time[pubdate][datetime]')?.getAttribute('datetime') || '';
    return { title: title.trim(), authors: authors.slice(0, 25), site, published, url: canonical && /^https?:/.test(canonical) ? canonical : location.href };
  }
})();
