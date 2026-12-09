# PlaySpeed

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that puts a **speed control on every video**, with keyboard shortcuts and Shift + scroll. Click the speed for a full **practice panel**: change the pitch or key without changing the speed, loop a passage from A to B and let it speed up every time it repeats, add markers and notes, and shape the sound with an equalizer, vocal reducer and volume boost.

It merges two popular extensions into one, with everything they charge for included free:
**YouTube Playback Speed Control** (the overlay, keys and wheel) and **Transpose ▸ pitch ▸ speed ▸ loop** (the pitch, loop and practice tools, many of them in its paid "Studio" plan, which allows only 3 songs on the free tier).

| | YouTube Playback Speed Control | Transpose (free) | Transpose Studio | **PlaySpeed** |
|---|:-:|:-:|:-:|:-:|
| Speed overlay on the video, +/−/reset keys, Shift + wheel | ✓ | – | – | ✓ six positions, three sizes, four display modes |
| Speed with pitch kept | ✓ | ✓ | ✓ | ✓ 0.07–16× |
| Pitch ±12 semitones, fine-tune | – | ✓ | ✓ | ✓ ±50 cents |
| A–B loop, markers | – | ✓ | ✓ | ✓ |
| Works on embedded players and `<audio>`, local files, tab audio | partly | ✓ | ✓ | ✓ (tab audio in Chrome) |
| **Varispeed** (speed and pitch together) | – | – | ✓ | ✓ |
| **Reference tuning** (A = 415–466 Hz) | – | – | ✓ | ✓ |
| **Equalizer, vocal reducer** | – | – | ✓ | ✓ plus volume boost to 300 % |
| **Saved loops** with their own speed and pitch | – | – | ✓ | ✓ |
| **Practice ramp** (speed up each repeat) | – | – | ✓ | ✓ |
| **Timeline** with draggable loop handles and markers | – | – | ✓ | ✓ |
| **Notes per video**, custom keyboard shortcuts | – | – | ✓ | ✓ |
| Unlimited songs/videos, no account | ✓ | 3 songs | ✓ (paid) | ✓ |
| Firefox and Safari | – | – | – | ✓ |
| Remember speed per site or per video, turn off per site, time saved | partly | – | – | ✓ |

Not included (yet): stem separation, chord/key/tempo detection, formant control, MIDI, count-in and clip sequences.

## Install (developer mode)

Clone this repository, then:

- **Chrome**: open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. It stays installed until Firefox quits.
- **Safari** (macOS 14 or later, needs Xcode): run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **PlaySpeed**, and allow it on all websites.

## Use

