# SaveVideo: spec

An open-source replacement for two video-downloader extensions, built clean-room from their public store pages and docs. Not affiliated with either.

## 1. The incumbents

| | Video DownloadHelper | Video Downloader Professional |
|---|---|---|
| Store | [lmjnegcaeklhafolokijcfjliaokphfk](https://chromewebstore.google.com/detail/video-download-helper/lmjnegcaeklhafolokijcfjliaokphfk) | [elicpjhcidhpjomhibiffojpinpmmpil](https://chromewebstore.google.com/detail/video-downloader-professi/elicpjhcidhpjomhibiffojpinpmmpil) |
| Developer | SAS ACLAP | Link64 GmbH |
| Users / rating | 6M / 4.7 (37K) | 5M / 4.6 (230K) |
| Price | Free with limits; Premium $19/year or $39 lifetime | Free (no tier published) |

### Video DownloadHelper
Free:
- Detects media on a page by watching its network traffic: direct files (MP4, WebM, audio) and streams (HLS `.m3u8`, DASH `.mpd`). The toolbar icon lights up when something is found.
- Panel listing what was found, with a format/quality drop-down, rename before download, a "…" menu with more actions.
- Unlimited direct-file downloads.
- Streams (HLS/DASH) merged into one file: **3 free, then 1 every 2 hours.**
- Conversion to MP4/MKV/WebM and MP3 audio (needs a separate native "CoApp" for most conversions).
- Live streams.
- Optional download history; "Clear completed"; "Show download folder"; a "No video?" troubleshooting tip.
- Doesn't support YouTube.

Premium: unlimited stream downloads, subtitles, priority support.

### Video Downloader Professional
- Detects MP4 videos on a page and downloads them.
- Choose a resolution when the site offers several.
- "Video list": save a video to play or download later.
- Play videos at any size; cast found MP4s to Chromecast.
- YouTube, Instagram, Dailymotion, VK and TikTok are blocked.

## 2. SaveVideo feature list

Must-have (parity, paid made free):
- [x] Network detection of direct media (MP4, WebM, MOV, M4V, MKV, OGG/OGV, MP3, M4A, AAC, Opus, FLAC, WAV) and streams (HLS, DASH), per tab, deduplicated (HLS child playlists, segments and range requests are folded into the item they belong to).
- [x] DOM detection on popup open: `<video>`/`<audio>`/`<source>` URLs and `og:video`, plus the page's poster image as a thumbnail.
- [x] Toolbar badge with the number of videos found (setting, on by default).
- [x] Popup list: thumbnail, title, quality, duration, size, type; quality drop-down; rename before download; per-item menu.
- [x] **Unlimited** HLS and DASH downloads, merged in the browser into a single **MP4** (video + audio muxed). No companion app.
- [x] AES-128 encrypted HLS (standard, non-DRM).
- [x] **Audio only** (M4A, no re-encoding) from streams and from separate audio tracks.
- [x] **Subtitles** (HLS WebVTT renditions, DASH text tracks, sniffed `.vtt`/`.srt`), saved as `.srt` or `.vtt`.
- [x] **Live recording** of HLS live streams with *Stop & save*.
- [x] Download history page modelled on `chrome://downloads` (search, show in folder, remove, clear all); history can be turned off.
- [x] "Save for later" list (VDP's video list), with Download and Open.
- [x] Right-click a video → *Download video*; right-click a link to a media file → *Download linked media*.
- [x] Settings: sub-folder, file name template, ask where to save, parallel connections, minimum file size, ignored sites, keep `.ts` instead of converting, badge, history, toolbar icon colour.
- [x] Show download folder, clear finished downloads.

Improvements (not in either incumbent):
1. Stream downloads are unlimited and need nothing installed: segments are fetched in parallel, retried, decrypted and remuxed to MP4 inside the extension.
2. Separate audio and video renditions (modern HLS and all DASH) are merged into one MP4 with correct A/V sync (edit lists), and the file is "fast start" (moov first) so it plays while copying.
3. Live recording with Stop & save that keeps everything recorded so far.
4. Private by construction: no requests except to the site you are watching; nothing from private windows is ever written to disk-backed storage.

Later (not in v1):
- Transcoding (MP4→WebM, AAC→MP3) needs an encoder; we remux only, which is lossless. Audio is saved as M4A, which plays everywhere.
- Casting to Chromecast needs Google's Cast SDK (remote code), which the store policy and our privacy rule exclude.
- Recording MediaSource buffers of players that build streams in JavaScript without a manifest.

Not supported, on purpose:
- **DRM-protected** media (Widevine, FairPlay, PlayReady, `SAMPLE-AES`): shown as "Protected", never downloaded.
- **YouTube** (`youtube.com`, `googlevideo.com`): the Chrome Web Store doesn't allow YouTube downloaders, and YouTube's player fetches media in pieces that can't be saved as a file. The popup says so in plain words.

## 3. Main action and defaults

Main action: click the toolbar button → the popup lists what the current tab is playing → click **Download** on a row (best quality preselected). The badge shows how many videos were found.

Defaults: badge on; history on; minimum file size 512 KB (ignores thumbnails and ad pixels); 6 parallel connections; convert streams to MP4; subtitles off; ask where to save off; file name `{title}`; toolbar icon black.

## 4. Permissions

| Permission | Why | Browser notes |
|---|---|---|
| `webRequest` | Read response headers (content type, size) of media requests so videos are detected as the page plays them. Bodies are never read. | all |
| host `<all_urls>` | Needed for `webRequest` to see media requests on any site, and to fetch stream segments from the site's servers. | Firefox and Safari ask the user; the popup asks when it's missing. |
| `storage` | Settings (sync), history and saved list (local), detected media per tab (session). | all |
| `downloads` | Save files and show them in the folder. | Chrome, Firefox. Safari has none; files are saved with `<a download>`. |
| `scripting` | On popup open, read `<video>` URLs, poster image and title from the page. | all |
| `contextMenus` | Right-click *Download video* and *Download linked media*. | all |
| `offscreen` | A DOM context to merge streams and create blob URLs (service workers can't). | Chrome only; Firefox/Safari use an extension tab. |
| `declarativeNetRequest` | Send the page's `Referer` with segment requests made by SaveVideo, as the site's own player does (some CDNs refuse requests without it). Scoped to SaveVideo's own requests. | all; feature-detected |

## 5. Real public sites to test on

As run by `node test/run.mjs --web-only` (the original list had Reddit, an Akamai live stream and an Internet Archive podcast: Reddit shows headless browsers a bot check, and the other two URLs are gone).

1. Apple HLS example, fMP4 with separate audio + subtitles (`devstreaming-cdn.apple.com/.../img_bipbop_adv_example_fmp4/master.m3u8`) via the hls.js demo page
2. Mux test stream (MPEG-TS HLS, H.264 + AAC) `test-streams.mux.dev/x36xhzz/x36xhzz.m3u8`
3. DASH-IF reference player with Akamai BBB (`dash.akamaized.net/akamai/bbb_30fps/bbb_30fps.mpd`)
4. Wikimedia Commons video page (direct WebM)
5. Internet Archive video item (direct MP4)
6. Vimeo public video page: Vimeo now encrypts its streams, so the expected result is a *Protected* row and no broken file rows
7. PeerTube (tilvids.com): HLS with byte ranges into one MP4 per quality
8. TED talk page (HLS)
9. Dailymotion video page (HLS)
10. Unified Streaming live demo (HLS live) for recording, via the hls.js demo page
11. Internet Archive old-time-radio item (several direct MP3s on one page)

## 6. Open questions for the user

- YouTube is excluded on all three browsers (store policy). Firefox/Safari builds could in theory detect more, but YouTube still can't be saved as files without a signature solver, so it stays excluded.
