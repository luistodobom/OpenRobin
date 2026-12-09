// Chrome's offscreen document: does the DOM work of the background (service workers have no
// <img>, <canvas> or blob URLs). It only gets chrome.runtime, so everything comes in the message.
import { runTask } from './offscreen-tasks.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.target !== 'offscreen') return;
  runTask(msg).then(sendResponse, e => sendResponse({ error: String(e.message || e) }));
  return true;
});
