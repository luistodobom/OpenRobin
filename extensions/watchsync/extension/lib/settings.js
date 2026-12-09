// Central definition of user settings and their defaults (synced with the browser profile).
import { DEFAULT_RELAYS } from './nostr.js';

export const AVATARS = ['🦊', '🐼', '🐯', '🐸', '🐙', '🦉', '🐧', '🦁', '🐨', '🐵', '🦄', '🐳', '🦖', '🐝', '🦜', '🐢'];
export const COLORS = ['#0b57d0', '#b3261e', '#146c2e', '#8e24aa', '#e8710a', '#00838f', '#c2185b', '#5d4037'];
const ANIMALS = { '🦊': 'Fox', '🐼': 'Panda', '🐯': 'Tiger', '🐸': 'Frog', '🐙': 'Octopus', '🦉': 'Owl', '🐧': 'Penguin', '🦁': 'Lion', '🐨': 'Koala', '🐵': 'Monkey', '🦄': 'Unicorn', '🐳': 'Whale', '🦖': 'Dino', '🐝': 'Bee', '🦜': 'Parrot', '🐢': 'Turtle' };
export const animalName = a => ANIMALS[a] || 'Guest';

export const DEFAULTS = {
  // You
  name: '',               // empty = pick one on first use (stored once picked)
  avatar: '',
  color: '',
  // Behaviour
  openSidebar: true,      // show the chat sidebar when a party starts
  followHost: true,       // go to the next episode / video when the host does
  showReactions: true,    // floating emoji over the video
  chatToasts: true,       // show new messages over the video when the sidebar is hidden or in fullscreen
  sound: false,           // a soft sound for new messages while the sidebar is hidden
  // Host defaults for new parties (the host can change them in the party)
  hostOnly: false,        // only the host controls playback
  waitForAll: true,       // pause for everyone while someone is buffering
  allowReactions: true,
  // Toolbar
  toolbarIcon: 'black',
  // Connection (advanced)
  relays: DEFAULT_RELAYS.join('\n'),
  stun: 'stun:stun.l.google.com:19302\nstun:stun.cloudflare.com:3478',
  turnUrl: '',
  turnUser: '',
  turnPass: '',
};

export async function getSettings() {
  const s = { ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) };
  if (!s.avatar || !s.name || !s.color) {
    // First run: give people a friendly default identity they can change later.
    const avatar = s.avatar || AVATARS[Math.floor(Math.random() * AVATARS.length)];
    const patch = { avatar, name: s.name || animalName(avatar), color: s.color || COLORS[Math.floor(Math.random() * COLORS.length)] };
    Object.assign(s, patch);
    chrome.storage.sync.set(patch).catch(() => {});
  }
  return s;
}
export async function setSettings(patch) { await chrome.storage.sync.set(patch); }

export function iceServers(s) {
  const list = [];
  const stun = s.stun.split(/\s+/).filter(u => /^stuns?:/.test(u));
  if (stun.length) list.push({ urls: stun });
  if (/^turns?:/.test(s.turnUrl.trim())) list.push({ urls: s.turnUrl.trim(), username: s.turnUser, credential: s.turnPass });
  return list;
}
export const relayList = s => s.relays.split(/\s+/).filter(u => /^wss:\/\/[^\s]+$/.test(u));
