// Background: the toolbar button and keyboard shortcut.
//   • On a Google Doc or Slides tab: open the replay page next to it. The click (or shortcut)
//     grants activeTab for that tab, which lets the replay page read its revision log.
//   • Anywhere else: open the library of documents analysed before.
import { initThemeIcon } from './lib/theme-icon.js';

initThemeIcon(); // toolbar icon colour from the 'toolbarIcon' setting (black by default)

const DOC_RE = /^https:\/\/docs\.google\.com\/(document|presentation)\/(u\/\d+\/)?d\/[\w-]+/;

export function replayUrlFor(tab) {
  return chrome.runtime.getURL(`pages/replay.html?tab=${tab.id}`);
}

async function retry(fn, tries = 4) {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      // "Tabs cannot be edited right now (user may be dragging a tab)."
      if (i >= tries || !/cannot be edited|dragging/i.test(String(e?.message))) throw e;
      await new Promise(r => setTimeout(r, 150 * (i + 1)));
    }
  }
}

export async function open(tab) {
  const isDoc = DOC_RE.test(tab?.url || '');
  const url = isDoc ? replayUrlFor(tab) : chrome.runtime.getURL('pages/library.html');
  const props = { url, active: true };
  if (tab) { props.index = tab.index + 1; props.windowId = tab.windowId; if (isDoc) props.openerTabId = tab.id; }
  return retry(() => chrome.tabs.create(props).catch(e => {
    // openerTabId can be refused (e.g. across private/normal windows); open without it.
    if (props.openerTabId && !/cannot be edited|dragging/i.test(String(e?.message))) { delete props.openerTabId; return chrome.tabs.create(props); }
    throw e;
  }));
}
globalThis.rdOpen = open; // used by the tests (headless can't click the toolbar)

chrome.action.onClicked.addListener(tab => { open(tab); });

chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd !== 'replay-doc') return;
  if (!tab) [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  open(tab);
});
