// Bilingual subtitles. When a video shows captions in another language, ReWord adds the
// translation under each line:
//   • YouTube draws captions itself (.ytp-caption-segment): a translated line is added under
//     the caption window and removed with it.
//   • Any other <video> with text tracks: ReWord adds its own track with translated cues, so
//     the browser draws both lines natively.
// Off with the "Bilingual subtitles" setting. Translations are cached per line.
(() => {
  const RW = globalThis.RW;
  if (!RW || RW.subs) return;
  const S = RW.subs = {};
  const cache = new Map();
  const pending = new Map();

  async function tr(text) {
    const to = RW.settings.targetLang;
    const k = `${to}\u0001${text}`;
    if (cache.has(k)) return cache.get(k);
    if (pending.has(k)) return pending.get(k);
    const p = RW.send('translate', { texts: [text], to, priority: 2 }).then(r => {
      const out = r.from && r.from.split('-')[0] === to.split('-')[0] ? null : r.translations[0];
      if (cache.size > 2000) cache.clear();
      cache.set(k, out);
      pending.delete(k);
      return out;
    }, () => { pending.delete(k); return null; });
    pending.set(k, p);
    return p;
  }

  // ------------------------------------------------------------ YouTube
  function youtube() {
    let lastText = '';
    const tick = async () => {
      if (!RW.settings.subtitles) return;
      const win = document.querySelector('.ytp-caption-window-container .caption-window');
      if (!win) return;
      const segs = [...win.querySelectorAll('.ytp-caption-segment')].filter(s => !s.closest('.reword-sub'));
      const text = segs.map(s => s.textContent).join(' ').replace(/\s+/g, ' ').trim();
      if (!text || text === lastText) return;
      lastText = text;
      const t = await tr(text);
      if (!t || lastText !== text) return;
      let line = win.querySelector('.reword-sub');
      if (!line) {
        line = document.createElement('span');
        line.className = 'reword-sub caption-visual-line';
        line.setAttribute('data-reword-tr', '');
        line.style.cssText = 'display:block';
        const inner = document.createElement('span');
        inner.className = 'ytp-caption-segment';
        // copy the caption style YouTube applied (size, colours, background)
        const ref = segs[0];
        if (ref) inner.style.cssText = ref.style.cssText;
        line.appendChild(inner);
        win.querySelector('.captions-text')?.appendChild(line);
      }
      line.firstChild.textContent = t;
      line.firstChild.dir = RW.RTL.has(RW.settings.targetLang) ? 'rtl' : 'auto';
    };
    const mo = new MutationObserver(() => tick());
    const attach = () => {
      const c = document.querySelector('.ytp-caption-window-container');
      if (c) { mo.disconnect(); mo.observe(c, { childList: true, subtree: true, characterData: true }); }
    };
    attach();
    setInterval(attach, 3000);
  }

  // ------------------------------------------------------------ any <video> with text tracks
  const done = new WeakSet();
  function track(video) {
    if (done.has(video)) return;
    done.add(video);
    let ours = null;
    const onCue = async e => {
      if (!RW.settings.subtitles) return;
      const src = e.target;
      if (src === ours || src.mode !== 'showing') return;
      for (const cue of [...(src.activeCues || [])]) {
        if (cue.__rw) continue;
        cue.__rw = true;
        const text = (cue.text || '').replace(/<[^>]+>/g, '').trim();
        if (!text) continue;
        const t = await tr(text);
        if (!t) continue;
        if (!ours) { ours = video.addTextTrack('subtitles', 'ReWord', RW.settings.targetLang); ours.mode = 'showing'; }
        const c = new VTTCue(cue.startTime, cue.endTime, t);
        c.line = -1; // bottom, under the original line
        if (cue.line === 'auto') cue.line = -2; // the original moves up one line to make room
        ours.addCue(c);
      }
    };
    const hook = t => { if (t.kind === 'subtitles' || t.kind === 'captions') t.addEventListener('cuechange', onCue); };
    [...video.textTracks].forEach(hook);
    video.textTracks.addEventListener?.('addtrack', e => hook(e.track));
  }

  S.start = () => {
    if (/(^|\.)youtube\.com$/.test(location.hostname)) youtube();
    const scan = () => document.querySelectorAll('video').forEach(v => v.textTracks?.length && track(v));
    scan();
    document.addEventListener('play', e => { if (e.target.tagName === 'VIDEO') track(e.target); }, true);
  };
  RW.ready.then(() => { if (RW.settings.subtitles !== false) S.start(); });
})();
