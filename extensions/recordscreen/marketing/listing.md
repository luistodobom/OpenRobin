# RecordScreen: store submission text

## Chrome Web Store

### Store listing tab

**Name:** RecordScreen — Screen & Webcam Recorder
**Summary** (= manifest description, 129 characters): Record your tab, screen or webcam with mic, drawing tools and an editor. Export MP4 or GIF. No limits, no watermark, free & open.
**Category:** Tools (or Productivity › Tools)
**Language:** English

**Detailed description:**

RecordScreen records a browser tab, your whole screen or a window, or just your webcam, with your microphone and the page's sound. Draw on the page while you record, then trim, cut, crop, caption and blur the video in a built-in editor and save it as MP4, WebM, an animated GIF or audio. There's no time limit and no watermark, and recordings never leave your computer.

Free and open source. No account, no ads, no tracking.

Features
• Record this tab, a screen or window, or camera only
• Microphone and tab or system audio, mixed together (tab audio keeps playing while you record)
• Camera bubble on the page you're recording: drag it, resize it, circle or rectangle. It's also added to screen recordings
• Draw while you record: pen, highlighter, rectangle, arrow, eraser, six colours
• Click rings and a cursor spotlight to show where you're pointing
• Countdown, pause and resume, elapsed time on the toolbar button
• Teleprompter that scrolls your script at your speed, with an option to hide it from whole-screen recordings
• Editor: trim, cut out parts, crop, text captions, blur boxes; undo and redo; edits never change the original
• Join several recordings into one
• Save as MP4, WebM, GIF, WAV audio or a PNG of the current frame
• Unlimited recordings of any length, up to your screen's resolution, no watermark
• Crash-safe: the recording is saved every second, so a crash or closed browser loses almost nothing
• Keyboard shortcuts: Alt+Shift+R to start or stop, Alt+Shift+Space to pause

How to use: click the toolbar button, choose what to record and press Start recording. Stop from the page's control bar, the toolbar button or Alt+Shift+R; the editor opens with your video.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/recordscreen

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/recordscreen
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800): `marketing/screenshots/1-popup.png`, `2-draw.png`, `3-editor.png`, `4-dark.png`.
**Video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.
**Small promo tile (optional):** 440×280.

### Privacy practices tab

**Single purpose:**
RecordScreen records the user's browser tab, screen or webcam, with microphone and page audio, and lets them edit and save the video on their own computer.

**activeTab:**
Gives temporary access to the tab the user is on when they click the toolbar button, use the right-click menu on it, or press the keyboard shortcut. It is needed to record that tab and to show the countdown, recording controls and drawing tools on it. The extension has no host permissions and never reads pages the user didn't start a recording on.

**tabCapture:**
Used only when the user chooses "This tab" and presses Start recording. The service worker calls `chrome.tabCapture.getMediaStreamId({ targetTabId })` for that tab and hands the stream id to the extension's offscreen document, which opens the tab's video and audio with `getUserMedia` and records it with `MediaRecorder`. Recording ends when the user stops or cancels, or closes the tab. Nothing is captured from other tabs, and the stream is never sent anywhere.

**offscreen:**
A service worker can't run `MediaRecorder`, `getUserMedia` or `getDisplayMedia`. The offscreen document (reasons USER_MEDIA and DISPLAY_MEDIA) records the stream so the recording continues after the popup closes. It exists only while a recording is being prepared or is running, and is closed when it's saved.

**scripting:**
Injects the extension's own script into the tab being recorded: the countdown, the small control bar (time, pause, stop, drawing tools), the drawing layer, click rings, spotlight and the camera bubble. It is removed when the recording ends. It also reads the tab's viewport size so the video is recorded at the tab's real resolution. It doesn't read or change page content.

**storage:**
Saves the user's settings (countdown, format, quality, camera position, filename pattern and so on) and the teleprompter script.

**unlimitedStorage:**
Recordings are stored locally in IndexedDB so users can edit and re-export them from the library. A few minutes of 1080p video is hundreds of megabytes, beyond the default quota.

**downloads:**
Saves the videos, GIFs, audio and images the user exports to their downloads folder, named with their filename pattern.

**contextMenus:**
Adds items to the toolbar button's right-click menu: record this tab, record screen or window, record camera only, pause, resume, stop, cancel, and open recordings.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/recordscreen/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

### Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions

## Firefox Add-ons (addons.mozilla.org)

Upload `dist/recordscreen-firefox.zip` (`npm run package`).

**Name:** RecordScreen — Screen & Webcam Recorder
**Summary:** Record your screen, a window or webcam with mic, then trim, cut, caption and blur it. Export WebM or GIF. No limits, no watermark.
**Categories:** Photos, Music & Videos; Other
**Licence:** MIT
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/recordscreen
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy:** paste the text of `PRIVACY.md`.

**Description:**

RecordScreen records your screen or a window, or just your webcam, with your microphone and system audio. Trim, cut, crop, caption and blur the video in a built-in editor and save it as WebM, an animated GIF or audio. There's no time limit and no watermark, and recordings never leave your computer.

Free and open source. No account, no ads, no tracking.

Features
• Record a screen or window (Firefox's own picker), or camera only
• Microphone and system audio, mixed
• Your camera added to screen recordings, in the corner you choose
• Countdown, pause and resume, elapsed time on the toolbar button
• Teleprompter that scrolls your script at your speed
• Editor: trim, cut out parts, crop, text captions, blur boxes; undo and redo
• Join several recordings into one
• Save as WebM, GIF, WAV audio or a PNG of the current frame
• Unlimited recordings of any length, no watermark
• Crash-safe: the recording is saved every second

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/recordscreen

(Recording a single tab with drawing tools on the page, and MP4 export, need Chrome APIs and aren't in the Firefox version.)

**Submission questions:**
- Does the add-on use a minifier, bundler or other tool to generate code? **No.** The files in the zip are the source.
- Notes for reviewers: "Recording happens in the extension's own recorder window (`pages/recorder.html`), which calls `getDisplayMedia` / `getUserMedia` after the user clicks. Recordings are kept in IndexedDB. No network requests. Data collection: none (`data_collection_permissions.required: ['none']`)."

## Safari (App Store Connect)

Archive `safari/RecordScreen/RecordScreen.xcodeproj` in Xcode with your team, then upload.

**Name:** RecordScreen for Safari
**Subtitle:** Screen & webcam recorder
**Keywords:** screen recorder,record screen,webcam,screencast,video,gif,tutorial,editor,capture,narration
**Category:** Productivity (secondary: Utilities)
**Price:** Free
**App Privacy:** Data Not Collected
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/recordscreen/PRIVACY.md
**Screenshots:** 1280×800 from `marketing/screenshots/` (or 2880×1800 retakes).

**Description:** use the Firefox description above, with "Safari's own picker" in the first bullet. In Safari, exports are saved with a normal download.

**Review note:**
"RecordScreen is a Safari Web Extension. The app is only a container that explains how to turn the extension on in Safari Settings → Extensions. To test: enable the extension, click its toolbar button, choose Screen or window or Camera only and press Start recording; Safari asks which screen or window to share and for camera/microphone access. Stop from the recorder window; the editor opens. No account, no network requests, no data collected."
