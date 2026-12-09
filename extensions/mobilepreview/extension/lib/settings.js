// Central definition of user settings and their defaults (chrome.storage.sync).
// The device layout of the preview (which devices, zoom) is kept in storage.local.
import { DEFAULT_DEVICE } from './devices.js';

export const DEFAULTS = {
  // Display
  frame: true,             // draw the device frame
  statusBar: true,         // clock, signal and battery at the top of the screen
  browserBars: true,       // the browser's address bar (off = app mode, like an installed PWA)
  keyboard: true,          // on-screen keyboard when a text field is focused
  touch: true,             // touch emulation: drag to scroll, touch events, round cursor
  hideScrollbars: true,    // overlay scrollbars like on phones
  syncScroll: true,        // scroll all devices together
  syncNav: true,           // navigate all devices together
  background: '',          // '' = follow the browser theme, else a CSS colour
  // Screenshots
  shotFormat: 'png',       // png | webp | jpeg
  shotFrame: true,         // include the device frame (transparent around it in PNG/WebP)
  // Recording
  videoFormat: 'auto',     // auto | webm | mp4 | gif
  mic: false,
  camera: false,
  // Devices
  customDevices: [],       // [{ id, name, type, w, h, dpr, ua }]
  toolbarIcon: 'black',    // black | white (browsers don't expose the toolbar colour)
};

export const DEFAULT_LAYOUT = { devices: [{ id: DEFAULT_DEVICE, landscape: false }], zoom: 'fit' };

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}

export async function getLayout() {
  const { layout } = await chrome.storage.local.get('layout');
  return layout?.devices?.length ? layout : structuredClone(DEFAULT_LAYOUT);
}

export async function setLayout(layout) {
  await chrome.storage.local.set({ layout });
}
