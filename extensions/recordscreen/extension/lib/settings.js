// Central definition of user settings and their defaults.
export const QUALITY = {
  // video bits per second at 1080p; scaled by pixel count for other sizes
  standard: { label: 'Standard — smaller files', bps: 4e6 },
  high: { label: 'High', bps: 8e6 },
  max: { label: 'Maximum — large files', bps: 16e6 },
};

export const DEFAULTS = {
  // Recording
  source: 'tab',            // tab | screen | camera (what the popup selects)
  mic: true,
  camera: false,
  tabAudio: true,           // tab audio (tab mode) / system or tab audio offered by the picker (screen mode)
  micDeviceId: '',
  cameraDeviceId: '',
  countdown: 3,             // seconds; 0 = start immediately
  format: 'auto',           // auto (MP4 where supported) | mp4 | webm
  quality: 'high',
  fps: 30,
  noiseSuppression: true,
  openEditor: true,         // open the editor when a recording stops

  // Page tools (tab recordings)
  showControls: true,       // the in-page bar with timer, pause, stop and drawing tools
  clickRings: false,
  spotlight: false,
  penColor: '#ef4444',

  // Camera
  cameraShape: 'circle',    // circle | rounded
  cameraSize: 'medium',     // small | medium | large
  cameraCorner: 'bottom-left',
  mirrorCamera: true,

  // Teleprompter
  prompterSpeed: 3,         // 1..10
  prompterFontSize: 28,
  hidePrompter: false,      // paint it out of whole-screen recordings (Chrome); explained when turned on

  // Files
  saveAs: false,
  filenameTemplate: 'recording-{date}-{time}',

  toolbarIcon: 'black',     // black | white
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}
