// Chrome only: the service worker can't play audio, so it asks this offscreen document to.
import { chime } from '../lib/chime.js';
chrome.runtime.onMessage.addListener((msg, _s, reply) => {
  if (msg?.offscreen !== 'chime') return;
  chime().finally(() => reply(true));
  return true;
});
