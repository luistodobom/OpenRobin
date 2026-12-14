# Store submission text

## Chrome Web Store

### Store listing tab

**Name:** SaveVideo — Video Downloader for HLS, DASH & MP4
**Summary** (= manifest description, 127 characters):
Download videos from web pages: MP4, HLS and DASH streams merged into one MP4, audio only, subtitles, live. Free & open source.

**Category:** Tools (or Productivity › Tools)
**Language:** English

**Detailed description:**

SaveVideo saves the video a web page is playing as a single MP4 file you can keep, watch offline or edit. It finds direct files (MP4, WebM, MP3 and more) and streaming video (HLS and DASH) as the page loads them, lists every quality the site offers, and merges picture, sound and subtitles into one file inside your browser. There's nothing else to install and no limit on how many streams you save.

Everything is free and open source. No account, no ads, no tracking: SaveVideo only talks to the site you're watching.

Features
• Finds videos as they play: MP4, WebM, MOV, MKV, MP3, M4A and other audio files, HLS (.m3u8) and DASH (.mpd) streams
• Pick the quality, from 240p to 4K, with the estimated file size
• Unlimited stream downloads, merged to one MP4 in the browser (no companion app)
• Separate audio and video tracks kept in sync, saved as a "fast start" MP4 that plays right away
• Subtitles, saved next to the video as SRT or WebVTT
• Audio only (M4A, no quality loss)
• Record live streams, then Stop & save whenever you like
• Encrypted (AES-128) streams supported
• Save for later: keep a list of videos to download or watch later
• Downloads page with search, Show in folder and history you can turn off
• Right-click a video, or a link to a media file, to download it
• Rename before saving, file name template, sub-folder, "Ask where to save"
• Nothing from incognito windows is kept in the history
• Badge with the number of videos found on the page

How to use: play the video, click the SaveVideo button (or press Alt+Shift+V) and click Download.

SaveVideo does not download DRM-protected videos (Netflix, Disney+ and similar) or YouTube.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/savevideo

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/savevideo
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800): `marketing/screenshots/1-popup.png`, `2-saved.png`, `3-downloads.png`, `4-dark.png`.
**Small promo tile (optional):** 440×280.

### Privacy practices tab

**Single purpose:**
SaveVideo finds the video and audio files and streams that the current web page plays, and saves the one the user chooses to their computer as a file.

**webRequest:**
Used only to read the response headers of requests the page makes, through webRequest.onHeadersReceived: the Content-Type, Content-Length, Content-Range and Content-Disposition headers tell SaveVideo that a response is a video, an audio file, an HLS playlist or a DASH manifest, and how big it is. That's how videos are listed while the page plays them, including streams built by the site's player. The listener is passive (no blocking, no changes to requests). Request and response bodies, cookies and form data are never read. What it finds is kept in session memory per tab and cleared when the tab closes.

**Host permission (`<all_urls>`):**
Videos are played on any site, so webRequest needs host access to see media responses there. The same access lets SaveVideo fetch the stream the user chose to download (playlist, segments, AES-128 key, subtitles) from the site that serves it, with the user's own session, exactly as the page's player does. SaveVideo makes no other requests: nothing is sent to us or to any third party.

**scripting:**
When the user opens the toolbar popup, a small function is run with scripting.executeScript in the current tab (and its frames) to read the addresses of `<video>`/`<audio>`/`<source>` elements, the og:video and og:image meta tags and the page title. It returns those values and changes nothing on the page. It isn't run at any other time.

**storage:**
Saves the user's settings (sync), the history of files they downloaded and their "Save for later" list (local; history can be turned off), and the videos found on each open tab (session memory, so they're still listed when the popup reopens).

**downloads:**
Saves the chosen video, audio or subtitle file to the user's computer with chrome.downloads.download, honours their sub-folder and "Ask where to save" settings, follows progress for the popup, and opens the file's folder when they click "Show in folder".

