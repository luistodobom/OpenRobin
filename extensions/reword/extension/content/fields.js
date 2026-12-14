// Writing assistant in text fields: underlines as you type, a card with the fix on hover or
// click, a button in the field's corner with the number of suggestions, and a panel with
// rewrites, AI writing, translation and tone.
//
// Works on <textarea> and contenteditable editors (Gmail, Outlook, ProseMirror, Lexical,
// Quill, Draft.js, Slate…). Nothing is added to the editor's own DOM: underlines are drawn in
// ReWord's own overlay (core.js), positioned from Range rects (contenteditable) or from a
// hidden mirror of the textarea. Fixes are applied with the editor's own text insertion
// (execCommand 'insertText'), so undo works and frameworks see a normal input event.
(() => {
  const RW = globalThis.RW;
  if (!RW || RW.fields) return;
  const F = RW.fields = { list: new Set() };

  const SKIP_SEL = '.CodeMirror, .cm-editor, .monaco-editor, .ace_editor, [data-gramm="false"], [data-gramm_editor="false"], [data-enable-grammarly="false"], [data-reword="off"], .kix-appview-editor';
  const CAT = {
    spelling: ['Spelling', 'fix'], word: ['Word choice', 'fix'], grammar: ['Grammar', 'fix'], punctuation: ['Punctuation', 'fix'], capitalization: ['Capitalization', 'fix'],
    clarity: ['Clarity', 'style'], fluency: ['Fluency', 'style'], passive: ['Passive voice', 'style'], inclusive: ['Inclusive language', 'style'], informal: ['Formality', 'style'], tone: ['Tone', 'style'],
  };
  const kindOf = s => (CAT[s.type] || ['Suggestion', 'style'])[1];
  const offFields = new WeakSet();

  // ------------------------------------------------------------ which elements
  function editableRoot(el) {
    if (!el || el.nodeType !== 1 || RW.isOurs(el)) return null;
    if (el.tagName === 'TEXTAREA') return el.readOnly || el.disabled ? null : el;
    if (!el.isContentEditable) return null;
    let r = el;
    while (r.parentElement && r.parentElement.isContentEditable) r = r.parentElement;
    return r;
  }
  function eligible(el) {
    if (!el || offFields.has(el) || el.closest(SKIP_SEL)) return false;
    if (/^docs\.google\.com$/.test(location.hostname)) return false; // canvas-rendered: can't be read
    const r = el.getBoundingClientRect();
    return r.width >= 120 && r.height >= 18;
  }

  // ------------------------------------------------------------ text model
  // A contenteditable's text with a map back to DOM positions. Block boundaries and <br> become
  // "\n"; non-editable islands (mentions, chips) become U+FFFC so offsets stay aligned.
  const BLOCK = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TR|UL)$/;
  function ceModel(root) {
    const segs = []; // { start, node } text nodes, or { start, el, virt } virtual characters
    let text = '';
    const nl = (el) => { if (text && !text.endsWith('\n')) { segs.push({ start: text.length, el, virt: true, before: true }); text += '\n'; } };
    const walk = (n) => {
      for (let c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === 3) { if (c.data) { segs.push({ start: text.length, node: c }); text += c.data.replace(/[\n\r\t]/g, ' '); } }
        else if (c.nodeType === 1) {
          const tag = c.tagName;
          if (tag === 'BR') { segs.push({ start: text.length, el: c, virt: true }); text += '\n'; continue; }
          if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE' || c.hidden) continue;
          if (c.getAttribute('contenteditable') === 'false' || c.tagName === 'IMG') { segs.push({ start: text.length, el: c, virt: true }); text += '￼'; continue; }
          const block = BLOCK.test(tag);
          if (block) nl(c);
          walk(c);
          if (block) nl(c);
        }
      }
    };
    walk(root);
    // A trailing newline added by the last block isn't real text.
    if (text.endsWith('\n') && segs.length && segs[segs.length - 1].virt && segs[segs.length - 1].start === text.length - 1 && !segs[segs.length - 1].el.matches?.('br')) { text = text.slice(0, -1); segs.pop(); }
    return { text, segs };
  }
  function domPoint(model, off) {
    const { segs } = model;
    let lo = 0, hi = segs.length - 1, k = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (segs[m].start <= off) { k = m; lo = m + 1; } else hi = m - 1; }
    // prefer the end of a text node over the start of a following virtual char
    for (let i = k; i >= 0; i--) {
      const s = segs[i];
      if (s.node) { const len = s.node.data.length; if (off - s.start <= len) return { node: s.node, offset: Math.max(0, off - s.start) }; break; }
      if (s.virt && s.start === off) {
        const r = { before: s.el };
        return r;
      }
      if (s.virt && s.start < off) break;
    }
    // after a virtual char: position right after it
    const s = segs[k];
    if (s?.virt) return { after: s.el };
    return { node: segs.find(x => x.node)?.node ?? model.root, offset: 0 };
  }
  function ceRange(field, start, end) {
    const m = field.model;
    const r = document.createRange();
    const set = (p, isStart) => {
      if (p.node) (isStart ? r.setStart : r.setEnd).call(r, p.node, Math.min(p.offset, p.node.length ?? p.node.data?.length ?? 0));
      else if (p.before) (isStart ? r.setStartBefore : r.setEndBefore).call(r, p.before);
      else if (p.after) (isStart ? r.setStartAfter : r.setEndAfter).call(r, p.after);
    };
    try { set(domPoint(m, start), true); set(domPoint(m, end), false); } catch { return null; }
    return r;
  }

  // ------------------------------------------------------------ textarea mirror
  const MIRROR_PROPS = ['boxSizing', 'width', 'height', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize', 'fontSizeAdjust', 'lineHeight', 'fontFamily', 'fontFeatureSettings', 'fontKerning', 'textAlign', 'textTransform', 'textIndent', 'letterSpacing', 'wordSpacing', 'tabSize', 'whiteSpace', 'wordBreak', 'overflowWrap', 'direction', 'textRendering'];
  let mirror;
  function textareaRects(field, sugs) {
    const el = field.el;
    mirror ||= Object.assign(document.createElement('div'), { className: 'mirror' });
    if (!mirror.isConnected) RW.marks().appendChild(mirror);
    const cs = getComputedStyle(el);
    const st = mirror.style;
    for (const p of MIRROR_PROPS) st[p] = cs[p];
    st.position = 'fixed'; st.left = '0px'; st.top = '0px'; st.visibility = 'hidden'; st.overflow = 'hidden';
    st.whiteSpace = cs.whiteSpace === 'nowrap' || cs.whiteSpace === 'pre' ? 'pre' : 'pre-wrap';
    st.overflowWrap = cs.overflowWrap === 'normal' && cs.wordWrap !== 'break-word' ? 'break-word' : cs.overflowWrap;
    // the textarea's scrollbar takes width from the text
    const sb = el.offsetWidth - el.clientWidth - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth);
    if (sb > 0) st.paddingRight = `${parseFloat(cs.paddingRight) + sb}px`;
    st.height = 'auto';
    const v = el.value;
    mirror.textContent = '';
    let pos = 0;
    const spans = [];
    for (const s of sugs) {
      if (s.start < pos) continue;
      mirror.appendChild(document.createTextNode(v.slice(pos, s.start)));
      const sp = document.createElement('span');
      sp.textContent = v.slice(s.start, s.end);
      mirror.appendChild(sp);
      spans.push([s, sp]);
      pos = s.end;
    }
    mirror.appendChild(document.createTextNode(v.slice(pos) + '​'));
    const mr = mirror.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    const dx = er.left - mr.left - el.scrollLeft, dy = er.top - mr.top - el.scrollTop;
    const out = new Map();
    for (const [s, sp] of spans) out.set(s, [...sp.getClientRects()].map(r => new DOMRect(r.left + dx, r.top + dy, r.width, r.height)));
    return out;
  }

  // ------------------------------------------------------------ a checked field
  let nextId = 1;
  class Field {
    constructor(el) {
      this.el = el;
      this.ta = el.tagName === 'TEXTAREA';
      this.id = `f${nextId++}`;
      this.sugs = [];
      this.dismissed = new Set();
      this.state = 'idle';
      this.text = this.read();
      this.lang = '';
      this.check = RW.debounce(() => this.run(), 900);
      this.paint = RW.raf(() => paint());
      this.onInput = () => this.changed();
      el.addEventListener('input', this.onInput);
      el.addEventListener('scroll', this.paint, { passive: true });
      this.ro = new ResizeObserver(this.paint);
      this.ro.observe(el);
      F.list.add(this);
    }
    read() {
      if (this.ta) return this.el.value;
      this.model = ceModel(this.el);
      this.model.root = this.el;
      return this.model.text;
    }
    // Keep existing suggestions aligned while the user types; re-check after a pause.
    changed() {
      const old = this.text, now = this.read();
      if (old === now) return;
      this.text = now;
      this.sugs = remap(this.sugs, old, now);
      paint();
      if (RW.settings.checkEnabled && RW.siteOn()) { this.state = 'busy'; fab.update(); this.check(); }
    }
    async run() {
      const text = this.read();
      this.text = text;
      if (!RW.settings.checkEnabled || !RW.siteOn() || offFields.has(this.el)) { this.sugs = []; this.state = 'off'; paint(); return; }
      if (text.trim().length < 3) { this.sugs = []; this.state = 'idle'; paint(); return; }
      this.state = 'busy'; fab.update();
      const key = `${location.href}#${this.id}`;
      const merge = (found, from) => {
        const now = this.read();
        this.text = now;
        let s = found.filter(x => !this.dismissed.has(dkey(x)));
        if (now !== from) s = remap(s, from, now);
        return s.filter(x => now.slice(x.start, x.end) === x.original);
      };
      try {
        const { suggestions, lang } = await RW.send('check', { text, key });
        this.lang = lang;
        const fixes = merge(suggestions, text);
        // keep style suggestions from the last pass that don't overlap a fix
        const keep = this.sugs.filter(x => kindOf(x) === 'style' && !fixes.some(f => f.start < x.end && x.start < f.end));
        this.sugs = [...fixes, ...keep].sort((a, b) => a.start - b.start);
        this.state = 'done';
        this.error = null;
      } catch (e) {
        if (e.name === 'AbortError' || /Superseded|cancelled/.test(e.message)) return;
        this.state = 'error';
        this.error = RW.friendlyError(e);
        paint();
        return;
      }
      paint();
      if (RW.settings.styleSuggestions === false) return;
      try {
        const { suggestions } = await RW.send('style', { text, key });
        if (this.text !== this.read()) return;
        const st = merge(suggestions, text);
        const fixes = this.sugs.filter(x => kindOf(x) === 'fix');
        this.sugs = [...fixes, ...st.filter(x => !fixes.some(f => f.start < x.end && x.start < f.end))].sort((a, b) => a.start - b.start);
      } catch { return; }
      paint();
    }
    async apply(s, replacement = s.replacement) {
      const ok = await replaceRange(this, s.start, s.end, replacement);
      if (!ok) { RW.toast('This editor didn’t accept the change. Try editing the text directly.'); return false; }
      this.dismissed.add(dkey(s));
      this.changed();
      return true;
    }
    destroy() {
      this.el.removeEventListener('input', this.onInput);
      this.el.removeEventListener('scroll', this.paint);
      this.ro.disconnect();
      this.check.cancel();
      F.list.delete(this);
      paint();
    }
  }
  const dkey = s => `${s.original}\u0001${s.replacement}`;
  F.fieldFor = el => [...F.list].find(f => f.el === el);

  // Shift suggestions through an edit (common prefix/suffix); drop the ones the edit touched.
  function remap(sugs, old, now) {
    let p = 0;
    const max = Math.min(old.length, now.length);
    while (p < max && old[p] === now[p]) p++;
    let s = 0;
    while (s < max - p && old[old.length - 1 - s] === now[now.length - 1 - s]) s++;
    const oldEnd = old.length - s, delta = now.length - old.length;
    const word = c => c && /[\p{L}\p{N}'’]/u.test(c);
    return sugs.flatMap(x => {
      if (x.end < p || (x.end === p && !word(now[p]))) return [x];
      if (x.start > oldEnd || (x.start === oldEnd && !word(now[oldEnd + delta - 1]))) return [{ ...x, start: x.start + delta, end: x.end + delta }];
      return [];
    });
  }

  // Replace [start, end) of the field's text the way typing would.
  function select(field, start, end) {
    const el = field.el;
    el.focus({ preventScroll: true });
    if (field.ta) { el.setSelectionRange(start, end); return true; }
    field.read();
    const r = ceRange(field, start, end);
    if (!r) return false;
    const sel = getSelection();
    sel.removeAllRanges(); sel.addRange(r);
    return true;
  }
  // Rich editors (Lexical, CKEditor, ProseMirror…) copy the DOM selection into their own
  // model on 'selectionchange', which fires asynchronously. Wait for it before typing.
  // Slate throttles its selection sync to 100 ms.
  const settle = field => new Promise(res => {
    const extra = field.el.closest('[data-slate-editor]') ? 120 : 0;
    let fired = false;
    const done = () => { if (fired) return; fired = true; document.removeEventListener('selectionchange', done); setTimeout(res, extra); };
    document.addEventListener('selectionchange', done);
    setTimeout(done, 60);
  });
  // React-based editors re-render after the event: wait until the text changes (or give up).
  const changedFrom = async (field, before) => {
    for (let i = 0; i < 12; i++) { await new Promise(r => setTimeout(r, i ? 25 : 0)); if (field.read() !== before) return; }
  };
  const norm = t => t.replace(/\u00a0/g, ' ');
  const sameSel = (field, start, end) => { const s = F.selection(field); return s && s[0] === start && s[1] === end; };
  async function replaceRange(field, start, end, text) {
    const before = field.read();
    const expect = before.slice(0, start) + text + before.slice(end);
    if (!select(field, start, end)) return false;
    if (!field.ta) {
      await settle(field);
      // Some editors normalise the selection once; set it again if it moved.
      if (!sameSel(field, start, end)) { if (!select(field, start, end)) return false; await settle(field); }
      if (field.read() !== before) return false;
      // Model-based editors (Slate, CKEditor, Lexical) take edits from 'beforeinput', which
      // execCommand doesn't fire. Offer the edit that way first; if they handle it, we're done.
      const r = ceRange(field, start, end);
      const ev = new InputEvent('beforeinput', {
        bubbles: true, cancelable: true, composed: true,
        inputType: text ? 'insertText' : 'deleteContentBackward', data: text || null,
        targetRanges: r ? [new StaticRange(r)] : [],
      });
      if (!field.el.dispatchEvent(ev)) {
        await changedFrom(field, before);
        const got = field.read();
        if (norm(got) === norm(expect)) return true;
        if (got !== before) {
          field.el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'historyUndo' }));
          await changedFrom(field, got);
          return false;
        }
        if (!select(field, start, end)) return false;
        await settle(field);
      }
    }
    let ok = false;
    try { ok = text ? document.execCommand('insertText', false, text) : document.execCommand('delete'); } catch {}
    if (!field.ta && ok) await changedFrom(field, before);
    const after = field.read();
    if (ok && norm(after) === norm(expect)) return true;
    if (ok && after !== before) {
      // The editor put the text somewhere else: take it back rather than leave a mess.
      try { document.execCommand('undo'); } catch {}
      await changedFrom(field, after);
      return norm(field.read()) === norm(before) ? false : norm(field.read()) === norm(expect);
    }
    if (ok) return false; // the editor took the command but changed nothing: don't touch its DOM behind its back
    // Fallback for editors that ignore execCommand.
    if (field.ta) {
      field.el.setRangeText(text, start, end, 'end');
      field.el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
      return field.el.value === expect;
    }
    const r = ceRange(field, start, end);
    if (!r) return false;
    const ev = new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'insertReplacementText', data: text, targetRanges: [new StaticRange(r)] });
    if (!field.el.dispatchEvent(ev)) { await new Promise(r => setTimeout(r, 0)); return norm(field.read()) === norm(expect); }
    r.deleteContents();
    if (text) r.insertNode(document.createTextNode(text));
    field.el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText', data: text }));
    return norm(field.read()) === norm(expect);
  }
  F.replaceRange = replaceRange;
  F.selection = field => {
    if (field.ta) return [field.el.selectionStart, field.el.selectionEnd];
    const sel = getSelection();
    if (!sel.rangeCount || !field.el.contains(sel.anchorNode)) return null;
    const m = field.model || (field.read(), field.model);
    const pos = (node, off) => {
      // map a DOM point back to a text offset
      const r = document.createRange();
      r.selectNodeContents(field.el);
      try { r.setEnd(node, off); } catch { return 0; }
      // count using the model: find the segment for node
      for (const s of m.segs) if (s.node === node) return s.start + Math.min(off, s.node.data.length);
      const frag = r.cloneContents();
      const tmp = document.createElement('div'); tmp.appendChild(frag);
      return Math.min(m.text.length, ceModel(tmp).text.length);
    };
    const r = sel.getRangeAt(0);
    return [pos(r.startContainer, r.startOffset), pos(r.endContainer, r.endOffset)].sort((a, b) => a - b);
  };

  // ------------------------------------------------------------ painting
  let hits = []; // [{ field, sug, rects }]
  function rectsFor(field) {
    if (!field.sugs.length) return new Map();
    if (field.ta) return textareaRects(field, field.sugs);
    field.read();
    const out = new Map();
    for (const s of field.sugs) {
      const r = ceRange(field, s.start, s.end);
      if (!r) continue;
      out.set(s, [...r.getClientRects()].filter(x => x.width > 0.5 && x.height > 0));
    }
    return out;
  }
  function visibleBox(el) {
    // the field's box clipped by scrolling ancestors and the viewport
    let r = el.getBoundingClientRect();
    let box = { l: r.left, t: r.top, r: r.right, b: r.bottom };
    for (let p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      const cs = getComputedStyle(p);
      if (/(auto|scroll|hidden|clip)/.test(cs.overflow + cs.overflowX + cs.overflowY)) {
        const q = p.getBoundingClientRect();
        box = { l: Math.max(box.l, q.left), t: Math.max(box.t, q.top), r: Math.min(box.r, q.right), b: Math.min(box.b, q.bottom) };
      }
    }
    return { l: Math.max(box.l, 0), t: Math.max(box.t, 0), r: Math.min(box.r, innerWidth), b: Math.min(box.b, innerHeight) };
  }
  function paint() {
    const layer = RW.marks();
    for (const n of [...layer.children]) if (!n.classList.contains('mirror')) n.remove();
    hits = [];
    for (const f of F.list) {
      if (!f.el.isConnected) { f.destroy(); continue; }
      if (!f.sugs.length) continue;
      const box = visibleBox(f.el);
      if (box.r <= box.l || box.b <= box.t) continue;
      const map = rectsFor(f);
      for (const [s, rects] of map) {
        const vis = rects.filter(r => r.bottom > box.t && r.top < box.b && r.right > box.l && r.left < box.r);
        if (!vis.length) continue;
        hits.push({ field: f, sug: s, rects: vis });
        for (const r of vis) {
          const m = document.createElement('div');
          m.className = `mark ${kindOf(s)}${hot === s ? ' hot' : ''}`;
          const l = Math.max(r.left, box.l), w = Math.min(r.right, box.r) - l;
          if (w <= 0) continue;
          m.style.cssText = `left:${l}px;top:${Math.min(r.bottom - 1, box.b - 2)}px;width:${w}px`;
          layer.appendChild(m);
          if (hot === s) {
            const bg = document.createElement('div');
            bg.className = `markbg ${kindOf(s)}`;
            bg.style.cssText = `left:${l}px;top:${r.top}px;width:${w}px;height:${r.height}px`;
            layer.appendChild(bg);
          }
        }
      }
    }
    fab.update();
    panel.refresh();
  }
  F.paint = paint;
  const repaint = RW.raf(paint);
  addEventListener('scroll', repaint, { passive: true, capture: true });
  addEventListener('resize', repaint, { passive: true });

  // ------------------------------------------------------------ suggestion card
  let hot = null;
  const card = {
    el: null, sug: null, field: null, hideT: 0,
    show(field, s, rect) {
      clearTimeout(this.hideT);
      if (this.sug === s && this.el) return;
      this.close();
      const [label, kind] = CAT[s.type] || ['Suggestion', 'style'];
      const el = document.createElement('div');
      el.className = 'pop card';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', `${label} suggestion`);
      const repl = s.replacement ? RW.esc(s.replacement) : '<i>Remove</i>';
      el.innerHTML = `<p class="cat"><span class="dot ${kind}"></span>${RW.esc(label)}</p>
        <div class="fix"><del>${RW.esc(s.original.trim())}</del><button class="new" data-a="accept" title="Accept">${repl}</button></div>
        ${s.explanation ? `<p class="why">${RW.esc(s.explanation)}</p>` : ''}
        <div class="acts">
          <button class="btn primary small" data-a="accept">${RW.icon('check', 16)}Accept</button>
          <button class="btn ghost small" data-a="dismiss">Dismiss</button>
          ${s.type === 'spelling' ? `<button class="btn ghost small" data-a="dict" title="Never flag “${RW.esc(s.original.trim())}” again">${RW.icon('book', 16)}Add to dictionary</button>` : ''}
        </div>`;
      el.addEventListener('mousedown', e => e.preventDefault()); // keep the editor's focus and selection
      el.addEventListener('click', e => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (!a) return;
        if (a === 'accept') field.apply(s);
        else if (a === 'dismiss') { field.dismissed.add(dkey(s)); field.sugs = field.sugs.filter(x => x !== s); paint(); }
        else if (a === 'dict') {
          const w = s.original.trim();
          RW.send('addWord', { word: w }).catch(() => {});
          field.sugs = field.sugs.filter(x => !(x.type === 'spelling' && x.original.trim().toLowerCase() === w.toLowerCase()));
          paint();
          RW.toast(`“${w}” added to your dictionary`);
        }
        this.close();
      });
      el.addEventListener('mouseenter', () => clearTimeout(this.hideT));
      el.addEventListener('mouseleave', () => this.soonClose());
      RW.ui().appendChild(el);
      RW.place(el, rect, { gap: 4 });
      Object.assign(this, { el, sug: s, field });
      hot = s; paint();
      this.undismiss = RW.onDismiss(() => this.close());
    },
    soonClose() { clearTimeout(this.hideT); this.hideT = setTimeout(() => this.close(), 300); },
    close() {
      clearTimeout(this.hideT);
      this.el?.remove();
      this.el = this.sug = this.field = null;
      this.undismiss?.();
      if (hot) { hot = null; paint(); }
    },
  };

  function hitAt(x, y) {
    for (const h of hits) for (const r of h.rects) if (x >= r.left && x <= r.right && y >= r.top - 1 && y <= r.bottom + 2) return { ...h, rect: r };
    return null;
  }
  let hoverT;
  addEventListener('mousemove', e => {
    if (!hits.length) return;
    const h = hitAt(e.clientX, e.clientY);
    clearTimeout(hoverT);
    if (h) { if (card.sug !== h.sug) hoverT = setTimeout(() => card.show(h.field, h.sug, h.rect), 250); else clearTimeout(card.hideT); }
    else if (card.el && !RW.isOurs(e.target)) card.soonClose();
  }, { passive: true });
  addEventListener('click', e => {
    const h = hits.length && hitAt(e.clientX, e.clientY);
    if (h) card.show(h.field, h.sug, h.rect);
  }, true);

  // ------------------------------------------------------------ focus tracking
  let active = null; // the focused Field
  F.active = () => active;
  function focusIn(e) {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    const el = editableRoot(t?.nodeType === 1 ? t : t?.parentElement);
    if (!el || !eligible(el)) return;
    let f = F.fieldFor(el);
    if (!f) {
      f = new Field(el);
      if (RW.settings.checkEnabled && RW.siteOn()) {
        if (!F.warmed) { F.warmed = true; RW.send('warm').catch(() => {}); }
        f.run();
      }
    }
    active = f;
    fab.update();
  }
  addEventListener('focusin', focusIn, true);
  addEventListener('focusout', () => setTimeout(() => {
    const a = document.activeElement;
    if (active && !(active.el === a || active.el.contains(a)) && !panel.el) { active = null; fab.update(); }
  }, 150), true);
  RW.ready.then(() => { const a = document.activeElement; if (a) focusIn({ target: a }); });
  RW.onSettings(c => {
    if (c.checkEnabled || c.disabledSites || c.dialect || c.rules || c.styleSuggestions) for (const f of F.list) { f.sugs = []; f.run(); }
    if (c.showButton) fab.update();
  });

  // ------------------------------------------------------------ corner button
  const fab = {
    el: null,
    update() {
      const f = active;
      const show = f && f.el.isConnected && RW.settings.showButton !== false && RW.siteOn() && !offFields.has(f.el);
      if (!show) { this.el?.remove(); this.el = null; return; }
      if (!this.el) {
        this.el = document.createElement('button');
        this.el.className = 'fab';
        this.el.addEventListener('mousedown', e => e.preventDefault());
        this.el.addEventListener('click', () => panel.toggle(active));
        RW.ui().appendChild(this.el);
        RW.topLayer();
      }
      const fix = f.sugs.filter(s => kindOf(s) === 'fix').length, n = f.sugs.length;
      const st = !RW.settings.checkEnabled ? 'off' : f.state;
      this.el.className = 'fab' + (st === 'busy' ? ' busy' : '') + (n ? ` count${fix ? '' : ' style'}` : st === 'done' ? ' ok' : st === 'off' || st === 'error' ? ' off' : '');
      this.el.innerHTML = n ? String(n > 99 ? '99+' : n) : RW.icon(st === 'done' ? 'check' : 'logo', 16);
      const label = n ? `${n} suggestion${n > 1 ? 's' : ''}. Open ReWord` : st === 'error' ? (f.error || 'ReWord') : st === 'done' ? 'No suggestions. Open ReWord' : 'Open ReWord';
      this.el.title = label; this.el.setAttribute('aria-label', label);
      const r = f.el.getBoundingClientRect(), box = visibleBox(f.el);
      const size = 26, pad = r.height > 60 ? 8 : Math.max(2, (r.height - size) / 2);
      let x = r.right - size - pad, y = r.bottom - size - pad;
      if (box.r <= box.l || box.b <= box.t || y < box.t - size || y > box.b) { this.el.hidden = true; return; }
      this.el.hidden = false;
      this.el.style.left = `${Math.round(Math.min(x, box.r - size - 2))}px`;
      this.el.style.top = `${Math.round(Math.min(y, box.b - size - 2))}px`;
    },
  };

  // ------------------------------------------------------------ panel
  const STYLES = { improve: 'Improve it', fix: 'Fix mistakes', shorten: 'Shorten it', expand: 'Expand it', formal: 'More formal', casual: 'More casual', friendly: 'Friendlier', confident: 'More confident', simplify: 'Simplify', fluent: 'Sound fluent', human: 'Sound more human', bullets: 'Make a list' };
  const panel = {
    el: null, field: null, job: null, toneFor: '',
    toggle(f) { if (this.el) this.close(); else if (f) this.open(f); },
    open(f, then) {
      this.close();
      this.field = f;
      // remember where the caret/selection was, for "Insert" and "rewrite selection"
      this.sel = F.selection(f);
      const el = this.el = document.createElement('div');
      el.className = 'pop panel';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', 'ReWord');
      el.innerHTML = `<div class="ph"><h2>${RW.icon('logo', 18)}ReWord <span class="n"></span></h2>
          <button class="ib" data-a="menu" title="More options" aria-label="More options">${RW.icon('more')}</button>
          <button class="ib" data-a="close" title="Close" aria-label="Close">${RW.icon('x')}</button></div>
        <div class="pb">
          <div class="sec" id="setup" hidden></div>
          <div class="sec" id="sugs"></div>
          <div class="sec"><h3><span id="rwTitle">Rewrite</span></h3><div class="chips" id="styles">${Object.entries(STYLES).map(([k, v]) => `<button class="chip" data-style="${k}">${v}</button>`).join('')}</div></div>
          <div class="sec"><div class="ask">${RW.icon('sparkle', 18)}<input id="ask" placeholder="Ask ReWord to write or change something…" aria-label="Ask ReWord to write" autocomplete="off"><button class="ib" data-a="ask" title="Write" aria-label="Write">${RW.icon('send')}</button></div></div>
          <div class="sec"><div class="chips">
            <button class="chip" data-a="translate">${RW.icon('translate', 16)}Translate to</button><select class="sel" id="to" aria-label="Translate to">${RW.langOptions(RW.settings.targetLang)}</select>
            <button class="chip" data-a="feedback">${RW.icon('eye', 16)}How will this read?</button>
          </div></div>
          <div id="result"></div>
          <div class="sec" id="tone"></div>
        </div>`;
      el.addEventListener('mousedown', e => { if (!e.target.closest('input, select')) e.preventDefault(); });
      el.addEventListener('click', e => this.click(e));
      el.querySelector('#ask').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this.ask(); } });
      RW.ui().appendChild(el);
      RW.topLayer();
      this.place();
      // sections fill in after opening: keep the whole panel on screen as it grows
      this.ro = new ResizeObserver(() => this.place());
      this.ro.observe(el);
      this.undismiss = RW.onDismiss(() => this.close());
      this.refresh();
      this.tone();
      then?.();
    },
    // Beside the field when there's room (so the text stays visible), otherwise below or
    // above it, otherwise next to the button.
    place() {
      if (!this.el) return;
      const f = this.field.el.getBoundingClientRect();
      const w = this.el.offsetWidth, h = this.el.offsetHeight, gap = 12;
      const top = Math.max(8, Math.min(f.top, innerHeight - h - 8));
      let x = null, y = top;
      if (innerWidth - f.right - gap >= w + 8) x = f.right + gap;
      else if (f.left - gap >= w + 8) x = f.left - gap - w;
      else if (innerHeight - f.bottom - gap >= h + 8) { x = Math.min(f.right - w, innerWidth - w - 8); y = f.bottom + gap; }
      else if (f.top - gap >= h + 8) { x = Math.min(f.right - w, innerWidth - w - 8); y = f.top - gap - h; }
      if (x == null) { RW.place(this.el, (fab.el && !fab.el.hidden ? fab.el : this.field.el).getBoundingClientRect(), { align: 'end', gap: 8 }); return; }
      this.el.style.left = `${Math.round(Math.max(8, x))}px`; this.el.style.top = `${Math.round(y)}px`;
    },
    close() {
      this.job?.cancel();
      this.job = null;
      this.ro?.disconnect();
      this.el?.remove();
      this.el = null;
      this.undismiss?.();
      this.menuEl?.remove();
    },
    target() {
      // the selection inside the field if there is one, otherwise all of its text
      const f = this.field, text = f.read();
      const [a, b] = this.sel || [0, 0];
      if (b > a && text.slice(a, b).trim()) return { start: a, end: b, text: text.slice(a, b), part: true };
      return { start: 0, end: text.length, text, part: false };
    },
    refresh() {
      if (!this.el) return;
      const f = this.field;
      const n = f.sugs.length;
      this.el.querySelector('.n').textContent = n ? `${n} suggestion${n > 1 ? 's' : ''}` : '';
      const box = this.el.querySelector('#sugs');
      const setup = this.el.querySelector('#setup');
      if (f.state === 'error' && f.error) {
        setup.hidden = false;
        setup.innerHTML = `<p class="muted">${RW.esc(f.error)}</p><button class="btn small" data-a="setup">Open ReWord settings</button>`;
      } else setup.hidden = true;
      const t = this.target();
      this.el.querySelector('#rwTitle').textContent = t.part ? 'Rewrite the selection' : 'Rewrite';
      if (!n) {
        box.innerHTML = f.state === 'busy' ? '<p class="empty muted">Checking…</p>'
          : f.state === 'done' && f.text.trim() ? `<p class="empty">${RW.icon('check', 18)}No mistakes found.</p>`
          : !RW.settings.checkEnabled ? '<p class="empty muted">Checking as you type is off.</p>' : '';
        return;
      }
      box.innerHTML = `<h3>Suggestions<button class="btn small tonal" data-a="all">Accept all</button></h3>` +
        f.sugs.map((s, i) => {
          const [label, kind] = CAT[s.type] || ['Suggestion', 'style'];
          return `<div class="sug" data-i="${i}" title="Click to accept"><span class="dot ${kind}"></span><span class="t"><del>${RW.esc(s.original.trim())}</del> → <b>${s.replacement ? RW.esc(s.replacement) : '<i>remove</i>'}</b><small>${RW.esc(label)}${s.explanation && kind === 'style' ? ' · ' + RW.esc(s.explanation) : ''}</small></span></div>`;
        }).join('');
    },
    click(e) {
      const t = e.target.closest('[data-a], [data-style], .sug');
      if (!t) return;
      const f = this.field;
      if (t.classList.contains('sug')) { const s = f.sugs[+t.dataset.i]; if (s) f.apply(s); return; }
      if (t.dataset.style) return this.rewrite(t.dataset.style);
      switch (t.dataset.a) {
        case 'close': return this.close();
        case 'menu': return this.menu(t);
        case 'all': return (async () => {
          // last to first so earlier offsets stay valid
          let failed = 0;
          for (const s of [...f.sugs].sort((a, b) => b.start - a.start)) {
            const now = f.read();
            if (now.slice(s.start, s.end) !== s.original) continue;
            if (await replaceRange(f, s.start, s.end, s.replacement)) f.dismissed.add(dkey(s)); else failed++;
          }
          if (failed) RW.toast(failed === 1 ? 'One change didn’t apply in this editor.' : `${failed} changes didn’t apply in this editor.`);
          f.changed();
        })();
        case 'ask': return this.ask();
        case 'translate': return this.translate();
        case 'feedback': return this.feedback();
        case 'setup': return RW.send('openOptions', { hash: 'model' });
      }
    },
    menu(btn) {
      this.menuEl?.remove();
      const m = this.menuEl = document.createElement('div');
      m.className = 'menu';
      m.innerHTML = `<button data-m="field">${RW.icon('power')}Turn off in this field</button>
        <button data-m="site">${RW.icon('power')}Turn off on ${RW.esc(RW.host || 'this site')}</button>
        <div class="sep"></div><button data-m="settings">${RW.icon('settings')}Settings</button>`;
      m.addEventListener('mousedown', e => e.preventDefault());
      m.addEventListener('click', e => {
        const k = e.target.closest('[data-m]')?.dataset.m;
        m.remove();
        if (k === 'field') { offFields.add(this.field.el); this.field.sugs = []; this.close(); paint(); RW.toast('ReWord is off in this field until you reload the page.'); }
        else if (k === 'site') { RW.send('setSite', { host: RW.host, on: false }); this.close(); RW.toast(`ReWord is off on ${RW.host}. Turn it back on from the toolbar button.`); }
        else if (k === 'settings') RW.send('openOptions', {});
      });
      RW.ui().appendChild(m);
      RW.place(m, btn.getBoundingClientRect(), { align: 'end' });
    },
    // Show a streaming answer with actions.
    result({ title, run, replace, insert }) {
      this.job?.cancel();
      const box = this.el.querySelector('#result');
      box.className = 'result';
      box.innerHTML = `<h3 class="muted small" style="margin:0 0 6px">${RW.esc(title)}</h3><div class="out wait" aria-live="polite">Writing…</div><div class="acts" hidden>
        ${replace ? '<button class="btn primary small" data-r="replace">Replace</button>' : ''}${insert ? '<button class="btn primary small" data-r="insert">Insert</button>' : ''}
        <button class="btn small ghost" data-r="copy">${RW.icon('copy', 16)}Copy</button><button class="btn small ghost" data-r="again">${RW.icon('retry', 16)}Try again</button>
        <button class="btn small ghost" data-r="discard">Discard</button></div>`;
      const out = box.querySelector('.out'), acts = box.querySelector('.acts');
      let text = '';
      const go = () => {
        out.className = 'out wait'; out.textContent = 'Writing…'; acts.hidden = true;
        this.job = run(chunk => { out.className = 'out'; out.textContent = chunk; });
        this.job.promise.then(r => { text = r; out.className = 'out'; out.textContent = r; acts.hidden = false; },
          e => { const m = RW.friendlyError(e); if (m) { out.className = 'out wait'; out.textContent = m; acts.hidden = false; } });
      };
      box.onclick = e => {
        const a = e.target.closest('[data-r]')?.dataset.r;
        if (!a) return;
        if (a === 'replace' && text) { replace(text); box.className = ''; box.innerHTML = ''; }
        else if (a === 'insert' && text) { insert(text); box.className = ''; box.innerHTML = ''; }
        else if (a === 'copy') navigator.clipboard.writeText(text).then(() => RW.toast('Copied'));
        else if (a === 'again') go();
        else if (a === 'discard') { this.job?.cancel(); box.className = ''; box.innerHTML = ''; }
      };
      go();
    },
    rewrite(style, custom) {
      const t = this.target();
      if (!t.text.trim()) { RW.toast('Write something first, or ask ReWord to write it.'); return; }
      const f = this.field;
      this.result({
        title: custom ? custom : STYLES[style],
        run: cb => RW.stream('rewrite', { text: t.text, style, custom }, cb),
        replace: async txt => { if (f.read().slice(t.start, t.end) === t.text) await replaceRange(f, t.start, t.end, txt); else RW.toast('The text changed. Copy the suggestion instead.'); f.changed(); },
      });
    },
    ask() {
      const input = this.el.querySelector('#ask');
      const q = input.value.trim();
      if (!q) { input.focus(); return; }
      const f = this.field, t = this.target();
      const context = f.read().trim() ? f.read().slice(0, 4000) : '';
      // with text selected, the request is applied to that text
      if (t.part) return this.rewrite(null, q);
      const [a, b] = this.sel || [f.read().length, f.read().length];
      this.result({
        title: q,
        run: cb => RW.stream('write', { instruction: q, context }, cb),
        insert: async txt => { await replaceRange(f, a, b, (a > 0 && !/\s$/.test(f.read().slice(0, a)) ? ' ' : '') + txt); f.changed(); },
        replace: context ? (async txt => { await replaceRange(f, 0, f.read().length, txt); f.changed(); }) : null,
      });
    },
    translate() {
      const t = this.target();
      if (!t.text.trim()) return;
      const to = this.el.querySelector('#to').value;
      const f = this.field;
      this.result({
        title: `Translate to ${RW.langName(to)}`,
        run: () => {
          let cancelled = false;
          const promise = RW.send('translate', { texts: [t.text], to }).then(r => { if (cancelled) throw new DOMException('Cancelled', 'AbortError'); return r.translations[0]; });
          return { promise, cancel: () => { cancelled = true; } };
        },
        replace: async txt => { if (f.read().slice(t.start, t.end) === t.text) await replaceRange(f, t.start, t.end, txt); f.changed(); },
      });
    },
    feedback() {
      const t = this.target();
      if (!t.text.trim()) return;
      this.result({ title: 'How it will read', run: cb => RW.stream('feedback', { text: t.text }, cb) });
    },
    async tone() {
      const f = this.field, text = f.read();
      const box = this.el.querySelector('#tone');
      if (text.trim().split(/\s+/).length < 8) { box.innerHTML = ''; return; }
      box.innerHTML = '<h3>Tone</h3><p class="muted small">Reading your tone…</p>';
      try {
        const r = await RW.send('tone', { text });
        if (!this.el || this.field !== f) return;
        box.innerHTML = `<h3>Tone</h3><div class="tone">${r.tones.map(t => `<span class="tag">${RW.esc(t[0].toUpperCase() + t.slice(1))}</span>`).join('')}</div>${r.advice ? `<p class="muted small" style="margin:6px 0 0">${RW.esc(r.advice)}</p>` : ''}`;
      } catch { box.innerHTML = ''; }
    },
  };
  F.panel = panel;
  addEventListener('resize', () => panel.place(), { passive: true });

  // Context menu → "Rewrite with ReWord › style"
  RW.handlers.rewriteSelection = ({ style }) => {
    const el = editableRoot(document.activeElement);
    if (!el) return;
    const f = F.fieldFor(el) || new Field(el);
    active = f; fab.update();
    panel.open(f, () => panel.rewrite(style));
  };

  // Test hook (the test harness reads state through the DOM of our shadow root).
  F.debug = () => [...F.list].map(f => ({ id: f.id, state: f.state, text: f.text, sugs: f.sugs.map(s => ({ ...s })) }));
})();
