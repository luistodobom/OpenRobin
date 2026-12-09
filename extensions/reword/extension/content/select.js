// Selection bubble. Selecting text shows a small ReWord button next to the selection
// (nothing more, so it never gets in the way); clicking it opens a sheet with
// Translate · Explain · Define (one word) for page text, or the rewrite styles for text in a
// field. Also reached from the right-click menu and Alt+Shift+R.
(() => {
  const RW = globalThis.RW;
  if (!RW || RW.select) return;
  const S = RW.select = {};

  let bub = null, sheet = null, job = null, undismiss = null;
  const close = () => { bub?.remove(); bub = null; sheet?.remove(); sheet = null; job?.cancel(); job = null; undismiss?.(); undismiss = null; };

  function selectionInfo() {
    const a = document.activeElement;
    // text selected inside a textarea/input
    if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && /^(text|search|)$/i.test(a.type)))) {
      const t = a.value.slice(a.selectionStart, a.selectionEnd);
      if (!t.trim()) return null;
      return { text: t, rect: a.getBoundingClientRect(), editable: a.tagName === 'TEXTAREA' ? a : null, input: a };
    }
    const sel = getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const text = sel.toString();
    if (!text.trim()) return null;
    const r = sel.getRangeAt(0);
    if (RW.isOurs(r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement)) return null;
    const rects = [...r.getClientRects()].filter(x => x.width > 0);
    const rect = rects[rects.length - 1] || r.getBoundingClientRect();
    const node = r.commonAncestorContainer.nodeType === 1 ? r.commonAncestorContainer : r.commonAncestorContainer.parentElement;
    const editable = node?.isContentEditable ? node : null;
    // the sentence around a single word, for definitions
    let sentence = '';
    const block = node?.closest?.('p, li, td, h1, h2, h3, h4, dd, blockquote, div') || node;
    if (block) {
      const all = block.textContent || '';
      const i = all.indexOf(text);
      if (i >= 0) {
        const s = all.lastIndexOf('.', i) + 1, e = all.indexOf('.', i + text.length);
        sentence = all.slice(s, e < 0 ? undefined : e + 1).trim().slice(0, 400);
      }
    }
    return { text, rect, editable, range: r.cloneRange(), sentence };
  }

  function showBubble(info) {
    close();
    bub = document.createElement('div');
    bub.className = 'bub';
    bub.innerHTML = `<button class="lbl" data-a="${info.editable ? 'rewrite' : 'translate'}" title="${info.editable ? 'Rewrite with ReWord' : 'Translate with ReWord'}">${RW.icon(info.editable ? 'sparkle' : 'translate', 16)}${info.editable ? 'Rewrite' : 'Translate'}</button>`;
    bub.addEventListener('mousedown', e => e.preventDefault());
    bub.addEventListener('click', e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a) openSheet(info, a); });
    RW.ui().appendChild(bub);
    RW.topLayer();
    const r = info.rect;
    RW.place(bub, new DOMRect(r.right - 40, r.top, 40, r.height), { prefer: 'above', gap: 6 });
    undismiss = RW.onDismiss(close);
  }

  const word = t => /^[\p{L}\p{M}'’-]{2,40}$/u.test(t.trim());
  function openSheet(info, tab) {
    bub?.remove(); bub = null;
    sheet?.remove();
    job?.cancel();
    sheet = document.createElement('div');
    sheet.className = 'pop sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-label', 'ReWord');
    const tabs = info.editable
      ? [['rewrite', 'Rewrite'], ['translate', 'Translate']]
      : [['translate', 'Translate'], ['explain', 'Explain'], ...(word(info.text) ? [['define', 'Define']] : [])];
    sheet.innerHTML = `<div class="tabs">${tabs.map(([k, v]) => `<button class="tab" data-t="${k}">${v}</button>`).join('')}<span style="flex:1"></span>
      <button class="ib" data-a="close" title="Close" aria-label="Close">${RW.icon('x', 18)}</button></div><div class="body"></div>`;
    sheet.addEventListener('mousedown', e => { if (!e.target.closest('select, input')) e.preventDefault(); });
    sheet.addEventListener('click', e => {
      const t = e.target.closest('[data-t]')?.dataset.t;
      if (t) return render(info, t);
      if (e.target.closest('[data-a="close"]')) close();
    });
    RW.ui().appendChild(sheet);
    RW.topLayer();
    undismiss?.();
    undismiss = RW.onDismiss(close);
    render(info, tab);
  }

  function placeSheet(info) { if (sheet) RW.place(sheet, info.rect, { gap: 8 }); }

  function render(info, tab) {
    job?.cancel(); job = null;
    for (const b of sheet.querySelectorAll('.tab')) b.classList.toggle('on', b.dataset.t === tab);
    const body = sheet.querySelector('.body');
    const actions = (extra = '') => `<div class="acts" style="margin-top:10px">${extra}<button class="btn small ghost" data-x="copy">${RW.icon('copy', 16)}Copy</button></div>`;
    const wire = getText => body.querySelector('[data-x="copy"]')?.addEventListener('click', () => navigator.clipboard.writeText(getText()).then(() => RW.toast('Copied')));
    const fail = e => { const m = RW.friendlyError(e); if (m) body.querySelector('.out').outerHTML = `<p class="muted">${RW.esc(m)}</p>`; placeSheet(info); };

    if (tab === 'translate') {
      const to = RW.settings.targetLang;
      body.innerHTML = `<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><span class="muted small" id="from"></span><span class="muted small">→</span>
        <select class="sel" id="to" aria-label="Translate to">${RW.langOptions(to)}</select></div><div class="out muted">Translating…</div>${info.editable ? '' : ''}`;
      placeSheet(info);
      const run = async () => {
        const target = body.querySelector('#to').value;
        const out = body.querySelector('.out');
        out.className = 'out muted'; out.textContent = 'Translating…';
        try {
          const r = await RW.send('translate', { texts: [info.text], to: target });
          if (!sheet) return;
          body.querySelector('#from').textContent = r.from ? RW.langName(r.from) : '';
          out.className = 'out'; out.textContent = r.translations[0];
          out.dir = RW.RTL.has(target) ? 'rtl' : 'auto';
          body.querySelector('.acts')?.remove();
          out.insertAdjacentHTML('afterend', actions(info.editable ? '<button class="btn small primary" data-x="replace">Replace</button>' : ''));
          wire(() => out.textContent);
          body.querySelector('[data-x="replace"]')?.addEventListener('click', () => { replace(info, out.textContent); close(); });
          placeSheet(info);
        } catch (e) { fail(e); }
      };
      body.querySelector('#to').addEventListener('change', run);
      run();
    } else if (tab === 'explain') {
      body.innerHTML = '<div class="out muted">Thinking…</div>';
      placeSheet(info);
      const out = body.querySelector('.out');
      job = RW.stream('explain', { text: info.text }, t => { out.className = 'out'; out.textContent = t; placeSheet(info); });
      job.promise.then(t => { out.className = 'out'; out.textContent = t; out.insertAdjacentHTML('afterend', actions()); wire(() => out.textContent); placeSheet(info); }, fail);
    } else if (tab === 'define') {
      body.innerHTML = '<div class="out muted">Looking it up…</div>';
      placeSheet(info);
      RW.send('define', { word: info.text.trim(), sentence: info.sentence }).then(d => {
        if (!sheet) return;
        body.innerHTML = `<div class="def"><b style="font-size:15px">${RW.esc(d.word)}</b> <span class="pos">${RW.esc(d.partOfSpeech)}</span>
          <p style="margin:6px 0 0">${RW.esc(d.definition)}</p>${d.synonyms.length ? `<div class="syn">${d.synonyms.map(s => `<span class="tag">${RW.esc(s)}</span>`).join('')}</div>` : ''}</div>`;
        placeSheet(info);
      }, fail);
    } else if (tab === 'rewrite') {
      const STY = { improve: 'Improve it', fix: 'Fix mistakes', shorten: 'Shorten it', formal: 'More formal', casual: 'More casual', friendly: 'Friendlier', confident: 'More confident', simplify: 'Simplify', fluent: 'Sound fluent', human: 'Sound more human', expand: 'Expand it' };
      body.innerHTML = `<div class="chips">${Object.entries(STY).map(([k, v]) => `<button class="chip" data-s="${k}">${v}</button>`).join('')}</div><div id="rr"></div>`;
      placeSheet(info);
      body.querySelector('.chips').addEventListener('click', e => {
        const st = e.target.closest('[data-s]')?.dataset.s;
        if (!st) return;
        for (const c of body.querySelectorAll('.chip')) c.classList.toggle('on', c.dataset.s === st);
        const rr = body.querySelector('#rr');
        rr.innerHTML = '<div class="result"><div class="out wait">Writing…</div></div>';
        placeSheet(info);
        const out = rr.querySelector('.out');
        job?.cancel();
        job = RW.stream('rewrite', { text: info.text, style: st }, t => { out.className = 'out'; out.textContent = t; });
        job.promise.then(t => {
          out.className = 'out'; out.textContent = t;
          out.insertAdjacentHTML('afterend', actions('<button class="btn small primary" data-x="replace">Replace</button>'));
          wire(() => out.textContent);
          rr.querySelector('[data-x="replace"]').addEventListener('click', () => { replace(info, out.textContent); close(); });
          placeSheet(info);
        }, e => { const m = RW.friendlyError(e); if (m) out.textContent = m; });
      });
      const auto = info.autoStyle && body.querySelector(`[data-s="${info.autoStyle}"]`);
      auto?.click();
    }
  }

  // Put text in place of the selection (in a field).
  function replace(info, text) {
    if (info.input) {
      const el = info.input;
      el.focus();
      if (!document.execCommand('insertText', false, text)) { el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new Event('input', { bubbles: true })); }
      return;
    }
    const sel = getSelection();
    info.editable.focus?.({ preventScroll: true });
    sel.removeAllRanges(); sel.addRange(info.range);
    if (!document.execCommand('insertText', false, text)) { info.range.deleteContents(); info.range.insertNode(document.createTextNode(text)); }
  }

  // Show the bubble after a mouse selection settles.
  addEventListener('mouseup', e => {
    if (RW.isOurs(e.target) || e.button !== 0) return;
    setTimeout(() => {
      if (RW.settings.selectionBubble === false || !RW.siteOn() && document.activeElement?.isContentEditable) return;
      const info = selectionInfo();
      if (!info || info.text.length > 5000) return;
      if (sheet) return;
      showBubble(info);
    }, 10);
  }, true);
  document.addEventListener('selectionchange', RW.debounce(() => {
    if (!bub) return;
    const sel = getSelection();
    const a = document.activeElement;
    const inField = a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.selectionStart !== a.selectionEnd;
    if ((!sel || sel.isCollapsed) && !inField) { bub?.remove(); bub = null; }
  }, 100));

  // From the right-click menu or the keyboard shortcut.
  RW.handlers.bubble = ({ action }) => {
    const info = selectionInfo();
    if (!info) {
      if (action === 'auto' && window === top) RW.toast('Select some text first, then press the shortcut again.');
      return;
    }
    openSheet(info, action === 'auto' ? (info.editable ? 'rewrite' : 'translate') : action);
  };
  S.close = close;
})();