- Hover over any video: the speed control appears in its top-left corner. **−** and **+** change the speed; **Alt-click** the number to reset to 1×.
- Keys (when you're not typing in a text field): **+** faster, **−** slower, **\*** reset, **]** / **[** pitch up / down, **Alt+A** / **Alt+B** set loop start / end, **Alt+L** loop on/off, **Alt+M** add a marker, **Alt+P** open the panel. All of them can be changed on the settings page.
- **Shift + scroll** over a video changes speed.
- **Click the speed number** (or the toolbar button, or **Alt+Shift+S**) to open the panel with four tabs: **Speed & pitch**, **Loop** (A–B, practice ramp, saved loops, markers), **Sound** (equalizer, vocal reducer, volume, reference tuning) and **Notes**. The ⋮ menu has Reset, Use tab audio, Open a file, Turn off on this site, Keyboard shortcuts and Settings.

### Browser differences

Chrome, Firefox and Safari share one code base. `scripts/build.mjs` writes a manifest for each browser and `extension/lib/platform.js` detects which features are available:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Overlay, keys, wheel, speed, pitch, loops, markers, sound, notes, file player | ✓ | ✓ | ✓ |
| Use tab audio (for players that block sound processing) | ✓ | – (no tab capture API) | – (no tab capture API) |
| Change the toolbar shortcut (Alt+Shift+S) | ✓ | ✓ | – |

The in-page keys are PlaySpeed's own and can be changed in every browser.

### Private windows

PlaySpeed runs in *split* incognito mode in Chrome, and works in Firefox and Safari private windows once you allow it there. Nothing is stored for private windows: loops, markers, notes and remembered speeds last only until the tab closes, and the time-saved counter isn't updated.

## How it works

- **`extension/content/agent.js`** runs in every frame. It finds `<video>` and `<audio>` elements (including inside open shadow roots), picks the main one (playing, then loaded, then largest), and draws the overlay in a closed shadow root. Speed uses `playbackRate` with `preservesPitch`; when a site resets the rate on a new video, PlaySpeed re-applies yours (and otherwise follows the site, so live streams that force 1× still work).
- **Pitch and sound** use Web Audio: `MediaElementSource → AudioWorklet (pitch shifter) → low-shelf / peaking / high-shelf EQ → gain`. The shifter in **`extension/content/dsp.js`** is a streaming phase vocoder (2048-point FFT, 4× overlap, identity phase locking), bypassed when the pitch isn't changed. The vocal reducer removes the band-passed centre channel.
- **Cross-origin media.** Routing a cross-origin media element without CORS through Web Audio makes it go silent for good, so before touching it PlaySpeed checks for DRM (`mediaKeys`), cross-origin sources without `crossOrigin`, same-origin URLs that redirect elsewhere (a `HEAD` request with `redirect: 'manual'`) and tainted video frames. In those cases speed still works and the panel offers **Use tab audio** instead.
- **Tab audio** (Chrome) gets a stream ID with `chrome.tabCapture.getMediaStreamId` and runs the same chain in an offscreen document.
- **The panel** (`pages/panel.html`) is the toolbar popup and is also embedded in an iframe over the video. It talks to the agent in the right frame over a `runtime` port; `background.js` keeps track of which frames have media.
- **Saved data** (loops, markers, notes, remembered speeds) is in `storage.local`, keyed by YouTube video ID or by page address; settings are in `storage.sync`.

## Development

```bash
npm install
npx playwright install chromium
npm test                  # 54 checks on local fixtures: overlay, keys, wheel, pitch frequencies (440 Hz tone → 880 at +12), loops, ramp, markers, panel, popup, iframes, CORS, settings, file player
npm run test:web          # live sites: YouTube, a YouTube embed, Vimeo, Wikimedia, Internet Archive, TED, NPR, Twitch, MDN
npm run test:firefox      # Firefox over WebDriver BiDi
npm run package           # dist/playspeed-chrome.zip and dist/playspeed-firefox.zip
npm run safari            # build and open the Safari app (for the App Store, archive safari/PlaySpeed in Xcode with your team)
npm run screenshots       # store screenshots (1280×800) → marketing/screenshots/
npm run video             # demo video (1920×1080, needs ffmpeg) → marketing/demo-video.mp4
```

Everything for store listings and launch posts lives in [`marketing/`](marketing).

## Limitations

- **DRM and some cross-origin players** (Netflix, Spotify, many ad players, files served from another domain without CORS) don't let extensions process their sound. Speed works everywhere; for pitch and sound, use **Use tab audio** (Chrome only).
- **Live streams** usually can't play faster than 1×; PlaySpeed follows what the site allows.
- While an ad plays, some players (TED, for example) cover the video with the ad's own cross-origin frame, and the page can't tell that the pointer is over the video, so the overlay doesn't appear on hover. The keys, Shift + scroll and the toolbar panel still work.
- Audio created with `new Audio()` and never added to the page can't be found.
- Pitch shifting adds about 40 ms of audio delay, and very large shifts (beyond ±7 semitones) sound more processed, as with any real-time shifter.
- Browsers don't run extensions on their own pages (`chrome://`, `about:`) or on extension stores.

## License

MIT
