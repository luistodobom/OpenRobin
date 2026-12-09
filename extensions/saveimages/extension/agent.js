// Injected into every frame of the tab (chrome.scripting.executeScript, allFrames) to find
// the page's images. Self-contained: no imports. Changes nothing on the page, except the
// temporary outline of "Show on page", the area-selection overlay and the scroll position
// during "Load more images" — all three are removed / put back when done.
//
// Exposes globalThis.__saveImages = { collect, locate, loadMore, selectArea } in the
// content-script world, and is safe to inject more than once.
if (!globalThis.__saveImages) globalThis.__saveImages = (() => {
  const IMG_EXT = /\.(jpe?g|jfif|pjpeg|png|apng|gif|webp|avif|svg|bmp|ico|cur|tiff?|heic)(?=$|[?#])/i;
  const FORMAT_OF = { jpeg: 'jpg', jpg: 'jpg', jfif: 'jpg', pjpeg: 'jpg', png: 'png', apng: 'png', gif: 'gif', webp: 'webp', avif: 'avif', svg: 'svg', 'svg+xml': 'svg', bmp: 'bmp', ico: 'ico', cur: 'ico', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico', tif: 'other', tiff: 'other', heic: 'other' };
  const LAZY_ATTRS = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-url', 'data-hi-res-src', 'data-full-src', 'data-zoom-src', 'data-large-src', 'data-actualsrc', 'data-echo'];
  const LAZY_SRCSET = ['data-srcset', 'data-lazy-srcset', 'data-original-set'];
  let els = []; // elements of the last scan, for "Show on page"

  function abs(u) {
    if (!u) return null;
    u = String(u).trim();
    if (!u || u.startsWith('about:') || u.startsWith('javascript:')) return null;
    try {
      const url = new URL(u, document.baseURI);
      return /^(https?|data|blob|file):$/.test(url.protocol) ? url.href : null;
    } catch { return null; }
  }

  // Largest candidate of a srcset: by width descriptor, else by density.
  function largestFromSrcset(srcset) {
    if (!srcset) return null;
    // Tokenised like the HTML spec: a URL runs to the next whitespace (URLs may contain commas);
    // a URL ending in a comma has no descriptors; otherwise descriptors run to the next comma.
    let best = null, bestScore = -1, i = 0;
    const s = String(srcset);
    while (i < s.length) {
      while (i < s.length && /[\s,]/.test(s[i])) i++;
      if (i >= s.length) break;
      let j = i;
      while (j < s.length && !/\s/.test(s[j])) j++;
      let url = s.slice(i, j), desc = '';
      if (url.endsWith(',')) url = url.replace(/,+$/, '');
      else {
        let k = j;
        while (k < s.length && s[k] !== ',') k++;
        desc = s.slice(j, k).trim();
        j = k;
      }
      i = j + 1;
      const m = desc.match(/^([\d.]+)([wx])$/);
      const score = m ? Number(m[1]) * (m[2] === 'x' ? 1000 : 1) : 1000;
      if (url && score > bestScore) { bestScore = score; best = { url, w: m?.[2] === 'w' ? Number(m[1]) : 0 }; }
    }
    return best;
  }

  function formatOf(url) {
    if (url.startsWith('data:')) {
      const m = url.match(/^data:image\/([\w.+-]+)/i);
      return m ? FORMAT_OF[m[1].toLowerCase()] || 'other' : 'other';
    }
    try {
      const u = new URL(url);
      const m = u.pathname.match(IMG_EXT);
      if (m) return FORMAT_OF[m[1].toLowerCase()] || 'other';
      // Image CDNs often say the format in the query (?fm=jpg, ?format=webp…).
      for (const k of ['fm', 'format', 'f', 'ext', 'output', 'type', 'mime']) {
        const v = u.searchParams.get(k)?.toLowerCase().replace(/^image\//, '');
        if (v && FORMAT_OF[v]) return FORMAT_OF[v];
      }
    } catch { /* ignore */ }
    return null; // unknown; the popup decides from what it can see
  }

  // Byte sizes the browser already knows (resources this page loaded).
  function knownSizes() {
    const m = new Map();
    try {
      for (const e of performance.getEntriesByType('resource')) {
        const b = e.encodedBodySize || e.transferSize;
        if (b) m.set(e.name, b);
      }
    } catch { /* ignore */ }
    return m;
  }

  function cssUrls(value) {
    const out = [];
    if (!value || value === 'none') return out;
    for (const m of value.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)) out.push(m[2]);
    // image-set() with plain strings
    for (const m of value.matchAll(/image-set\(([^)]*)\)/g)) for (const s of m[1].matchAll(/(['"])(.*?)\1/g)) out.push(s[2]);
    return out;
  }

  // Inline <svg> → standalone SVG data URL (with any <use href="#id"> targets copied in).
  function svgToDataUrl(svg) {
    const r = svg.getBoundingClientRect();
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    if (!clone.getAttribute('width') && r.width) clone.setAttribute('width', String(Math.round(r.width)));
    if (!clone.getAttribute('height') && r.height) clone.setAttribute('height', String(Math.round(r.height)));
    const refs = new Set();
    for (const use of clone.querySelectorAll('use')) {
      const h = use.getAttribute('href') || use.getAttribute('xlink:href') || '';
      if (h.startsWith('#')) refs.add(h.slice(1));
    }
    if (refs.size) {
      const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
      for (const id of refs) {
        const target = svg.ownerDocument.getElementById(id);
        if (target && !clone.querySelector(`#${CSS.escape(id)}`)) defs.appendChild(target.cloneNode(true));
      }
      clone.insertBefore(defs, clone.firstChild);
      if (clone.querySelector('[*|href]')) clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
    }
    // currentColor would render black outside the page: use the colour the page gave it.
    const color = getComputedStyle(svg).color;
    if (color) clone.style.color = color;
    const text = new XMLSerializer().serializeToString(clone);
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  }

  async function blobToDataUrl(url) {
    try {
      const b = await (await fetch(url)).blob();
      if (b.size > 25e6) return null;
      return await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(b); });
    } catch { return null; }
  }

  // Walks the document (and open shadow roots) in document order.
  function* walk(root) {
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let n = tw.currentNode; n; n = tw.nextNode()) {
      if (n.nodeType === 1) {
        yield n;
        if (n.shadowRoot) yield* walk(n.shadowRoot);
      }
    }
  }

  async function collect() {
    els = [];
    const found = new Map(); // url -> item
    const sizes = knownSizes();
    let order = 0;
    const add = (rawUrl, source, el, extra = {}) => {
      const url = abs(rawUrl);
      if (!url) return;
      const prev = found.get(url);
      if (prev) { // same image again: keep the first position, the biggest known size
        if ((extra.w || 0) > (prev.w || 0)) { prev.w = extra.w; prev.h = extra.h; }
        if (!prev.alt && extra.alt) prev.alt = extra.alt;
        return;
      }
      let ref = -1;
      if (el) { ref = els.indexOf(el); if (ref < 0) ref = els.push(el) - 1; }
      found.set(url, {
        url, source, ref, order: order++,
        w: extra.w || 0, h: extra.h || 0, sizeExact: !!extra.exact,
        format: formatOf(url),
        bytes: url.startsWith('data:') ? Math.round((url.length - url.indexOf(',') - 1) * (url.includes(';base64,') ? 0.75 : 1)) : sizes.get(url) || 0,
        alt: (extra.alt || '').trim().slice(0, 200),
      });
    };

    const blobs = [];
    for (const el of walk(document.documentElement)) {
      const tag = el.localName;
      if (tag === 'img') {
        const lazy = LAZY_ATTRS.map(a => el.getAttribute(a)).find(v => v && !v.startsWith('data:'));
        const big = largestFromSrcset(el.getAttribute('srcset')) || largestFromSrcset(LAZY_SRCSET.map(a => el.getAttribute(a)).find(Boolean));
        const cur = el.currentSrc || el.src;
        // A lazy-loading placeholder (tiny inline GIF, 1×1 image) stands in for data-src.
        const placeholder = !!lazy && (!cur || (cur.startsWith('data:') && cur.length < 400) || (el.naturalWidth > 0 && el.naturalWidth <= 2));
        const alt = el.alt || el.title;
        const nw = el.naturalWidth, nh = el.naturalHeight;
        // The largest srcset candidate is the "original"; fall back to what is shown.
        if (big && abs(big.url) !== abs(cur)) {
          const w = big.w || 0, h = w && nw ? Math.round(w * nh / nw) : 0;
          add(big.url, 'img', el, { w, h, alt });
        } else if (!placeholder && cur) add(cur, 'img', el, { w: nw, h: nh, exact: nw > 0, alt });
        if (placeholder) add(lazy, 'img', el, { alt });
        // <picture> fallback (often JPG when the browser picked WebP/AVIF): same picture, other format.
        const own = el.getAttribute('src');
        if (own && !own.startsWith('data:') && el.parentElement?.localName === 'picture' && abs(own) !== abs(cur)) add(own, 'img', el, { alt });
        if (cur?.startsWith('blob:')) blobs.push(cur);
      } else if (tag === 'svg') {
        if (el.parentElement?.closest('svg')) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) continue;
        try { add(svgToDataUrl(el), 'svg', el, { w: Math.round(r.width), h: Math.round(r.height), alt: el.getAttribute('aria-label') || el.querySelector('title')?.textContent }); } catch { /* ignore */ }
      } else if (tag === 'source' && el.parentElement?.localName === 'picture') {
        const big = largestFromSrcset(el.getAttribute('srcset') || LAZY_SRCSET.map(a => el.getAttribute(a)).find(Boolean));
        const img = el.parentElement.querySelector('img');
        // Only the format the browser didn't pick; same picture, so it shows as a duplicate.
        if (big && img) add(big.url, 'img', img, { w: big.w, alt: img.alt });
      } else if (tag === 'video' && el.poster) {
        add(el.poster, 'other', el, { alt: el.title });
      } else if (tag === 'input' && el.type === 'image') {
        add(el.src, 'img', el, { alt: el.alt });
      } else if (tag === 'a' && el.href && IMG_EXT.test(el.pathname || '')) {
        add(el.href, 'link', el, { alt: el.title || el.textContent });
      } else if (tag === 'canvas') {
        if (el.width < 32 || el.height < 32) continue;
        try { add(el.toDataURL('image/png'), 'other', el, { w: el.width, h: el.height, exact: true }); } catch { /* tainted */ }
      } else if (tag === 'image' && el.closest('svg')) { // <svg><image href>
        add(el.href?.baseVal || el.getAttribute('href'), 'img', el);
      }
      // CSS backgrounds (also on ::before / ::after), skipped for elements in <head>.
      if (tag === 'head' || tag === 'script' || tag === 'style' || tag === 'meta' || tag === 'link') continue;
      for (const pseudo of [null, '::before', '::after']) {
        let bg;
        try { bg = getComputedStyle(el, pseudo).backgroundImage; } catch { continue; }
        if (!bg || bg === 'none' || !bg.includes('url(')) continue;
        for (const u of cssUrls(bg)) add(u, 'background', el);
      }
    }
    // Page-level images: favicons, sharing images.
    for (const l of document.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="apple-touch-icon-precomposed" i], link[rel="image_src" i]')) add(l.href, 'other', null, { alt: 'Page icon' });
    for (const m of document.querySelectorAll('meta[property="og:image" i], meta[name="og:image" i], meta[name="twitter:image" i], meta[property="twitter:image" i]')) add(m.content, 'other', null, { alt: 'Sharing image' });

    // blob: URLs only live in this page; turn them into data URLs the popup can show and save.
    const items = [...found.values()];
    for (const it of items) {
      if (!it.url.startsWith('blob:')) continue;
      const data = await blobToDataUrl(it.url);
      if (data) { it.url = data; it.bytes = Math.round((data.length - data.indexOf(',') - 1) * 0.75); } else it.drop = true;
    }
    return {
      items: items.filter(i => !i.drop),
      page: { url: location.href, title: document.title, top: window === window.top },
    };
  }

  // "Show on page": scroll to the element and outline it with a temporary overlay.
  function locate(ref) {
    const el = els[ref];
    if (!el || !el.isConnected) return false;
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    const box = document.createElement('div');
    box.setAttribute('aria-hidden', 'true');
    Object.assign(box.style, {
      position: 'fixed', left: `${r.left - 4}px`, top: `${r.top - 4}px`, width: `${r.width + 8}px`, height: `${r.height + 8}px`,
      outline: '3px solid #0b57d0', outlineOffset: '0', borderRadius: '6px', boxShadow: '0 0 0 9999px rgba(0,0,0,.25)',
      zIndex: '2147483647', pointerEvents: 'none', transition: 'opacity .3s', opacity: '1',
    });
    document.documentElement.appendChild(box);
    setTimeout(() => { box.style.opacity = '0'; }, 1400);
    setTimeout(() => box.remove(), 1800);
    return true;
  }

  // "Load more images": scroll through the page so lazy images load, then go back.
  // Stops at the bottom, when scrolling makes no progress, or after `maxMs`.
  async function loadMore(maxMs = 20000) {
    const scroller = (() => {
      const se = document.scrollingElement || document.documentElement;
      if (se.scrollHeight > innerHeight + 50) return se;
      // Pages whose content scrolls inside an element (web apps).
      let best = null, area = 0;
      for (const el of document.querySelectorAll('body *')) {
        if (el.scrollHeight <= el.clientHeight + 50) continue;
        const s = getComputedStyle(el).overflowY;
        if (s !== 'auto' && s !== 'scroll') continue;
        const a = el.clientWidth * el.clientHeight;
        if (a > area) { area = a; best = el; }
      }
      return best || se;
    })();
    const start = scroller.scrollTop, t0 = Date.now();
    let steps = 0, stuck = 0;
    while (Date.now() - t0 < maxMs) {
      const before = scroller.scrollTop;
      scroller.scrollTop = before + scroller.clientHeight * 0.85;
      await new Promise(r => setTimeout(r, 300));
      steps++;
      if (scroller.scrollTop <= before + 1) { if (++stuck >= 2) break; } else stuck = 0;
    }
    scroller.scrollTop = start;
    await new Promise(r => setTimeout(r, 300));
    return { steps };
  }

  // "Capture an area": the user drags a rectangle; resolves with it in CSS px of the
  // viewport (or null on Escape). The overlay is gone before this resolves.
  function selectArea() {
    return new Promise(resolve => {
      const ov = document.createElement('div');
      ov.setAttribute('role', 'dialog');
      ov.setAttribute('aria-label', 'Drag to select an area. Press Escape to cancel.');
      Object.assign(ov.style, { position: 'fixed', inset: '0', zIndex: '2147483647', cursor: 'crosshair', background: 'rgba(0,0,0,.3)', userSelect: 'none' });
      const sel = document.createElement('div');
      Object.assign(sel.style, { position: 'fixed', display: 'none', outline: '2px solid #fff', boxShadow: '0 0 0 1px rgba(0,0,0,.5), 0 0 0 9999px rgba(0,0,0,.3)', background: 'transparent', pointerEvents: 'none' });
      const tip = document.createElement('div');
      tip.textContent = 'Drag to select an area · Esc to cancel';
      Object.assign(tip.style, { position: 'fixed', left: '50%', top: '16px', transform: 'translateX(-50%)', padding: '8px 14px', borderRadius: '8px', background: '#303030', color: '#f2f2f2', font: '13px system-ui, sans-serif', pointerEvents: 'none' });
      ov.append(sel, tip);
      document.documentElement.appendChild(ov);
      let x0 = 0, y0 = 0, rect = null;
      const finish = async result => {
        removeEventListener('keydown', onKey, true);
        ov.remove();
        // Two frames so the overlay is no longer painted when the screenshot is taken.
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        resolve(result);
      };
      const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null); } };
      addEventListener('keydown', onKey, true);
      ov.addEventListener('pointerdown', e => {
        e.preventDefault(); ov.setPointerCapture(e.pointerId);
        x0 = e.clientX; y0 = e.clientY; ov.style.background = 'transparent'; tip.remove();
        sel.style.display = 'block';
      });
      ov.addEventListener('pointermove', e => {
        if (!ov.hasPointerCapture(e.pointerId)) return;
        const x = Math.min(x0, e.clientX), y = Math.min(y0, e.clientY);
        rect = { x, y, w: Math.abs(e.clientX - x0), h: Math.abs(e.clientY - y0) };
        Object.assign(sel.style, { left: `${x}px`, top: `${y}px`, width: `${rect.w}px`, height: `${rect.h}px` });
      });
      ov.addEventListener('pointerup', () => {
        finish(rect && rect.w >= 4 && rect.h >= 4 ? { ...rect, dpr: devicePixelRatio, vw: innerWidth, vh: innerHeight, title: document.title, url: location.href } : null);
      });
    });
  }

  return { collect, locate, loadMore, selectArea };
})();
