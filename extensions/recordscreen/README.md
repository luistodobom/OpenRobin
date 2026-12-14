# RecordScreen

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that records a **browser tab, your screen or a window, or your webcam**, with your microphone and the page's or system's sound. Draw on the page while you record, then **trim, cut, crop, caption and blur** the video in a built-in editor and save it as **MP4, WebM, an animated GIF or audio**. No time limit, no watermark, and recordings never leave your computer.

It's an open replacement for Screencastify, with everything that tool charges for included free, plus a few new features. Cloud-only features (share links, viewer analytics, LMS integrations, AI dubbing) are replaced by local files you share however you like.

| | Screencastify (free) | Screencastify Starter / Pro | **RecordScreen** |
|---|:-:|:-:|:-:|
| Record a tab, screen/window or webcam; mic + tab/system audio | ✓ | ✓ | ✓ mixed together; tab audio keeps playing for you |
| Camera bubble on the recorded page | ✓ | ✓ | ✓ drag and resize, circle or rectangle |
| Drawing tools, click highlights, cursor spotlight | ✓ | ✓ | ✓ pen, highlighter, rectangle, arrow, eraser, six colours |
| Countdown, pause, teleprompter | ✓ | ✓ | ✓ |
| Editor: trim, cut, crop, text, blur, join | limited | ✓ | ✓ non-destructive, undo/redo |
| Number of recordings | 10 | unlimited | **unlimited** |
| Recording length | 30 min | 60 / 180 min | **unlimited** |
| Watermark | yes | no | **no** |
| Resolution | 1080p | up to 4K | **whatever the screen gives, up to 4K** |
| MP4 / GIF / audio exports | 5 videos | unlimited | **unlimited** (MP4, WebM, GIF, WAV) |
| Teleprompter hidden from whole-screen recordings (Chrome) | – | – | ✓ optional, painted out of the video |
| Camera composited into screen/window recordings | – | – | ✓ corner and size in settings |
| Crash-safe recording (saved every second, recovered on restart) | – | – | ✓ |
| Save the current frame as PNG | – | – | ✓ |
| No account, nothing uploaded | – | – | ✓ |
| Captions / transcripts | – | ✓ (cloud AI) | – (not yet; would need an on-device model) |

## Install (developer mode)

Clone this repository, then:

- **Chrome**: open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. It stays installed until Firefox quits.
- **Safari** (macOS 14 or later, needs Xcode): run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **RecordScreen**.

Click the toolbar button, choose what to record and press **Start recording**. **Alt+Shift+R** starts or stops, **Alt+Shift+Space** pauses. Right-click the toolbar button for quick start and the recordings library.

