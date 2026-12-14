# RecordScreen: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4`, or 2–4 images from `screenshots/`.

## X

> Spent the last few weeks building a screen recorder extension and it's finally out 🎉
>
> RecordScreen records your tab, screen or webcam, lets you draw on the page while you talk, and has an editor to trim, cut, caption and blur before you export MP4 or GIF. No time limit, no watermark.
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> Fun part: recordings are written to IndexedDB every second while you record, so if Chrome crashes mid-take you get the video back next time it starts. The GIF encoder is from scratch too, no dependencies.
>
> Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** RecordScreen: a free, open-source alternative to Screencastify with no time limit or watermark

> Screencastify's free plan caps you at 10 videos of 30 minutes each, with a watermark and limited exports, and everything that removes those limits is a subscription. So I built an open-source recorder that does the same job with none of the limits, and keeps the videos on your own computer instead of a cloud account. It works in Chrome, with a lighter version for Firefox and Safari.
>
> **Free here, paid on Screencastify**
>
> - **Unlimited recordings, any length.** No 10-video cap, no 30-minute cutoff.
> - **No watermark.**
> - **Full resolution**, up to what your screen gives (4K included).
> - **Unlimited exports** to MP4, GIF and audio.
>
> **Not in Screencastify at all**
>
> - **Crash-safe recording.** The video is saved every second, so a crash or closed browser keeps everything up to that point.
> - **Your camera in screen recordings**, not only on web pages.
> - **Save any frame as a PNG** from the editor.
> - **No account and no upload.** Recordings never leave your computer.
>
> **The basics you'd expect**
>
> - Record a tab, a screen or window, or camera only, with mic and tab or system audio.
> - A draggable camera bubble, drawing tools, click rings and a cursor spotlight while you record.
> - Countdown, pause, teleprompter.
> - Editor: trim, cut, crop, text, blur, join recordings.
>
> **Privacy:** no account, no ads, no tracking. It's MIT licensed.
>
> **Known limitations**
>
> - No share links or viewer analytics. You get a file, and you share it however you like.
> - No captions or transcripts yet. Doing that on-device is on the list.
> - Firefox and Safari can't record a single tab or draw on the page (no tab-capture API there), and Firefox can't make MP4.
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/recordscreen
>
> If you come over from Screencastify, I'd really like to hear what you miss.
>
> *Not affiliated with Screencastify.*

## Hacker News

**Title:** Show HN: RecordScreen – Open-source screen recorder extension, no limits or upload
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/recordscreen

**First comment** (post it immediately after submitting):

> Hi HN. RecordScreen is a browser extension (Chrome first, plus Firefox and Safari) that records a tab, a screen or window, or your webcam, and has a small non-destructive editor. I built it as a free alternative to Screencastify, whose free plan caps you at 10 videos of 30 minutes with a watermark.
>
> **Permissions, since that's the first question.** `activeTab` + `tabCapture` record the tab you clicked the button on, nothing else; there are no host permissions. `offscreen` exists because a service worker can't run MediaRecorder, so a hidden document holds the stream while you record. Screen recording uses `getDisplayMedia` and the browser's own picker, so no `desktopCapture`. `scripting` injects the control bar, drawing layer and camera bubble into the recorded tab, and removes them afterwards. No network requests, no analytics.
>
> **Recording.** Tab capture defaults to a small letterboxed frame, so it asks for the tab's real pixel size as min/max constraints. Mic and tab audio are mixed in an AudioContext (tab audio is also played back, or the user goes deaf). In screen mode the camera is composited on a canvas driven by setInterval, because requestAnimationFrame doesn't run in offscreen documents.
>
> **Crash safety.** Chunks go to IndexedDB every second with strict durability, and are reassembled on the next start if the browser died. Chrome's MP4 MediaRecorder only emitted the init segment until I set `videoKeyFrameIntervalDuration`; after that fragments stream normally.
>
> **Editing.** Edits are stored as data (trim, cuts, crop, texts, blur boxes) and applied at export: video re-renders through canvas.captureStream + MediaRecorder in real time, GIF is a dependency-free GIF89a encoder (per-frame palette, unchanged pixels transparent), audio goes out as WAV.
>
> Nothing is uploaded and it's MIT licensed. Pages where recording breaks are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/Teachers, r/edtech | Recording lessons without a subscription or account (check self-promotion rules first; both are strict) |
| r/screencasting | The editor and GIF export |
| r/webdev | Showoff Saturday thread only |
| r/chrome, r/firefox | Check the rules first |

**Skip:** r/productivity, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
