// NightPages page engine. Runs in every frame at document_start (see manifest content_scripts,
// after lib/color.js and lib/sites.js).
//
// Engines:
//   dynamic     reads the page's style sheets and writes a matching "override" sheet after each
//               one, with every colour mapped to the theme (CSS variables, inline styles, legacy
//               colour attributes, open shadow roots and constructed sheets included). If the
//               page ships its own dark theme (prefers-color-scheme: dark, light-dark()), that is
//               used instead; if the page is already dark, it is left alone.
//   filter      ("Invert colours") inverts the page with a CSS filter and inverts media back.
//   filterPlus  ("…, truer hues") the same with an SVG colour matrix (no hue drift on saturated colours).
//   static      ("Simple dark") a quick generic stylesheet.
//
// Everything NightPages adds carries the `nightpages` class / data-np-* attributes / --np*
// properties and is removed exactly by stop().
(() => {
  'use strict';
  if (globalThis.__nightpagesEngine) return;
  const NP = globalThis.NP;
  const C = NP.color;
  const doc = document;
  const root = doc.documentElement;
  if (!root || !(root instanceof HTMLElement || root.namespaceURI === 'http://www.w3.org/2000/svg')) return;
  const IS_TOP = window === window.top;
  const IS_PDF = doc.contentType === 'application/pdf';
  const NS = 'nightpages';

  // ---------------------------------------------------------------- state
  let settings = null;
  let resolved = null;    // NP.resolve() result
  let theme = null;       // theme in use (null = off)
  let engineName = null;
  let pageState = 'pending'; // pending | transform | native | dark (already dark, left alone)
  let mapper = null;
  const debug = { sheets: 0, rules: 0, fetched: 0, inline: 0 };
  globalThis.__nightpagesEngine = { status: () => status(), debug };

  // The URL whose site settings apply: the top page's, also inside iframes.
  function siteUrl() {
    if (IS_TOP) return location.href;
    try { return window.top.location.href; } catch { /* cross-origin */ }
    const ao = location.ancestorOrigins;
    if (ao && ao.length) return ao[ao.length - 1] + '/';
    return doc.referrer || location.href;
  }

  // ---------------------------------------------------------------- helpers
  const ours = n => n && n.nodeType === 1 && n.classList && n.classList.contains(NS);
  function makeStyle(id, css) {
    const el = doc.createElement('style');
    el.className = NS;
    if (id) el.dataset.np = id;
    el.media = 'screen';
    el.textContent = css;
    return el;
  }
  function headOrRoot() { return doc.head || root; }
  // Keep a style element as the last child of <head> (or <html> early on).
  function placeLast(el) {
    const parent = headOrRoot();
    if (el.parentNode !== parent || el.nextElementSibling && !ours(el.nextElementSibling)) parent.appendChild(el);
  }
  const cssEscapeUrl = u => u.replace(/["\\\n]/g, m => '\\' + m);

  // ---------------------------------------------------------------- colour values
  // Rewrites every colour in a CSS value for `role`. Returns null when nothing changed.
  const COLOR_TOKEN = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*(?:\([^()]*\)[^()]*)*\)|\b[a-z]{3,20}\b/gi;
  const SKIP_WORDS = new Set(['none', 'inherit', 'initial', 'unset', 'revert', 'currentcolor', 'transparent', 'auto', 'url', 'var', 'inset', 'repeat', 'no', 'linear', 'radial', 'conic', 'gradient', 'at', 'to', 'left', 'right', 'top', 'bottom', 'center', 'circle', 'ellipse', 'closest', 'farthest', 'side', 'corner', 'deg', 'turn', 'px', 'em', 'rem', 'solid', 'dashed', 'dotted', 'double', 'groove', 'ridge', 'outset', 'hidden', 'medium', 'thin', 'thick', 'underline', 'overline', 'wavy', 'from', 'in', 'srgb', 'oklab', 'oklch', 'hsl', 'shorter', 'longer', 'hue', 'contain', 'cover', 'fixed', 'scroll', 'local', 'border', 'padding', 'content', 'box', 'text', 'space', 'round', 'x', 'y', 'normal', 'important']);
  function mapColorStr(str, role) {
    const c = C.parse(str);
    if (!c) return null;
    if (c.a === 0) return null;
    return C.toString(mapper(c, role));
  }
  // Custom properties get one copy per role: --npb--x (background), --npt--x (text),
  // --npr--x (border), --nps--x (shadow). The letters must be unique.
  const VAR_ROLES = { bg: 'b', text: 't', border: 'r', shadow: 's' };
  // var(--x, fallback) → var(--npR--x, var(--x, mapped fallback))
  function mapVars(value, role) {
    let out = '', i = 0;
    while (i < value.length) {
      const j = value.indexOf('var(', i);
      if (j < 0) { out += mapPlain(value.slice(i), role); break; }
      out += mapPlain(value.slice(i, j), role);
      // find the matching ")"
      let depth = 0, k = j + 3;
      for (; k < value.length; k++) {
        if (value[k] === '(') depth++;
        else if (value[k] === ')' && --depth === 0) break;
      }
      const inner = value.slice(j + 4, k);
      const comma = topComma(inner);
      const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
      const fb = comma < 0 ? null : inner.slice(comma + 1);
      if (name.startsWith('--')) {
        const fbOut = fb == null ? '' : ', ' + (mapValue(fb, role) ?? fb);
        out += `var(--np${VAR_ROLES[role]}${name}, var(${name}${fbOut}))`;
      } else out += value.slice(j, k + 1);
      i = k + 1;
    }
    return out;
  }
  function topComma(s) {
    let d = 0;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '(') d++; else if (s[i] === ')') d--; else if (s[i] === ',' && d === 0) return i;
    }
    return -1;
  }
  function mapPlain(seg, role) {
    if (!seg) return seg;
    // Leave light-dark() alone: color-scheme: dark on the root already picks its dark branch.
    if (/light-dark\(/i.test(seg)) return seg;
    return seg.replace(COLOR_TOKEN, (tok, off, all) => {
      if (/^[a-z]+$/i.test(tok)) {
        const low = tok.toLowerCase();
        if (SKIP_WORDS.has(low)) return tok;
        const prev = all[off - 1], next = all[off + tok.length];
        if (prev === '-' || next === '-' || next === '(' || prev === '.' || prev === '#') return tok; // idents like "dark-blue-ish", functions
      }
      if (/url\(/i.test(all) && insideUrl(all, off)) return tok;
      return mapColorStr(tok, role) ?? tok;
    });
  }
  function insideUrl(s, off) {
    const before = s.lastIndexOf('url(', off);
    if (before < 0) return false;
    const close = s.indexOf(')', before);
    return close > off;
  }
  // Maps colours in a full property value; null when it has none we can change.
  function mapValue(value, role) {
    if (!value) return null;
    const v = value.trim();
    if (!v || /^(inherit|initial|unset|revert|revert-layer|currentcolor|transparent|none|auto)$/i.test(v)) return null;
    const out = v.includes('var(') ? mapVars(v, role) : mapPlain(v, role);
    return out === v ? null : out;
  }
  // Value for a role-specific copy of a custom property.
  const TRIPLET = /^\s*(\d{1,3}(?:\.\d+)?)(\s*,\s*|\s+)(\d{1,3}(?:\.\d+)?)\2(\d{1,3}(?:\.\d+)?)\s*$/;
  function mapCustomProp(value, role) {
    const v = value.trim();
    const t = TRIPLET.exec(v);
    if (t) {
      const c = { r: +t[1], g: +t[3], b: +t[4], a: 1 };
      if (c.r > 255 || c.g > 255 || c.b > 255) return null;
      const m = mapper(c, role);
      return `${Math.round(m.r)}${t[2]}${Math.round(m.g)}${t[2]}${Math.round(m.b)}`;
    }
    const hslT = /^\s*(-?\d+(?:\.\d+)?)(?:deg)?(\s*,\s*|\s+)(\d+(?:\.\d+)?)%\2(\d+(?:\.\d+)?)%\s*$/.exec(v);
    if (hslT) { // "210, 50%, 40%" used as hsl(var(--x))
      const rgb = C.hslToRgb({ h: +hslT[1], s: +hslT[3] / 100, l: +hslT[4] / 100 });
      const m = C.rgbToHsl(mapper({ ...rgb, a: 1 }, role));
      const sep = hslT[2];
      return `${Math.round(m.h)}${sep}${Math.round(m.s * 1000) / 10}%${sep}${Math.round(m.l * 1000) / 10}%`;
    }
    return mapValue(v, role);
  }
  const looksColorish = v => /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|var)\(|^\s*[a-z]{3,20}\s*$/i.test(v) || TRIPLET.test(v) || /^\s*-?\d+(\.\d+)?(deg)?(\s*,\s*|\s+)\d+(\.\d+)?%/.test(v);

  // ---------------------------------------------------------------- property roles
  const ROLE = {
    'background-color': 'bg', 'background-image': 'bg', 'box-shadow': 'shadow', 'text-shadow': 'shadow',
    'stop-color': 'bg', 'flood-color': 'shadow', 'lighting-color': 'bg',
    color: 'text', '-webkit-text-fill-color': 'text', 'caret-color': 'text', 'text-decoration-color': 'text',
    'text-emphasis-color': 'text', fill: 'text', stroke: 'text', '-webkit-text-stroke-color': 'text',
    'outline-color': 'border', 'column-rule-color': 'border',
    'border-top-color': 'border', 'border-right-color': 'border', 'border-bottom-color': 'border', 'border-left-color': 'border',
    'border-block-start-color': 'border', 'border-block-end-color': 'border', 'border-inline-start-color': 'border', 'border-inline-end-color': 'border',
  };
  // Shorthands whose longhands read as '' when the shorthand uses var(); rewritten whole.
  const SHORTHAND = {
    background: 'bg', border: 'border', 'border-top': 'border', 'border-right': 'border', 'border-bottom': 'border',
    'border-left': 'border', 'border-color': 'border', 'border-block': 'border', 'border-inline': 'border',
    'border-block-start': 'border', 'border-block-end': 'border', 'border-inline-start': 'border', 'border-inline-end': 'border',
    'border-block-color': 'border', 'border-inline-color': 'border',
    outline: 'border', 'text-decoration': 'text', 'column-rule': 'border', 'text-emphasis': 'text',
  };
  const LONG_TO_SHORT = {};
  for (const sh of Object.keys(SHORTHAND)) LONG_TO_SHORT[sh] = sh;
  function shorthandFor(prop) {
    if (prop.startsWith('background-')) return 'background';
    if (prop.startsWith('outline-')) return 'outline';
    if (prop.startsWith('text-decoration-')) return 'text-decoration';
    if (prop.startsWith('column-rule-')) return 'column-rule';
    if (prop.startsWith('text-emphasis-')) return 'text-emphasis';
    const m = /^border-(top|right|bottom|left|block-start|block-end|inline-start|inline-end|block|inline)-color$/.exec(prop);
    if (m) return ['border-' + m[1], 'border-color', 'border'];
    if (/^border-(top|right|bottom|left)-(width|style)$/.test(prop)) return ['border-' + prop.split('-')[1], 'border'];
    return null;
  }

  // Transforms one CSSStyleDeclaration into override declarations. `full` keeps non-colour
  // properties too (keyframes are replaced whole).
  function transformDecls(style, full, baseUrl, lost) {
    const out = [];
    const doneShort = new Set();
    // Gradient-filled text (background-clip: text): the background *is* the text colour.
    const clipText = /\btext\b/.test(style.getPropertyValue('background-clip') || style.getPropertyValue('-webkit-background-clip'));
    for (let i = 0; i < style.length; i++) {
      const prop = style[i];
      let value = style.getPropertyValue(prop);
      const imp = style.getPropertyPriority(prop) ? ' !important' : '';
      if (prop.startsWith('--')) {
        if (!looksColorish(value)) continue;
        for (const role in VAR_ROLES) {
          const m = mapCustomProp(value, role);
          out.push(`--np${VAR_ROLES[role]}${prop}: ${m ?? value}${imp}`);
        }
        continue;
      }
      if (value === '') {
        // Pending-substitution longhand: rewrite its shorthand (once).
        let shs = shorthandFor(prop);
        if (!shs) continue;
        if (!Array.isArray(shs)) shs = [shs];
        let found = false;
        for (const sh of shs) {
          if (doneShort.has(sh)) { found = true; break; }
          const sv = style.getPropertyValue(sh);
          if (!sv) continue;
          found = true;
          doneShort.add(sh);
          const m = mapValue(sv, clipText && sh === 'background' ? 'text' : SHORTHAND[sh] || 'border');
          if (m) out.push(`${sh}: ${absUrls(m, baseUrl)}${style.getPropertyPriority(sh) ? ' !important' : ''}`);
          break;
        }
        // Chrome drops a var() shorthand's text when a longhand of it follows in the same rule;
        // it is recovered from the style sheet's source (see recoverLost).
        if (!found && lost && !doneShort.has(shs[shs.length - 1])) { const sh = shs[shs.length - 1]; doneShort.add(sh); lost.push(sh); }
        continue;
      }
      const role = clipText && prop.startsWith('background-') && ROLE[prop] ? 'text' : ROLE[prop];
      // `color: initial` is CanvasText, which our color-scheme:dark turns into system white and
      // so would skip the theme's text colour and sepia/brightness: map it as default text.
      if (prop === 'color' && /^(initial|revert|revert-layer)$/i.test(value)) value = 'canvastext';
      if (role) {
        if (prop === 'background-image' && !/gradient|var\(/i.test(value)) { if (full) out.push(`${prop}: ${absUrls(value, baseUrl)}${imp}`); continue; }
        const m = mapValue(value, role);
        if (m != null) { out.push(`${prop}: ${prop === 'background-image' ? absUrls(m, baseUrl) : m}${imp}`); continue; }
      }
      if (full) out.push(`${prop}: ${absUrls(value, baseUrl)}${imp}`);
    }
    return out.join('; ');
  }
  function absUrls(value, baseUrl) {
    if (!baseUrl || !value.includes('url(')) return value;
    return value.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, u) => {
      if (/^(data:|https?:|blob:|#)/i.test(u)) return m;
      try { return `url("${cssEscapeUrl(new URL(u, baseUrl).href)}")`; } catch { return m; }
    });
  }

  // ---------------------------------------------------------------- rules
  // Returns { css, native } for a rule list. `native` collects the page's own dark-scheme rules.
  function transformRules(rules, baseUrl, ctx) {
    let css = '', native = '';
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      try {
        const type = r.constructor.name;
        if (r instanceof CSSStyleRule || type === 'CSSStyleRule' || type === 'CSSNestedDeclarations') {
          const lost = [];
          const decls = transformDecls(r.style, false, baseUrl, ctx.nest ? null : lost);
          if (lost.length) (ctx.lost ||= []).push({ selector: r.selectorText, props: lost, wrap: [...(ctx.wrap || [])] });
          let nested = { css: '', native: '' };
          if (r.cssRules && r.cssRules.length) { ctx.nest = (ctx.nest || 0) + 1; nested = transformRules(r.cssRules, baseUrl, ctx); ctx.nest--; }
          ctx.rules++;
          if (type === 'CSSNestedDeclarations') { if (decls) css += decls + ';'; continue; }
          if (decls || nested.css) css += `${r.selectorText}{${decls}${decls && nested.css ? ';' : ''}${nested.css}}`;
          if (nested.native) native += `${r.selectorText}{${nested.native}}`;
        } else if (r instanceof CSSMediaRule) {
          const cond = r.conditionText || r.media.mediaText;
          (ctx.wrap ||= []).push(`@media ${cond}`);
          const inner = transformRules(r.cssRules, baseUrl, ctx);
          ctx.wrap.pop();
          if (/prefers-color-scheme\s*:\s*dark/i.test(cond)) {
            // The page's own dark theme: kept as written, made unconditional.
            ctx.hasNative = true;
            const always = cond.replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/ig, '(min-width: 0px)');
            native += `@media ${always}{${r.cssRules ? [...r.cssRules].map(x => x.cssText).join('') : ''}}`;
            continue; // inactive in a light browser, nothing to transform
          }
          if (/prefers-color-scheme\s*:\s*light/i.test(cond)) ctx.hasNative = true;
          if (inner.css) css += `@media ${cond}{${inner.css}}`;
          if (inner.native) native += `@media ${cond}{${inner.native}}`;
        } else if (typeof CSSSupportsRule !== 'undefined' && r instanceof CSSSupportsRule) {
          (ctx.wrap ||= []).push(`@supports ${r.conditionText}`);
          const inner = transformRules(r.cssRules, baseUrl, ctx);
          ctx.wrap.pop();
          if (inner.css) css += `@supports ${r.conditionText}{${inner.css}}`;
          if (inner.native) native += `@supports ${r.conditionText}{${inner.native}}`;
        } else if (type === 'CSSLayerBlockRule') {
          (ctx.wrap ||= []).push(r.name ? `@layer ${r.name}` : '');
          const inner = transformRules(r.cssRules, baseUrl, ctx);
          ctx.wrap.pop();
          const head = r.name ? `@layer ${r.name}` : '@layer';
          if (inner.css) css += r.name ? `${head}{${inner.css}}` : inner.css;
          if (inner.native) native += r.name ? `${head}{${inner.native}}` : inner.native;
        } else if (type === 'CSSContainerRule' || type === 'CSSScopeRule' || type === 'CSSStartingStyleRule') {
          const inner = transformRules(r.cssRules, baseUrl, ctx);
          const head = type === 'CSSContainerRule' ? `@container ${r.conditionText}` : type === 'CSSScopeRule' ? r.cssText.slice(0, r.cssText.indexOf('{')) : '@starting-style';
          if (inner.css) css += `${head}{${inner.css}}`;
          if (inner.native) native += `${head}{${inner.native}}`;
        } else if (r instanceof CSSImportRule) {
          const media = r.media && r.media.mediaText;
          const sub = sheetRules(r.styleSheet, r.href ? new URL(r.href, baseUrl || location.href).href : baseUrl, ctx);
          if (sub === 'pending') continue;
          if (sub) {
            const inner = transformRules(sub.rules, sub.base, ctx);
            if (/prefers-color-scheme\s*:\s*dark/i.test(media || '')) {
              ctx.hasNative = true;
              native += [...sub.rules].map(x => x.cssText).join('');
            } else {
              css += media && media !== 'all' ? `@media ${media}{${inner.css}}` : inner.css;
              native += inner.native;
            }
          }
        } else if (r instanceof CSSKeyframesRule) {
          let body = '';
          for (const kf of r.cssRules) {
            const d = transformDecls(kf.style, true, baseUrl);
            body += `${kf.keyText}{${d}}`;
          }
          if (/color|shadow|fill|stroke|background|border/i.test(r.cssText)) css += `@keyframes ${CSS.escape(r.name)}{${body}}`;
        }
      } catch { /* one odd rule must not stop the sheet */ }
    }
    return { css, native };
  }

  // ---------------------------------------------------------------- reading sheets
  const fetched = new Map(); // href → {rules, base} | 'pending' | null
  let pendingFetches = 0;
  function sheetRules(sheet, href, ctx) {
    if (sheet) {
      try { return { rules: sheet.cssRules, base: sheet.href || href || location.href }; } catch { /* cross-origin */ }
    }
    href = href || (sheet && sheet.href);
    if (!href) return null;
    const f = fetched.get(href);
    if (f !== undefined) return f;
    fetched.set(href, 'pending');
    pendingFetches++;
    chrome.runtime.sendMessage({ type: 'fetchCSS', url: href }).then(res => {
      let val = null;
      if (res && typeof res.text === 'string') {
        try {
          const s = new CSSStyleSheet();
          // replaceSync drops @import; inline those first-level imports as separate fetches.
          const imports = [];
          const text = res.text.replace(/@import\s+(?:url\()?\s*['"]?([^'")\s;]+)['"]?\s*\)?([^;]*);/gi, (m, u, media) => { try { imports.push({ url: new URL(u, href).href, media: media.trim() }); } catch { } return ''; });
          s.replaceSync(text);
          val = { rules: s.cssRules, base: href, imports };
          debug.fetched++;
        } catch { val = null; }
      }
      fetched.set(href, val);
      pendingFetches--;
      if (ctx && ctx.retry) ctx.retry();
    }, () => { fetched.set(href, null); pendingFetches--; });
    return 'pending';
  }

  // ---------------------------------------------------------------- tracked sheets
  // Each page sheet gets an override <style> inserted right after its owner node (so the cascade
  // order is the page's own), or a constructed sheet adopted right after it.
  const tracked = new Map(); // key (owner node or CSSStyleSheet) → { override, native, sig, scope }
  function sigOf(sheet) {
    try {
      const r = sheet.cssRules;
      const n = r.length;
      return sheet.media.mediaText + '|' + n + ':' + (n ? r[0].cssText.length + ':' + r[n - 1].cssText.length : '');
    } catch { return 'x' + (sheet.href || ''); }
  }
  // Source text of a sheet: an inline <style>'s text, or the file (through the background).
  const sources = new Map();
  function sourceOf(sheet, href, retry) {
    const owner = sheet && sheet.ownerNode;
    if (owner && owner.tagName === 'STYLE') return owner.textContent;
    href = href || (sheet && sheet.href);
    if (!href) return null;
    if (sources.has(href)) return sources.get(href);
    sources.set(href, 'pending');
    chrome.runtime.sendMessage({ type: 'fetchCSS', url: href }).then(res => {
      sources.set(href, res && typeof res.text === 'string' ? res.text : null);
      if (retry) retry();
    }, () => sources.set(href, null));
    return 'pending';
  }
  function recoverLost(src, lost, baseUrl) {
    let css = '';
    const flat = src.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const l of lost) {
      // Match the selector loosely: whitespace, "::" vs ":" and quote style may differ.
      const pat = l.selector.split(/\s+/).join(' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/ /g, '\\s*').replace(/,\\s\*/g, '\\s*,\\s*').replace(/::/g, '::?').replace(/["']/g, '["\']?');
      let re;
      try { re = new RegExp('(?:^|[}\\s;])' + pat + '\\s*\\{([^}]*)\\}', 'g'); } catch { continue; }
      let block = null, m;
      while ((m = re.exec(flat))) block = m[1];
      if (!block) continue;
      const decls = [];
      for (const prop of l.props) {
        const dm = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)', 'gi');
        let v = null, x;
        while ((x = dm.exec(block))) v = x[1];
        if (!v) continue;
        const imp = /!\s*important\s*$/i.test(v);
        v = v.replace(/!\s*important\s*$/i, '').trim();
        const mv = mapValue(v, SHORTHAND[prop] || 'bg');
        if (mv) decls.push(`${prop}: ${absUrls(mv, baseUrl)}${imp ? ' !important' : ''}`);
      }
      if (!decls.length) continue;
      let rule = `${l.selector}{${decls.join(';')}}`;
      for (let i = l.wrap.length - 1; i >= 0; i--) if (l.wrap[i]) rule = `${l.wrap[i]}{${rule}}`;
      css += rule;
    }
    return css;
  }
  const DARK_MEDIA = /prefers-color-scheme\s*:\s*dark/i;
  const always = media => media.replace(/\(\s*prefers-color-scheme\s*:\s*dark\s*\)/ig, '(min-width: 0px)');
  function buildCSS(sheet, href, retry) {
    const ctx = { rules: 0, hasNative: false, retry };
    const got = sheetRules(sheet, href, ctx);
    if (got === 'pending') return { pending: true };
    if (!got) return { css: '', native: '' };
    let { css, native } = transformRules(got.rules, got.base, ctx);
    if (got.imports) {
      for (const im of got.imports) {
        const sub = sheetRules(null, im.url, ctx);
        if (sub === 'pending') return { pending: true };
        if (!sub) continue;
        const t = transformRules(sub.rules, sub.base, ctx);
        if (/prefers-color-scheme\s*:\s*dark/i.test(im.media)) { ctx.hasNative = true; native = [...sub.rules].map(x => x.cssText).join('') + native; } else { css = t.css + css; native = t.native + native; }
      }
    }
    if (ctx.lost && ctx.lost.length) {
      const src = sourceOf(sheet, href, retry);
      if (src === 'pending') return { pending: true };
      if (src) css += recoverLost(src, ctx.lost, got.base);
    }
    debug.rules += ctx.rules;
    // The sheet's own media (<link media="print">, "(max-width: 600px)", the site's dark sheet):
    // our copies must apply under exactly the same condition.
    const media = sheet && sheet.media ? sheet.media.mediaText : '';
    if (DARK_MEDIA.test(media)) {
      ctx.hasNative = true;
      const raw = [...got.rules].filter(r => !(r instanceof CSSImportRule)).map(r => absUrls(r.cssText, got.base)).join('');
      return { css: '', native: `@media ${always(media)}{${raw}}`, hasNative: true };
    }
    if (/prefers-color-scheme\s*:\s*light/i.test(media)) ctx.hasNative = true;
    if (media && !/^(all|screen)$/i.test(media)) {
      if (css) css = `@media ${media}{${css}}`;
      if (native) native = `@media ${media}{${native}}`;
    }
    return { css, native, hasNative: ctx.hasNative };
  }
  let anyNative = false;
  function processSheet(key, sheet, owner, scope) {
    const href = owner && owner.tagName === 'LINK' ? owner.href : sheet && sheet.href;
    const entry = tracked.get(key) || { scope };
    tracked.set(key, entry);
    entry.sig = sheet ? sigOf(sheet) : '';
    const res = buildCSS(sheet, href, () => { if (theme && tracked.get(key) === entry) processSheet(key, sheet, owner, scope); });
    if (res.pending) return;
    if (res.hasNative) anyNative = true;
    debug.sheets++;
    if (owner) {
      if (!entry.override) { entry.override = makeStyle('o', ''); entry.native = makeStyle('n', ''); }
      if (entry.override.textContent !== res.css) entry.override.textContent = res.css;
      if (entry.native.textContent !== res.native) entry.native.textContent = res.native;
      // Insert after the owner (and its existing companions).
      if (owner.isConnected && owner.nextSibling !== entry.override) owner.after(entry.override, entry.native);
      applyModeTo(entry);
    } else {
      if (!entry.override) { entry.override = new CSSStyleSheet({ media: 'screen' }); entry.native = new CSSStyleSheet({ media: 'screen' }); entry.isAdopted = true; }
      try { entry.override.replaceSync(res.css); entry.native.replaceSync(res.native); } catch { }
      adoptAfter(scope, sheet, entry);
      applyModeTo(entry);
    }
  }
  function adoptAfter(scope, sheet, entry) {
    try {
      const list = [...scope.adoptedStyleSheets].filter(s => s !== entry.override && s !== entry.native);
      const i = list.indexOf(sheet);
      if (i < 0) return;
      list.splice(i + 1, 0, entry.override, entry.native);
      scope.adoptedStyleSheets = list;
    } catch { }
  }
  function applyModeTo(entry) {
    if (!entry.override) return;
    const t = pageState === 'transform' || pageState === 'pending';
    const n = pageState === 'native';
    if (entry.isAdopted) { entry.override.disabled = !t; entry.native.disabled = !n; }
    else { entry.override.disabled = !t; entry.native.disabled = !n; if (entry.override.sheet) entry.override.sheet.disabled = !t; if (entry.native.sheet) entry.native.sheet.disabled = !n; }
  }

  // All sheets of a document or shadow root.
  function scanScope(scope) {
    const seen = new Set();
    for (const el of scope.querySelectorAll('style, link[rel~="stylesheet"]')) {
      if (ours(el)) continue;
      seen.add(el);
      if (el.tagName === 'LINK') {
        if (el.disabled) continue;
        if (!el.sheet) { watchLoad(el, scope); continue; }
      }
      const sheet = el.sheet;
      if (!sheet) continue;
      const t = tracked.get(el);
      if (!t || t.sig !== sigOf(sheet) || (t.override && !t.override.isConnected)) processSheet(el, sheet, el, scope);
    }
    try {
      for (const sh of scope.adoptedStyleSheets || []) {
        if ([...tracked.values()].some(t => t.override === sh || t.native === sh)) continue;
        seen.add(sh);
        const t = tracked.get(sh);
        if (!t || t.sig !== sigOf(sh) || !scope.adoptedStyleSheets.includes(t.override)) processSheet(sh, sh, null, scope);
      }
    } catch { }
    // Forget sheets that are gone.
    for (const [k, t] of tracked) {
      if (t.scope !== scope || seen.has(k)) continue;
      if (t.isAdopted) { try { scope.adoptedStyleSheets = [...scope.adoptedStyleSheets].filter(s => s !== t.override && s !== t.native); } catch { } }
      else { t.override?.remove(); t.native?.remove(); }
      tracked.delete(k);
    }
  }
  const loadWatched = new WeakSet();
  function watchLoad(link, scope) {
    if (loadWatched.has(link)) return;
    loadWatched.add(link);
    const go = () => { if (theme && engineName === 'dynamic') scheduleScan(); };
    link.addEventListener('load', go, { once: true });
    link.addEventListener('error', go, { once: true });
  }

  // ---------------------------------------------------------------- shadow roots
  const shadowRoots = new Set();
  function findShadowRoots(start) {
    const walk = doc.createTreeWalker(start, NodeFilter.SHOW_ELEMENT);
    for (let n = walk.currentNode; n; n = walk.nextNode()) {
      const sr = n.shadowRoot;
      if (sr && !shadowRoots.has(sr)) {
        shadowRoots.add(sr);
        sr.prepend(makeStyle('shadow-base', inlineRulesCSS()));
        observeScope(sr);
        if (pageState !== 'dark' && pageState !== 'native') { scanInline(sr); checkImages(sr); }
        findShadowRoots(sr);
      }
    }
  }

  // ---------------------------------------------------------------- inline styles & attributes
  // Inline colours are mapped into --np-i* properties on the element plus a data-np-i* marker;
  // one global rule per role applies them with !important (beats normal inline declarations).
  const INLINE = [
    ['background-color', 'bg', 'ibc'], ['background-image', 'bg', 'ibi'], ['color', 'text', 'ic'],
    ['border-top-color', 'border', 'ibt'], ['border-right-color', 'border', 'ibr'], ['border-bottom-color', 'border', 'ibb'], ['border-left-color', 'border', 'ibl'],
    ['outline-color', 'border', 'io'], ['box-shadow', 'shadow', 'ibs'], ['fill', 'text', 'if'], ['stroke', 'text', 'is'], ['text-shadow', 'shadow', 'its'],
    ['-webkit-text-fill-color', 'text', 'itf'], ['text-decoration-color', 'text', 'itd'],
  ];
  function inlineRulesCSS() {
    return INLINE.map(([p, , k]) => `[data-np-${k}]{${p}:var(--np-${k}) !important}`).join('');
  }
  const ATTR_ROLE = { bgcolor: ['background-color', 'bg', 'ibc'], color: ['color', 'text', 'ic'], text: ['color', 'text', 'ic'], fill: ['fill', 'text', 'if'], stroke: ['stroke', 'text', 'is'], 'stop-color': ['stop-color', 'bg', 'isc'] };
  const processedInline = new WeakMap();
  const touched = new Set(); // elements we changed (for stop()); WeakRefs where possible
  function processInline(el) {
    if (!el || el.nodeType !== 1 || ours(el)) return;
    const st = el.getAttribute('style') || '';
    const key = st + '|' + (el.getAttribute('bgcolor') || '') + (el.getAttribute('color') || '') + (el.getAttribute('fill') || '') + (el.getAttribute('stroke') || '') + (el.getAttribute('text') || '') + (el.getAttribute('link') || '');
    if (processedInline.get(el) === key) return;
    const want = new Map(); // prop → value (custom properties on the element)
    const marks = new Set();
    if (st && el.style) {
      const s = el.style;
      for (const [p, role, k] of INLINE) {
        const v = s.getPropertyValue(p);
        if (!v || s.getPropertyPriority(p)) continue;
        if (p === 'background-image' && !/gradient|var\(/i.test(v)) continue;
        const m = mapValue(v, role);
        if (m != null) { want.set(`--np-${k}`, m); marks.add(k); }
      }
      // Shorthand with var(): background / border.
      if (s.getPropertyValue('background') && !s.getPropertyValue('background-color') && /var\(/.test(s.getPropertyValue('background'))) {
        const m = mapValue(s.getPropertyValue('background'), 'bg');
        if (m) { want.set('--np-ibg', m); marks.add('ibg'); }
      }
      for (let i = 0; i < s.length; i++) {
        const p = s[i];
        if (!p.startsWith('--') || p.startsWith('--np')) continue;
        const v = s.getPropertyValue(p);
        if (!looksColorish(v)) continue;
        for (const role in VAR_ROLES) want.set(`--np${VAR_ROLES[role]}${p}`, mapCustomProp(v, role) ?? v);
      }
    }
    for (const a in ATTR_ROLE) {
      if (!el.hasAttribute(a)) continue;
      if (a === 'color' && el.tagName !== 'FONT' && el.tagName !== 'BASEFONT' && el.tagName !== 'HR') continue;
      if (a === 'text' && el.tagName !== 'BODY') continue;
      const [prop, role, k] = ATTR_ROLE[a];
      if (want.has(`--np-${k}`)) continue;
      const v = el.getAttribute(a);
      const m = mapColorStr(v, role);
      if (m) { want.set(`--np-${k}`, m); marks.add(k); }
    }
    if (el.tagName === 'BODY' && el.hasAttribute('link')) { const m = mapColorStr(el.getAttribute('link'), 'text'); if (m) addLegacyLink(m); }
    applyInline(el, want, marks);
    processedInline.set(el, (el.getAttribute('style') || '') + key.slice(st.length));
  }
  function applyInline(el, want, marks) {
    const s = el.style;
    const prev = el.__npProps || [];
    if (!want.size && !prev.length) return;
    for (const p of prev) if (!want.has(p)) s.removeProperty(p);
    for (const [p, v] of want) if (s.getPropertyValue(p) !== v) s.setProperty(p, v);
    el.__npProps = [...want.keys()];
    for (const a of [...el.attributes]) if (a.name.startsWith('data-np-') && !marks.has(a.name.slice(8))) el.removeAttribute(a.name);
    for (const k of marks) if (!el.hasAttribute('data-np-' + k)) el.setAttribute('data-np-' + k, '');
    touched.add(el);
    debug.inline++;
  }
  let legacyLink = '';
  function addLegacyLink(c) { legacyLink = `a:link{color:${c}}`; }
  function scanInline(scope) {
    for (const el of scope.querySelectorAll('[style],[bgcolor],font[color],body[text],body[link],[fill],[stroke],hr[color]')) processInline(el);
  }
  function unInline() {
    for (const el of touched) {
      for (const p of el.__npProps || []) el.style.removeProperty(p);
      el.__npProps = null;
      for (const a of [...el.attributes]) if (a.name.startsWith('data-np-')) el.removeAttribute(a.name);
      if (el.getAttribute('style') === '') el.removeAttribute('style');
    }
    touched.clear();
  }

  // ---------------------------------------------------------------- dark transparent images
  // Logos and icons drawn as dark shapes on a transparent background disappear on a dark page.
  // Each <img> is analysed once per URL (fetched by the background when it is cross-origin,
  // drawn small on a canvas) and flipped with a filter when it is mostly dark + transparent.
  const imgVerdict = new Map(); // src → true (flip) | false | 'pending'
  const flipped = new Set();
  function checkImages(scope) {
    if (theme.scheme === 'light') return;
    for (const img of scope.querySelectorAll('img')) checkImage(img);
  }
  function checkImage(img) {
    const src = img.currentSrc || img.src;
    if (!src || src.length > 200000) return;
    const v = imgVerdict.get(src);
    if (v === true) { if (!img.hasAttribute('data-np-inv')) { img.setAttribute('data-np-inv', ''); flipped.add(img); } return; }
    if (v === false) { if (img.hasAttribute('data-np-inv')) img.removeAttribute('data-np-inv'); return; }
    if (v === 'pending') { (imgWaiters.get(src) || imgWaiters.set(src, []).get(src)).push(img); return; }
    // Big images are photos; skip them early.
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    if (w * h > 1200 * 1200) { imgVerdict.set(src, false); return; }
    imgVerdict.set(src, 'pending');
    imgWaiters.set(src, [img]);
    analyse(src).then(flip => {
      imgVerdict.set(src, flip);
      for (const el of imgWaiters.get(src) || []) if (theme && engineName === 'dynamic') checkImage(el);
      imgWaiters.delete(src);
    });
  }
  const imgWaiters = new Map();
  let analysing = 0;
  const analyseQueue = [];
  function analyse(src) {
    return new Promise(resolve => {
      const run = async () => {
        analysing++;
        let flip = false;
        try {
          let url = src;
          const sameOrigin = src.startsWith('data:') || src.startsWith('blob:') || new URL(src).origin === location.origin;
          if (!sameOrigin) {
            const res = await chrome.runtime.sendMessage({ type: 'fetchImage', url: src });
            url = res && res.dataUrl;
          }
          if (url) flip = await looksDarkTransparent(url);
        } catch { flip = false; }
        analysing--;
        resolve(flip);
        if (analyseQueue.length) analyseQueue.shift()();
      };
      if (analysing < 4) run(); else analyseQueue.push(run);
    });
  }
  function looksDarkTransparent(url) {
    return new Promise(resolve => {
      const im = new Image();
      im.onload = () => {
        try {
          const W = Math.min(64, im.naturalWidth || 64), H = Math.min(64, im.naturalHeight || 64);
          const cv = doc.createElement('canvas'); cv.width = W; cv.height = H;
          const g = cv.getContext('2d', { willReadFrequently: true });
          g.drawImage(im, 0, 0, W, H);
          const d = g.getImageData(0, 0, W, H).data;
          let transparent = 0, opaque = 0, lum = 0, sat = 0;
          for (let i = 0; i < d.length; i += 4) {
            if (d[i + 3] < 25) { transparent++; continue; }
            opaque++;
            const c = { r: d[i], g: d[i + 1], b: d[i + 2] };
            lum += C.luminance(c);
            const mx = Math.max(c.r, c.g, c.b), mn = Math.min(c.r, c.g, c.b);
            sat += mx ? (mx - mn) / mx : 0;
          }
          const total = transparent + opaque;
          if (!opaque || transparent / total < 0.1) return resolve(false);
          resolve(lum / opaque < 0.12 && sat / opaque < 0.35);
        } catch { resolve(false); }
      };
      im.onerror = () => resolve(false);
      im.src = url;
    });
  }
  function unflip() {
    for (const el of flipped) el.removeAttribute('data-np-inv');
    flipped.clear();
  }

  // ---------------------------------------------------------------- observers
  const observers = [];
  let scanTimer = 0, pollTimer = 0;
  const dirtyScopes = new Set();
  function observeScope(scope) {
    const mo = new MutationObserver(muts => {
      if (!theme) return;
      let sheets = false;
      for (const m of muts) {
        if (m.type === 'attributes') {
          if (engineName === 'dynamic' && pageState !== 'dark' && m.attributeName !== 'class') {
            if (m.target.tagName === 'IMG' && (m.attributeName === 'src' || m.attributeName === 'srcset')) checkImage(m.target);
            else processInline(m.target);
          }
          if (m.target.tagName === 'LINK' || m.target.tagName === 'STYLE') sheets = true;
          continue;
        }
        if (m.type === 'characterData') { if (m.target.parentNode && m.target.parentNode.tagName === 'STYLE') sheets = true; continue; }
        const tgt = m.target;
        if (tgt.tagName === 'STYLE' && !ours(tgt)) sheets = true;
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1 || ours(n)) continue;
          if (n.tagName === 'STYLE' || n.tagName === 'LINK' || n.querySelector && n.querySelector('style,link')) sheets = true;
          if (n.tagName === 'HEAD' || n.tagName === 'BODY') sheets = true;
          if (engineName === 'dynamic' && pageState !== 'dark') {
            processInline(n);
            if (n.firstElementChild) scanInline(n);
            findShadowRoots(n);
            if (theme.scheme !== 'light') { if (n.tagName === 'IMG') checkImage(n); else if (n.firstElementChild) checkImages(n); }
          }
        }
        for (const n of m.removedNodes) if (n.nodeType === 1 && (n.tagName === 'STYLE' || n.tagName === 'LINK')) sheets = true;
      }
      if (sheets) { dirtyScopes.add(scope); scheduleScan(); }
      else if (engineName === 'dynamic') scheduleScan(200); // CSS-in-JS often inserts rules alongside DOM changes
      keepExtrasLast();
    });
    mo.observe(scope, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['style', 'bgcolor', 'color', 'fill', 'stroke', 'text', 'link', 'rel', 'media', 'disabled', 'href', 'src', 'srcset'] });
    observers.push(mo);
  }
  function scheduleScan(delay = 0) {
    if (scanTimer) { if (delay) return; clearTimeout(scanTimer); }
    scanTimer = setTimeout(() => { scanTimer = 0; scanAll(); }, delay);
  }
  function scanAll() {
    if (!theme || engineName !== 'dynamic') return;
    scanScope(doc);
    for (const sr of shadowRoots) if (sr.host && sr.host.isConnected) scanScope(sr);
    updateBase();
  }

  // ---------------------------------------------------------------- dark-page detection
  // Is the page (as the site itself paints it, all NightPages styles off) dark?
  // Judged from the background behind visible text, so dim backdrops behind a dialog or a big
  // photo don't count; falls back to sampling points when the page has no text yet.
  function measureDarkness() {
    const w = innerWidth, h = innerHeight;
    if (!doc.body || !w || !h) return null;
    // The canvas: <html>'s background, or <body>'s (CSS propagates it to the viewport), else the
    // browser default for the page's colour scheme.
    let canvas = null;
    const canvasCol = () => {
      if (canvas) return canvas;
      for (const e of [root, doc.body]) {
        const c = e && C.parse(getComputedStyle(e).backgroundColor);
        if (c && c.a > 0.5) return (canvas = { ...c, a: 1 });
      }
      return (canvas = /^\s*dark/.test(getComputedStyle(root).colorScheme || '') || metaDark() ? { r: 18, g: 18, b: 18, a: 1 } : { r: 255, g: 255, b: 255, a: 1 });
    };
    const blend = (t, b) => ({ r: t.r * t.a + b.r * (1 - t.a), g: t.g * t.a + b.g * (1 - t.a), b: t.b * t.a + b.b * (1 - t.a), a: 1 });
    const bgCache = new Map();
    function bgBehind(el) {
      const layers = [];
      for (let e = el; e && e.nodeType === 1; e = e.parentElement || (e.getRootNode && e.getRootNode().host) || null) {
        if (bgCache.has(e)) { const c = bgCache.get(e); if (c === null) return null; layers.push(c); break; }
        const cs = getComputedStyle(e);
        if (cs.backgroundImage !== 'none' && /url\(/.test(cs.backgroundImage) && e !== root && e !== doc.body) return null;
        const c = C.parse(cs.backgroundColor);
        if (c && c.a > 0) { layers.push(c); if (c.a >= 0.99) break; }
      }
      let bg = canvasCol();
      for (let i = layers.length - 1; i >= 0; i--) bg = blend(layers[i], bg);
      bgCache.set(el, bg);
      return bg;
    }
    const samples = [];
    const walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    let seen = 0;
    for (let n; (n = walk.nextNode()) && samples.length < 60 && seen < 4000;) {
      seen++;
      if (n.data.trim().length < 3) continue;
      const el = n.parentElement;
      if (!el || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(el.tagName)) continue;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom < 0 || r.top > h || r.right < 0 || r.left > w) continue;
      const bg = bgBehind(el);
      if (!bg) continue;
      const tc = C.parse(getComputedStyle(el).color);
      // Weight by how much text there is.
      const weight = Math.min(n.data.length, 200);
      samples.push({ bg: C.luminance(bg), text: tc ? C.luminance(tc) : 0, weight });
    }
    // Area: a 6×5 grid of points (images are ignored).
    let pts = 0, darkPts = 0;
    for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 6; gx++) {
      const el = doc.elementFromPoint(w * (gx + 0.5) / 6, h * (gy + 0.5) / 5);
      const bg = el && bgBehind(el);
      if (!bg) continue;
      pts++;
      if (C.luminance(bg) < 0.13) darkPts++;
    }
    // A light page canvas (html/body) with a dark hero on top is still a light page: then
    // nearly the whole screen has to be dark.
    const lightCanvas = [root, doc.body].some(e => { const c = C.parse(getComputedStyle(e).backgroundColor); return c && c.a > 0.5 && C.luminance(c) > 0.4; }) || C.luminance(canvasCol()) > 0.4;
    const areaDark = pts >= 6 ? darkPts / pts >= (lightCanvas ? 0.95 : 0.7) : null;
    if (samples.length >= 3) {
      let total = 0, darkW = 0;
      for (const x of samples) { total += x.weight; if (x.bg < 0.13 && x.text > x.bg) darkW += x.weight; }
      const textDark = darkW / total > 0.6;
      // Both must agree: a dark header or a dimmed backdrop alone doesn't make a dark page.
      return areaDark === null ? textDark : textDark && areaDark;
    }
    return areaDark;
  }
  function setOurSheetsDisabled(dis) {
    for (const el of doc.querySelectorAll('style.' + NS)) el.disabled = dis;
    for (const sr of shadowRoots) for (const el of sr.querySelectorAll('style.' + NS)) el.disabled = dis;
    for (const t of tracked.values()) if (t.isAdopted && t.override) { t.override.disabled = dis; t.native.disabled = dis; }
  }
  function metaDark() {
    const m = doc.querySelector('meta[name="color-scheme"]');
    const v = m && m.content.trim().toLowerCase();
    return v === 'dark' || v === 'only dark';
  }
  function evaluatePage() {
    if (!theme || engineName !== 'dynamic' || !doc.body) return;
    if (resolved.forced) { setPageState('transform'); return; }
    scanAll();
    const prev = pageState;
    let next = 'transform';
    setOurSheetsDisabled(true);
    let dark = false;
    try {
      dark = theme.scheme === 'dark' && settings.detectDarkSites && (metaDark() || measureDarkness() === true);
      if (!dark && theme.scheme === 'dark' && settings.preferNativeDark && anyNative) {
        // Try the page's own dark theme.
        for (const t of tracked.values()) if (t.native) t.native.disabled = false;
        if (nativeRoot) nativeRoot.disabled = false;
        if (measureDarkness() === true) next = 'native';
      }
    } finally { setOurSheetsDisabled(false); }
    if (dark) next = 'dark';
    setPageState(next);
    if (prev !== next) notifyState();
  }
  let nativeRoot = null; // `:root{color-scheme:dark}` used with the native theme
  function setPageState(s) {
    pageState = s;
    root.dataset.nightpagesState = s;
    for (const t of tracked.values()) applyModeTo(t);
    if (nativeRoot) nativeRoot.disabled = s !== 'native';
    if (baseEl) baseEl.disabled = s !== 'transform' && s !== 'pending';
    if (cloak) uncloak();
    if (s === 'dark' || s === 'native') { unInline(); unflip(); }
    else if (engineName === 'dynamic') { scanInline(doc); if (doc.body) checkImages(doc); }
    updateExtras();
  }
  function notifyState() {
    try { chrome.runtime.sendMessage({ type: 'pageState', state: status() }).catch(() => { }); } catch { }
  }

  // ---------------------------------------------------------------- base & extras
  let baseEl = null, extrasEl = null, cloak = null, filterEl = null, svgFilter = null;
  function themeColors() {
    const D = NP.THEME_COLORS[theme.scheme === 'light' ? 'light' : 'dark'];
    const bg = C.parse(theme.scheme === 'light' ? theme.lightBg : theme.darkBg) || C.parse(D.bg);
    const tx = C.parse(theme.scheme === 'light' ? theme.lightText : theme.darkText) || C.parse(D.text);
    const adj = C.adjuster(theme);
    const a = c => C.toString(adj ? adj({ ...c }) : c);
    return { bg: a(bg), text: a(tx), raw: { bg, tx } };
  }
  function baseCSS() {
    const { bg, text } = themeColors();
    const m = (c, r) => mapColorStr(c, r);
    const dark = theme.scheme !== 'light';
    return `:root{color-scheme:${dark ? 'dark' : 'light'} !important}` +
      `:where(html){background-color:${bg};color:${text}}` +
      `:where(a:any-link){color:${m('#0000ee', 'text')}}:where(a:visited){color:${m('#551a8b', 'text')}}` +
      `:where(input,textarea,select,button){background-color:${m('#ffffff', 'bg')};color:${text};border-color:${m('#767676', 'border')}}` +
      `:where(mark){background-color:${m('#ffff00', 'bg')};color:${text}}` +
      `:where(input,textarea)::placeholder{color:${m('#757575', 'text')}}` +
      `:where(table,th,td,hr){border-color:${m('#808080', 'border')}}` +
      legacyLink + inlineRulesCSS() + `[data-np-ibg]{background:var(--np-ibg) !important}` +
      (dark ? 'img[data-np-inv]{filter:invert(1) hue-rotate(180deg) !important}' : '');
  }
  function updateBase() {
    if (engineName !== 'dynamic') return;
    if (!baseEl) { baseEl = makeStyle('base', ''); root.insertBefore(baseEl, root.firstChild); }
    const css = baseCSS();
    if (baseEl.textContent !== css) baseEl.textContent = css;
    if (baseEl.parentNode !== headOrRoot() && doc.head) doc.head.insertBefore(baseEl, doc.head.firstChild);
    if (!nativeRoot) { nativeRoot = makeStyle('native-root', ':root{color-scheme:dark !important}'); baseEl.after(nativeRoot); nativeRoot.disabled = pageState !== 'native'; }
  }
  // Selection, scrollbar, font, image dimming and site fixes: shared by all engines.
  function extrasCSS() {
    if (pageState === 'dark' && engineName === 'dynamic') return fixesCSS();
    const t = theme, dark = t.scheme !== 'light';
    let css = '';
    const native = pageState === 'native';
    if (!native || engineName !== 'dynamic') {
      if (t.selection !== 'native') {
        const sel = t.selection && t.selection !== 'auto' ? t.selection : (dark ? '#264f78' : '#b4d5fe');
        const sc = C.parse(sel);
        const st = sc && C.luminance(sc) > 0.4 ? '#000' : '#fff';
        if (engineName === 'dynamic' || engineName === 'static') css += `::selection{background-color:${sel} !important;color:${st} !important}`;
      }
      if (t.scrollbar !== 'native' && (engineName === 'dynamic' || engineName === 'static')) {
        const { bg } = themeColors();
        const thumb = t.scrollbar && t.scrollbar !== 'auto' ? t.scrollbar : (dark ? '#4b4f52' : '#c1c1c1');
        css += `html{scrollbar-color:${thumb} ${bg}}`;
        if (!('scrollbarColor' in root.style)) css += `::-webkit-scrollbar{background:${bg}}::-webkit-scrollbar-thumb{background:${thumb};border-radius:8px;border:3px solid ${bg}}::-webkit-scrollbar-corner{background:${bg}}`;
      }
    }
    if (t.dimImages > 0 && (engineName === 'dynamic' || engineName === 'static')) {
      css += `img,video,picture,svg image{filter:brightness(${100 - t.dimImages}%)}`;
    }
    if (t.useFont && t.font) {
      css += `:not(pre,code,kbd,samp,tt,var,i,[class*="icon" i],[class*="fa-"],[class*="glyph" i],[class*="symbol" i],[aria-hidden="true"]){font-family:${fontList(t.font)} !important}`;
    }
    if (t.textStroke > 0) css += `*{-webkit-text-stroke:${t.textStroke}px !important}`;
    return css + fixesCSS();
  }
  function fontList(f) { return f.split(',').map(x => x.trim()).filter(Boolean).map(x => /^[\w-]+$/.test(x) && !/\s/.test(x) && ['serif', 'sans-serif', 'monospace', 'system-ui', 'cursive', 'fantasy'].includes(x) ? x : `"${x.replace(/"/g, '')}"`).join(', '); }
  function fixesCSS() {
    let css = '';
    for (const f of resolved.fixes || []) {
      if (f.invert && f.invert.trim()) css += `${f.invert.trim().replace(/,\s*$/, '')}{filter:invert(1) hue-rotate(180deg) !important}`;
      if (f.css) css += f.css;
    }
    return css;
  }
  function updateExtras() {
    if (!theme) return;
    if (!extrasEl) extrasEl = makeStyle('extras', '');
    const css = extrasCSS();
    if (extrasEl.textContent !== css) extrasEl.textContent = css;
    keepExtrasLast();
  }
  function keepExtrasLast() {
    if (extrasEl && theme) placeLast(extrasEl);
    if (filterEl && theme) placeLast(filterEl);
  }
  function addCloak() {
    if (!IS_TOP || cloak || doc.readyState !== 'loading') return;
    const { bg } = themeColors();
    cloak = makeStyle('cloak', `html{background-color:${bg} !important}html>body{visibility:hidden !important}`);
    root.appendChild(cloak);
    setTimeout(uncloak, 700);
  }
  function uncloak() { if (cloak) { cloak.remove(); cloak = null; } }

  // ---------------------------------------------------------------- other engines
  const MEDIA = 'img,video,picture,canvas,embed,object,iframe,svg image,[style*="background-image"],[style*="background:url"],[style*="background: url"]';
  function filterCSS() {
    const t = theme, dark = t.scheme !== 'light';
    const adj = C.filterString(t);
    if (engineName === 'filterPlus') {
      return `html{filter:url(#nightpages-filter) !important;background-color:${dark ? '#fff' : 'transparent'} !important}` +
        (dark ? `:is(${MEDIA}){filter:url(#nightpages-revert) !important}:is(${MEDIA}) :is(img,video,picture,canvas){filter:none !important}` : '');
    }
    const f = (dark ? 'invert(1) hue-rotate(180deg) ' : '') + adj;
    return `html{filter:${f || 'none'} !important;background-color:${dark ? '#fff' : 'transparent'} !important;min-height:100%}` +
      (dark ? `:is(${MEDIA}){filter:invert(1) hue-rotate(180deg) !important}:is(${MEDIA}) :is(img,video,picture,canvas){filter:none !important}` : '');
  }
  function ensureSvgFilter() {
    const dark = theme.scheme !== 'light';
    const m1 = C.svgMatrix(theme, dark);
    const m2 = C.svgMatrix({}, true); // undo the inversion for media
    const html = `<filter id="nightpages-filter" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${m1}"/></filter><filter id="nightpages-revert" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${m2}"/></filter>`;
    if (!svgFilter) {
      svgFilter = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svgFilter.setAttribute('class', NS);
      svgFilter.setAttribute('aria-hidden', 'true');
      svgFilter.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    }
    if (svgFilter.innerHTML !== html) svgFilter.innerHTML = html;
    if (!svgFilter.isConnected) root.appendChild(svgFilter);
  }
  function staticCSS() {
    const { bg, text } = themeColors();
    const m = (c, r) => mapColorStr(c, r);
    const not = ':not(img,video,canvas,svg,svg *,iframe,embed,object,picture,[class*="icon" i])';
    return `:root{color-scheme:${theme.scheme === 'light' ? 'light' : 'dark'} !important}html,body{background-color:${bg} !important}` +
      `*${not},*::before,*::after{background-color:transparent !important;color:${text} !important;border-color:${m('#c0c0c0', 'border')} !important;box-shadow:none !important}` +
      `body ${'*'}${not}:is(header,nav,aside,footer,dialog,[role="dialog"],[role="menu"],[role="banner"],button,input,select,textarea,th,mark){background-color:${m('#eeeeee', 'bg')} !important}` +
      `a:any-link,a:any-link *{color:${m('#0b57d0', 'text')} !important}a:visited,a:visited *{color:${m('#7b1fa2', 'text')} !important}` +
      `input::placeholder,textarea::placeholder{color:${m('#777777', 'text')} !important}`;
  }

  // ---------------------------------------------------------------- PDFs (browser viewer)
  function pdfCSS() {
    const f = 'invert(.9) hue-rotate(180deg)' + (C.filterString(theme) ? ' ' + C.filterString(theme) : '');
    return `html,body{background-color:#1f1f1f !important}embed[type="application/pdf"],embed[type="application/x-google-chrome-pdf"]{filter:${f} !important}`;
  }

  // ---------------------------------------------------------------- start / stop
  function start(newTheme) {
    const prevEngine = engineName;
    const prevKey = theme && JSON.stringify(theme);
    theme = newTheme;
    engineName = theme.engine || 'dynamic';
    if (prevEngine && prevEngine !== engineName) stopEngine();
    root.dataset.nightpages = engineName;
    if (!mapper || prevKey !== JSON.stringify(theme)) mapper = C.makeMapper(theme);
    if (IS_PDF) {
      if (!settings.darkPdf) { stop(); return; }
      if (!filterEl) filterEl = makeStyle('pdf', '');
      filterEl.textContent = pdfCSS();
      placeLast(filterEl);
      return;
    }
    if (engineName === 'dynamic') {
      if (!prevEngine || prevEngine !== 'dynamic' || prevKey !== JSON.stringify(theme)) {
        // A theme change rewrites every override.
        for (const t of tracked.values()) t.sig = '';
        for (const el of touched) processedInline.delete(el);
      }
      if (!observers.length) observeScope(doc);
      if (pageState === 'pending' && !resolved.forced) addCloak();
      if (resolved.forced && pageState === 'dark') setPageState('transform');
      updateBase();
      scanAll();
      if (doc.body) { findShadowRoots(doc.body); for (const sr of shadowRoots) scanInline(sr); }
      if (pageState !== 'dark') scanInline(doc);
      if (!pollTimer) {
        let ticks = 0;
        pollTimer = setInterval(() => {
          // Web components keep appearing while apps start up: look for new shadow roots for a while.
          if (++ticks % 3 === 0 && ticks < 30 && doc.body && pageState !== 'dark') findShadowRoots(doc.body);
          scanAll();
        }, 1000);
      }
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', onReady, { once: true });
      else if (pageState === 'pending') onReady();
    } else {
      if (!filterEl) filterEl = makeStyle('engine', '');
      filterEl.textContent = engineName === 'static' ? staticCSS() : filterCSS();
      if (engineName === 'filterPlus') ensureSvgFilter(); else { svgFilter?.remove(); svgFilter = null; }
      if (!observers.length) observeScope(doc);
      pageState = 'transform';
      root.dataset.nightpagesState = pageState;
    }
    updateExtras();
  }
  let readyDone = false;
  function onReady() {
    if (!theme || engineName !== 'dynamic') return;
    const finish = () => {
      try { evaluatePage(); } catch (e) { console.error('NightPages:', e); setPageState('transform'); }
      if (!readyDone) {
        readyDone = true;
        const again = () => setTimeout(() => { if (theme && engineName === 'dynamic' && pageState !== 'dark') { if (doc.body) findShadowRoots(doc.body); evaluatePage(); } }, 600);
        if (doc.readyState === 'complete') again(); else addEventListener('load', again, { once: true });
      }
    };
    // Give cross-origin style sheets a moment so the page is judged with all of its CSS.
    let waited = 0;
    // Shadow roots attached after their host was inserted produce no mutation; look again.
    const wait = () => { if (pendingFetches > 0 && waited < 600) { waited += 50; setTimeout(wait, 50); } else { if (doc.body) findShadowRoots(doc.body); scanAll(); finish(); } };
    wait();
  }
  function stopEngine() {
    for (const [, t] of tracked) {
      if (t.isAdopted) { try { t.scope.adoptedStyleSheets = [...t.scope.adoptedStyleSheets].filter(s => s !== t.override && s !== t.native); } catch { } }
      else { t.override?.remove(); t.native?.remove(); }
    }
    tracked.clear();
    unInline();
    unflip();
    for (const el of doc.querySelectorAll('style.' + NS)) el.remove();
    for (const sr of shadowRoots) for (const el of sr.querySelectorAll('style.' + NS)) el.remove();
    shadowRoots.clear();
    svgFilter?.remove(); svgFilter = null;
    baseEl = extrasEl = filterEl = nativeRoot = null;
    uncloak();
  }
  function stop() {
    stopEngine();
    for (const o of observers) o.disconnect();
    observers.length = 0;
    clearInterval(pollTimer); pollTimer = 0;
    clearTimeout(scanTimer); scanTimer = 0;
    delete root.dataset.nightpages;
    delete root.dataset.nightpagesState;
    theme = null; engineName = null; mapper = null;
    pageState = 'pending'; readyDone = false;
  }

  function status() {
    return {
      active: !!theme, engine: engineName, pageState, reason: resolved ? resolved.reason : '', host: resolved ? resolved.host : '',
      forced: !!(resolved && resolved.forced), hasSiteTheme: !!(resolved && resolved.sitePattern), isPdf: IS_PDF, top: IS_TOP,
    };
  }

  // ---------------------------------------------------------------- settings → page
  const systemDark = matchMedia('(prefers-color-scheme: dark)');
  let privateSites = null;
  let autoTimer = 0;
  async function refresh() {
    settings = await NP.loadSettings();
    if (chrome.extension && chrome.extension.inIncognitoContext && privateSites == null) {
      privateSites = await chrome.runtime.sendMessage({ type: 'privateSites' }).catch(() => ({})) || {};
    }
    apply();
  }
  function apply() {
    if (!settings) return;
    // With the browser in dark mode, the page's own matchMedia says dark even when we're off.
    resolved = NP.resolve(settings, siteUrl(), { systemDark: systemDark.matches, privateSites: privateSites || {} });
    const was = !!theme;
    if (resolved.active) start(resolved.theme); else if (theme) stop();
    if (was !== !!theme && IS_TOP) notifyState();
    clearTimeout(autoTimer);
    const next = NP.automationNextCheck(settings);
    if (next) autoTimer = setTimeout(apply, next);
  }
  systemDark.addEventListener('change', () => { if (settings && settings.automation === 'system') apply(); });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session') return;
    refresh();
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.type === 'status') { if (IS_TOP) reply(status()); return; }
    if (msg.type === 'privateSites') { privateSites = msg.sites || {}; apply(); return; }
    if (msg.type === 'preview' && msg.theme) {
      // Live preview while dragging a slider in the popup (saved on release).
      if (settings && resolved && resolved.active) start({ ...resolved.theme, ...msg.theme });
      return;
    }
  });
  refresh();
})();
