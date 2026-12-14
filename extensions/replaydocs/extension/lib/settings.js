// Central definition of user settings and their defaults (chrome.storage.sync).
export const DEFAULTS = {
  pasteChars: 20,        // an insertion of this many characters in one edit counts as a paste
  sessionGapMin: 20,     // a new writing session starts after this many idle minutes
  activeGapMin: 3,       // pauses up to this long count as editing time
  speed: 10,             // default playback speed (× edits per second, see replay.js)
  skipIdle: true,        // playback jumps over pauses
  colorBy: 'none',       // none | source | author
  keepLibrary: true,     // keep analysed documents on this device (never in private windows)
  toolbarIcon: 'black',  // black | white (browsers don't expose the toolbar colour)
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}
