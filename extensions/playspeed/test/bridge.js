// Test-only content script (added by test/lib.mjs, never shipped): lets Playwright call the
// agent's test hooks, which live in the content script's isolated world.
globalThis.psTestBridge = true;
addEventListener('message', async e => {
  const m = e.data;
  if (!m || !m.psTest || e.source !== window) return;
  let r, err;
  try { r = await globalThis.psAgent[m.fn](...(m.args || [])); } catch (x) { err = String(x); }
  window.postMessage({ psTestReply: m.psTest, r: JSON.parse(JSON.stringify(r ?? null)), err }, '*');
});