The first time you turn on the microphone or camera, Chrome asks for access in a small RecordScreen tab (the popup can't show the prompt itself). You can change this later from the options page.

### Browser differences

Chrome, Firefox and Safari share one code base. `scripts/build.mjs` writes a manifest for each browser, and `extension/lib/platform.js` detects which features are available:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Record a screen or window, camera only, mic + system audio | ✓ | ✓ | ✓ |
| Editor, library, teleprompter, GIF/WAV/PNG export | ✓ | ✓ | ✓ |
| Record **this tab** (with tab audio), drawing tools and camera bubble on the page | ✓ | – (no tab-capture API) | – (no tab-capture API) |
| Record and export MP4 | ✓ | – (WebM only) | ✓ where Safari's MediaRecorder supports it |
| Teleprompter hidden from whole-screen recordings | ✓ | – | – |
| Where recording runs | hidden offscreen document | a small recorder window | a small recorder window |
| Downloads folder + filename pattern | ✓ | ✓ | – (saved with a normal download) |

### Incognito and private windows

Like every Chrome extension, RecordScreen does nothing in incognito windows until you allow it in `chrome://extensions` → **Details** → **Allow in Incognito**. It runs in *split* incognito mode: recordings made in incognito are stored only in that incognito session and deleted when you close the last incognito window. Settings are shared.

Firefox (**Run in Private Windows**) and Safari (**Allow in Private Browsing**) only support one shared extension instance, so recordings from private windows are marked private, listed only in private windows, and deleted when the last private window closes (or on the next start if the browser quit with private windows open).

## How it works

- **`extension/background.js`** keeps the recording session (in `storage.session`, so it survives the service worker sleeping), the toolbar badge, shortcuts and right-click menu. In Chrome it creates an **offscreen document** and, for tab recordings, a `tabCapture` stream id for the tab; elsewhere it opens **`pages/recorder.html`**, which asks for the screen after a click.
- **`extension/lib/recorder.js`** builds the stream (tab, `getDisplayMedia` or camera), mixes mic and tab/system audio in an AudioContext, composites the camera onto screen recordings on a canvas, and runs `MediaRecorder`. Every one-second chunk is written to IndexedDB, so a crash loses at most a second; unfinished recordings are reassembled on the next start. WebM files get their missing duration patched in (`lib/webm-duration.js`).
- **`extension/agent.js`** is injected into the recorded tab: countdown, control bar, drawing layer, click rings, spotlight and the camera bubble (an iframe of `pages/camera.html`), all in a closed shadow root and removed when recording stops.
- **`extension/pages/editor.js`** stores edits as data (trim, cuts, crop, texts, blur boxes) and previews them live. **`lib/render.js`** applies them at export: video re-renders in real time through `canvas.captureStream()` + `MediaRecorder`; GIF frames are seeked one by one and encoded by **`lib/gif.js`** (a dependency-free GIF89a encoder); audio is decoded and written as WAV.
- **`extension/lib/prompter-mask.js`** keeps the teleprompter out of whole-screen recordings. It is off by default, and the options page explains the effect before turning it on. No browser can exclude a window from capture, so before the countdown the window flashes magenta to be located in the captured frame and steps aside once; from then on its place is filled with the last pixels seen behind it. If it is opened while recording, the video holds its last frame for about a second while the window is located. The position the browser reports lags behind the video while a window is dragged, so the window wears two small colour marks that are looked up in every frame. The teleprompter shows whether it is hidden.
- Recordings live in IndexedDB (`lib/db.js`); the library (`pages/library.html`) lists, searches, joins and deletes them.

Nothing is uploaded: the extension makes no network requests.

## Development

```bash
npm install
npx playwright install chromium
node test/run.mjs           # tab (with tab audio), exports, screen + mic + camera, camera only, cancel, crash recovery, permission flow, join, teleprompter (hiding it is tested on a simulated desktop)
node test/run.mjs --web     # tab recordings with drawing on 9 public sites (test/sites.json)
node test/ui.mjs            # every page in light and dark → test/out/ui/
node test/firefox.mjs       # Firefox over WebDriver BiDi: camera recording, editor exports, pages
node test/firefox.mjs --screen  # also a screen recording; Firefox has no fake screen, so this records a real window
npm run package             # dist/recordscreen-chrome.zip and dist/recordscreen-firefox.zip
npm run safari              # build and open the Safari app (for the App Store, archive safari/RecordScreen in Xcode with your team)
npm run screenshots         # store screenshots (1280×800) → marketing/screenshots/
npm run video               # demo video (1920×1080, needs ffmpeg) → marketing/demo-video.mp4
```

Tests drive Playwright's Chromium with the extension exactly as shipped (the toolbar click is emulated with the DevTools protocol, which grants `activeTab` like a real click) and check every output with `ffprobe`/`ffmpeg`. Chrome's tab capture doesn't work with fake media devices, so tab tests run without them and the screen/camera tests use Chrome's fake camera, microphone and screen picker.

Everything for store listings and launch posts lives in [`marketing/`](marketing): the listing text and permission justifications (`listing.md`), screenshots, the demo video and the social posts (`social.md`).

## Limitations

- Browsers don't let extensions record or draw on their own pages (`chrome://`, the extension stores). Use **Screen or window** there.
- Exports with edits re-render in real time, so a 10-minute video takes about 10 minutes to export. Downloads without edits are instant.
- If you turn on hiding the teleprompter, the video behind it is frozen: put it over something that doesn't change. Opening it while recording makes the video stand still for about a second, minimizing and restoring it, or uncovering it from behind another window, can show a glimpse, and it isn't hidden if you drag it over from another screen. Other windows or the pointer disappear where they overlap it.
- No captions, transcripts or MP3 yet (there's no built-in MP3 encoder; audio exports as WAV).

## License

MIT
