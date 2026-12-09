// Central definition of user settings and their defaults (chrome.storage.sync).
import { CAN_NOTIFY } from './platform.js';

export const DEFAULTS = {
  // Updates
  interval: 10,            // minutes between feed checks (1 … 180)
  keepPerFeed: 200,        // posts kept per feed (0 = all); starred posts are always kept
  autoReadDays: 0,         // mark posts older than N days as read (0 = never)
  dedupe: true,            // hide a post already stored from another feed (same link or title)

  // Notifications & badge
  badge: true,             // unread count on the toolbar button
  notify: false,           // notify for new posts in every feed (per-feed switch otherwise)
  sound: false,            // play a short chime with notifications
  indicator: false,        // show "+" on the toolbar button on sites that have a feed (needs all-sites access)
  toolbarIcon: 'black',    // black | white

  // Reading
  openIn: 'background',    // background | foreground | reader  (what clicking a post in the popup does)
  density: 'comfortable',  // comfortable | compact
  images: true,            // load images in posts (tracking pixels are always removed)
  popupShows: 'unread',    // unread | all
  sort: 'newest',          // newest | oldest
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  const s = { ...DEFAULTS, ...stored };
  if (!CAN_NOTIFY) { s.notify = false; s.sound = false; }
  return s;
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}