**contextMenus:**
Adds "Download this video with SaveVideo" when right-clicking a video or audio element, "Download linked media with SaveVideo" on links to media files, and "Downloads" (opens SaveVideo's downloads page) on the toolbar button's menu.

**offscreen:**
Stream downloads arrive as hundreds of small segments that have to be merged into one MP4 file. A service worker can't create the blob URL needed to save that file, so SaveVideo opens an offscreen document (reason BLOBS) while a stream is downloading, merges the segments there and hands the finished file to chrome.downloads. It is closed when idle and never shows or loads any web content.

**declarativeNetRequestWithHostAccess:**
Some video servers refuse segment requests that don't carry the page's address as their Referer, which the site's own player sends. SaveVideo adds a session rule that sets the Referer header to the page the video came from, only on SaveVideo's own requests for the download in progress (the rule is scoped to the extension's own requests with tabIds [-1] and to that stream's server), and removes it when the download ends. It never changes the page's own requests.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/savevideo/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

### Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

**Review note (optional, in "Additional information" if asked):** SaveVideo does not download from YouTube (youtube.com and googlevideo.com are excluded in code, and the popup says so) and refuses DRM-protected media. It remuxes streams the browser has already been given access to by the site.

---

## Firefox Add-ons (AMO)

Upload `dist/savevideo-firefox.zip` (`npm run package`).

**Name:** SaveVideo — Video Downloader for HLS, DASH & MP4
**Summary** (≤250 characters):
Save the videos a page plays as one MP4 file: HLS and DASH streams, MP4, audio, subtitles and live streams. Unlimited, no companion app, nothing to sign up for. Free and open source.

**Description:**

SaveVideo saves the video a web page is playing as a single MP4 file. It finds direct files (MP4, WebM, MP3 and more) and streaming video (HLS and DASH) as the page loads them, lists every quality the site offers, and merges picture, sound and subtitles into one file inside Firefox. There's nothing else to install and no limit on how many streams you save.

Free and open source. No account, no ads, no tracking: SaveVideo only talks to the site you're watching.

Features
• Finds videos as they play: MP4, WebM, MOV, MKV, MP3, M4A and other audio files, HLS (.m3u8) and DASH (.mpd) streams
• Pick the quality, with the estimated file size
• Unlimited stream downloads, merged to one MP4 (no companion app)
• Separate audio and video tracks kept in sync, "fast start" MP4
• Subtitles as SRT or WebVTT; audio only as M4A
• Record live streams, then Stop & save
• Encrypted (AES-128) streams supported
• Save for later list, downloads page with search and Show in folder
• Right-click a video or a media link to download it
• Nothing from private windows is kept in the history

While a stream downloads, SaveVideo opens a "SaveVideo downloads" tab in the background where the file is put together; you can keep browsing.

After installing, allow "Access your data for all websites" in about:addons → SaveVideo → Permissions, so SaveVideo can see the videos pages play. The popup reminds you if it's off.

SaveVideo does not download DRM-protected videos or YouTube.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/savevideo

**Categories:** Download Management; Photos, Music & Videos
**License:** MIT
**Privacy policy:** paste the contents of `PRIVACY.md`.
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/savevideo
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Does your add-on use a minifier, bundler or other tool to generate code?** No. The source in the zip is the source.
**Notes for reviewers:** No build step: `dist/firefox` is `extension/` with a Firefox manifest written by `scripts/build.mjs`. To test: open https://hlsjs.video-dev.org/demo/, let the default stream play, click the toolbar button and Download.

---

## Safari (App Store Connect)

Archive `safari/SaveVideo.xcodeproj` in Xcode with your team, then upload.

**Name:** SaveVideo — Video Downloader
**Subtitle** (≤30): Save HLS, DASH and MP4 video
**Keywords** (≤100): video,downloader,save video,hls,m3u8,dash,mp4,stream,record,live,subtitles,audio
**Category:** Utilities (secondary: Productivity)
**Price:** Free
**Description:** use the Firefox description above, replacing the "SaveVideo downloads tab" paragraph with: "Files are saved to Safari's download folder." and the permissions paragraph with: "In Safari → Settings → Extensions, turn on SaveVideo and choose Always Allow on Every Website, so it can see the videos pages play."
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/savevideo/PRIVACY.md
**App Privacy:** Data Not Collected.
**Screenshots:** the four in `marketing/screenshots/` (1280×800 is accepted for Mac).
**Review note:** SaveVideo is a Safari web extension. The app itself only shows how to turn the extension on in Safari's settings; everything happens in the extension. It saves videos the user is watching (HLS, DASH, MP4) and refuses DRM-protected media and YouTube.
