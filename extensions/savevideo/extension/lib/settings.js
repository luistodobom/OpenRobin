// Central definition of user settings and their defaults.
export const DEFAULTS = {
  // Detection
  badge: true,              // number of videos found on the toolbar button
  minSizeKB: 512,           // ignore direct media files smaller than this (thumbnails, ad pixels)
  detectAudio: true,        // list audio files (MP3, M4A…) too
  ignoredSites: '',         // one host per line: never detect anything there

  // Downloads
  convert: true,            // remux streams to MP4 (off: keep the original .ts/.mp4 segments joined)
  withSubtitles: false,     // also save the subtitles when downloading a video that has them
  subtitleFormat: 'srt',    // srt | vtt
  saveAs: false,
  directory: '',
  filenameTemplate: '{title}',
  concurrency: 6,           // parallel segment requests

  // History
  history: true,

  // Toolbar button
  toolbarIcon: 'black',     // black | white (Chrome doesn't expose the toolbar colour)
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}
