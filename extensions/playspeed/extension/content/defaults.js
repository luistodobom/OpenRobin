// Settings defaults, shared by the content script (loaded as a classic script) and the
// extension pages (imported for its side effect by lib/settings.js).
globalThis.PS_DEFAULTS = {
  // Overlay on videos
  overlayMode: 'hover',      // hover | always | change | off
  overlayPos: 'top-left',    // top-left | top-center | top-right | bottom-left | bottom-center | bottom-right
  overlaySize: 'normal',     // small | normal | large
  showPanelButton: true,     // the ⋯ button that opens the full panel

  // Speed
  step: 0.25,                // speed change per key press / overlay click
  keepPitch: true,           // speed changes keep the pitch (off = "varispeed", like tape)
  wheel: true,               // Shift + mouse wheel over a video changes speed
  keepAcross: true,          // keep the speed when the next video starts
  remember: 'off',           // off | site | video — restore speed and pitch on return
  allFrames: true,           // also on videos embedded in other sites (iframes)

  // Keys (see keyName() in agent.js for the format)
  keys: {
    faster: '+',
    slower: '-',
    reset: '*',
    pitchUp: ']',
    pitchDown: '[',
    loopA: 'Alt+A',
    loopB: 'Alt+B',
    loopToggle: 'Alt+L',
    marker: 'Alt+M',
    panel: 'Alt+P',
    rewind: '',
    advance: '',
  },
  seekStep: 5,               // seconds, for the rewind / advance keys

  disabledSites: [],         // hostnames where PlaySpeed stays out of the way
  toolbarIcon: 'black',      // black | white
};

globalThis.PS_KEY_LABELS = {
  faster: 'Faster',
  slower: 'Slower',
  reset: 'Reset speed',
  pitchUp: 'Pitch up a semitone',
  pitchDown: 'Pitch down a semitone',
  loopA: 'Set loop start (A)',
  loopB: 'Set loop end (B)',
  loopToggle: 'Loop on or off',
  marker: 'Add a marker',
  panel: 'Open the panel',
  rewind: 'Rewind',
  advance: 'Advance',
};
