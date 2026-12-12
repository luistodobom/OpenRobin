# RecordScreen: spec

An open-source replacement for **Screencastify – Screen Video Recorder**, built clean-room from its public store page, pricing page and website. Not affiliated with Screencastify / Castify.

## 1. The incumbent

| | |
|---|---|
| Store | [mmeijimgabbpbgpdklnllpncmdofkcpn](https://chromewebstore.google.com/detail/screencastify-screen-vide/mmeijimgabbpbgpdklnllpncmdofkcpn) |
| Users / rating | 9M (store) / 3.5 from 11.7K ratings (checked 2026-12-08) |
| Price | Free with limits; Starter $7/user/mo (annual) or $18 monthly; Pro $10/user/mo (annual) or $24 monthly; Enterprise/EDU quote |

**Free:** up to 10 videos, 30 minutes each, watermark, 1080p max. Record a tab, the desktop or the webcam; webcam embedded in the recording; microphone narration; drawing tools and mouse emphasis; teleprompter; editor (trim, stitch, crop, text, blur, all "limited"); MP4/GIF/MP3 export limited to 5 videos; share by link; questions and polls.

**Paid:** unlimited videos, 60 min (Starter) / 180 min (Pro) recordings, no watermark, up to 4K, unlimited exports, AI captions/transcripts/translations/dubbing, viewer analytics, Drive/YouTube export, LMS integrations.

## 2. Our features

Everything runs on the device. There is no account, no cloud and no upload, so cloud-only features (share links, viewer analytics, LMS, AI dubbing) are replaced by local files the user shares however they like.

### Parity (must-have)
- Record **this tab**, **a screen, window or tab** (the browser's own picker), or **camera only**.
- Audio: **microphone**, **tab / system audio**, or both mixed. Tab audio keeps playing for the user while it is recorded.
- **Camera bubble** in tab recordings: a draggable, resizable circle or rectangle on the page, so it is part of the video and you can see yourself.
- **Drawing tools** during tab recordings: pen, highlighter, rectangle, arrow, eraser, clear. **Mouse emphasis**: click rings and a cursor spotlight.
- **Countdown** (3 s, setting), **pause / resume**, stop, cancel; elapsed time on the toolbar badge.
- **Teleprompter**: a small window with your script that scrolls at an adjustable speed.
- **Library** of recordings (like `chrome://downloads`): search, rename, delete, select several.
- **Editor**: trim start/end, cut out sections, crop, text overlays, blur boxes, all non-destructive with undo/redo; **join** several recordings.
- **Export**: WebM, MP4, animated GIF, audio-only.

### Paid features, free
- Unlimited recordings, unlimited length, no watermark, up to 4K (whatever the screen gives).
- Unlimited exports in every format.

### Improvements
- **Private by construction**: recordings never leave the browser; nothing to sign in to.
- **Camera in screen recordings**: the camera is composited into desktop/window recordings too (corner and size set in settings), not only on web pages.
- **Crash-safe recording**: chunks are written to IndexedDB every second, so a crash or closed browser keeps everything up to that point (recovered on next start).
- **Teleprompter hidden from screen recordings** (Chrome, off by default, explained when turned on): painted out of whole-screen recordings with the last pixels seen behind it.
- **Save a frame as PNG** from the editor.
- **Keyboard shortcuts** for start/stop and pause.

### Later (not in v1)
- Captions/transcripts (would need an on-device speech model; the Web Speech API sends audio to a server, so it is not used).
- MP3 (no built-in encoder; audio exports as WAV or Opus/M4A).
- Background blur for the camera.

## 3. Main action and defaults
- Toolbar click opens a small popup: three source rows (**This tab** default, **Screen or window**, **Camera only**), toggles for **Microphone** (on), **Camera** (off), **Tab audio** (on), and a blue **Start recording** button.
- Shortcut **Alt+Shift+R** starts recording the current tab with the last-used options, or stops a running recording. **Alt+Shift+Space** pauses / resumes.
- When a recording stops, the editor opens on it.
- Defaults: countdown 3 s, format MP4 where the browser can record it (Chrome), else WebM; quality "High" (≈ 8 Mbit/s at 1080p); camera bubble circle, bottom-left; click rings off, spotlight off; page controls shown.

## 4. Permissions
| Permission | Why | Browsers |
|---|---|---|
| `activeTab` | Record and draw on the tab the user invoked the extension on, without host access. | all |
| `tabCapture` | Get the current tab's video and audio stream (`getMediaStreamId`). | Chrome |
| `offscreen` | A hidden document that runs `MediaRecorder` so recording continues after the popup closes. | Chrome |
| `scripting` | Inject the countdown, page controls, drawing layer and camera bubble into the recorded tab. | all |
| `storage` | Settings. | all |
| `unlimitedStorage` | Recordings are stored in IndexedDB and can be large. | all |
| `downloads` | Save exports to the downloads folder. | Chrome, Firefox |
| `contextMenus` | Right-click on the toolbar button: start a tab/screen/camera recording, open the library. | all |

Microphone and camera use the browser's own permission prompt for the extension (asked once from an extension page).

Per browser: Firefox and Safari have no `tabCapture` and no offscreen documents. There, recording happens in a small recorder window, and "This tab" is hidden (Firefox's picker offers windows and screens; Safari offers windows and screens). MP4 recording is only offered where `MediaRecorder.isTypeSupported` says so.

## 5. Sites to test on
1. https://en.wikipedia.org/wiki/Lighthouse (article)
2. https://developer.mozilla.org/en-US/docs/Web/API/MediaRecorder (docs)
3. https://github.com/microsoft/vscode (web app)
4. https://news.ycombinator.com/ (feed)
5. https://www.youtube.com/watch?v=aqz-KE-bpKQ (tab audio + video playback, heavy JS)
6. https://excalidraw.com/ (canvas web app)
7. https://developer.chrome.com/docs/extensions (dark/light docs)
8. https://www.bbc.com/news (banners, sticky UI)
9. https://docs.python.org/3/tutorial/ (long page; scrolling while drawing)

## 6. Open questions (defaults taken, change if you want)
- Name **RecordScreen**, slug `recordscreen` (as given).
- Default recording format **MP4** in Chrome (most shareable); WebM elsewhere.
- Page controls (timer, pause, stop, draw) are visible in tab recordings, like the original. They can be hidden with a setting or collapsed to a small pill.
