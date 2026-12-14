// Runs in the page's own JavaScript world, injected only on sites whose players must be driven
// through their own API (see SEEK_SITES in agent.js and background.js):
//   • Netflix errors out when a video element's currentTime is changed directly.
//   • YouTube puts the element back where its player thinks it should be.
// agent.js sends the target time (milliseconds) as a DOM event; nothing is read or sent back.
(() => {
  if (window.__watchsyncSeek) return;
  window.__watchsyncSeek = true;
  const host = location.hostname;
  window.addEventListener('watchsync-seek', e => {
    const ms = Number(e.detail);
    if (!Number.isFinite(ms) || ms < 0) return;
    try {
      if (/(^|\.)netflix\.com$/.test(host)) {
        const vp = window.netflix.appContext.state.playerApp.getAPI().videoPlayer;
        const ids = vp.getAllPlayerSessionIds();
        vp.getVideoPlayerBySessionId(ids.find(s => s.startsWith('watch')) || ids[0]).seek(ms);
        return;
      }
      if (/(^|\.)youtube\.com$/.test(host)) {
        const p = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
        if (p?.seekTo) { p.seekTo(ms / 1000, true); return; }
      }
    } catch {}
    const v = document.querySelector('video');
    if (v) v.currentTime = ms / 1000;
  });
})();
