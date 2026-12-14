# SaveVideo

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that saves the videos a page is playing. It finds direct files (MP4, WebM, MP3…) and streams (**HLS** `.m3u8` and **DASH** `.mpd`) as they load, lists them in the toolbar with their qualities, and saves each one as a **single MP4 file** with picture, sound and (optionally) subtitles. Streams are downloaded, decrypted (AES-128) and merged inside the extension, so there is no companion app to install and no limit on how many you save.

It's an open replacement for Video DownloadHelper and Video Downloader Professional, with everything they charge for included free, plus a few new features.

| | Video DownloadHelper (free) | Video DownloadHelper Premium | Video Downloader Professional | **SaveVideo** |
|---|:-:|:-:|:-:|:-:|
| Detect videos as the page plays them, badge with the count | ✓ | ✓ | ✓ (MP4 only) | ✓ MP4, WebM, MOV, MKV, audio files, HLS, DASH |
| Choose the quality | ✓ | ✓ | ✓ | ✓ with estimated size |
| Direct-file downloads | ✓ | ✓ | ✓ | ✓ |
| **HLS / DASH stream downloads** | 3, then 1 every 2 hours | unlimited | – | **unlimited** |
| Streams merged to MP4 | needs a separate app | needs a separate app | – | ✓ in the browser, nothing to install |
| **Subtitles** | – | ✓ | – | ✓ saved as SRT or WebVTT |
| Audio only | needs a separate app (MP3) | needs a separate app | – | ✓ M4A, lossless |
| Live stream recording | ✓ | ✓ | – | ✓ with *Stop & save* that keeps what was recorded |
| "Save for later" video list | – | – | ✓ | ✓ |
| Download history, show in folder | ✓ | ✓ | – | ✓ a `chrome://downloads`-style page, history can be turned off |
| Right-click a video or a link to a media file | ✓ | ✓ | – | ✓ |
| Rename before saving, file name template, sub-folder | ✓ | ✓ | – | ✓ |
| Separate audio/video tracks kept **in sync** (edit lists), "fast start" MP4 | – | – | – | ✓ |
| Encrypted HLS (AES-128, not DRM) | ✓ | ✓ | – | ✓ |
| Nothing from private windows written to history | – | – | – | ✓ |
| Open source, no account | – | – (account for Premium) | – | ✓ MIT |

Protected (DRM) videos are shown as *Protected* and are never downloaded. YouTube isn't supported (see [Limitations](#limitations)).

## Install (developer mode)

Clone this repository, then:

- **Chrome**: open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. It stays installed until Firefox quits. Then in `about:addons` → SaveVideo → **Permissions**, allow **Access your data for all websites** (Firefox asks for site access separately).
- **Safari** (macOS 14 or later, needs Xcode): run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **SaveVideo**, and choose **Always Allow on Every Website** (it can't see videos on sites it isn't allowed on).

Play a video, then click the toolbar button (or press **Alt+Shift+V**) and click **Download**.

### Browser differences

Chrome, Firefox and Safari share one code base. `scripts/build.mjs` writes a manifest for each browser, and `extension/lib/platform.js` detects which features are available:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Detection, quality choice, HLS/DASH to MP4, subtitles, audio only, live recording | ✓ | ✓ | ✓ |
| Where streams are merged | hidden offscreen document | a *SaveVideo downloads* tab, opened in the background while a stream downloads | same as Firefox |
| Sub-folder, "Ask where to save", show in folder | ✓ | ✓ | – (no downloads API; files go to Safari's download folder) |
| History of saved files, Save for later | ✓ | ✓ | ✓ |
| Change the keyboard shortcut | ✓ `chrome://extensions/shortcuts` | ✓ about:addons → ⚙ → Manage Extension Shortcuts | – |

### Incognito and private windows

SaveVideo does nothing in incognito windows until you allow it (`chrome://extensions` → SaveVideo → **Details** → **Allow in Incognito**). In Chrome it runs in *split* mode, so videos found in an incognito tab are listed only there.

In every browser, downloads started from a private window are saved as files but are **never added to the history or the Save-for-later list**, and the list of videos found in a private tab is kept in memory only. Firefox (**Run in Private Windows** in `about:addons`) and Safari (**Allow in Private Browsing**) behave the same way.

## How it works

- **`extension/background.js`** watches response headers with `webRequest.onHeadersReceived` (bodies are never read). Media types and file extensions decide what's a video; files under the minimum size are ignored; HLS master playlists are read once and their child playlists, segments and byte-range files are folded into one item. DASH manifests are parsed the same way. When the popup opens it also reads `<video>`/`<audio>` sources, `og:video` and the poster image from the page.
- **`extension/lib/hls.js`** and **`lib/dash.js`** parse playlists and manifests: master and media playlists, AES-128 keys and IVs, byte ranges, `EXT-X-MAP`, `SegmentTemplate` (`$Number$`/`$Time$`/`SegmentTimeline`), `SegmentList`, `SegmentBase`, multi-period, and DRM signalling.
- **`extension/lib/engine.js`** runs a download: it fetches segments in parallel with retries (6 connections by default), decrypts AES-128 with WebCrypto, follows live playlists until you press *Stop & save*, and hands the data to the muxer. Its output is the finished file.
- **`extension/lib/ts.js`** demuxes MPEG-TS (H.264 + AAC) and packed ADTS audio; **`lib/mp4.js`** reads fragmented MP4 (`moof`/`trun`, edit lists); **`lib/muxer.js`** writes one progressive MP4 with `moov` first, edit lists to keep separate audio and video in sync, and 64-bit offsets for files over 4 GB. Sample data stays in Blobs, which the browser keeps on disk when they get large.
- **`extension/lib/subs.js`** merges WebVTT segments and writes SRT or WebVTT.
- **`extension/lib/host.js`** is where the engine runs: Chrome's offscreen document, or an extension tab in Firefox and Safari (service workers can't create blob URLs). Files are saved with `chrome.downloads`, or with an `<a download>` link in Safari.
- **`declarativeNetRequest`** session rules add the page's `Referer` to SaveVideo's own segment requests only, as the site's player does; some CDNs refuse requests without it.

Streams that use a codec the MP4 muxer doesn't handle (HEVC, AC-3 or MP3 inside MPEG-TS) are saved as a single `.ts` file instead, which VLC and most players open.

## Development

```bash
npm install
npx playwright install chromium
node test/media.mjs         # engine on generated HLS/DASH/AES/live fixtures, checked with ffprobe (needs ffmpeg)
node test/run.mjs           # the extension in Chromium on local fixture pages
node test/run.mjs --web-only  # real public sites (hls.js demo, DASH-IF, Wikimedia, Internet Archive, PeerTube, TED, Dailymotion, Vimeo, a live stream)
node test/ui.mjs            # screenshots of every page in light and dark mode → test/out/ui/
node test/firefox.mjs       # Firefox: detection, HLS/DASH/MP4 downloads, history, private windows, UI (WebDriver BiDi)
npm run package             # dist/savevideo-chrome.zip (Chrome Web Store) and dist/savevideo-firefox.zip (addons.mozilla.org)
npm run safari              # build and open the Safari app (for the App Store, archive safari/SaveVideo in Xcode with your team)
npm run screenshots         # store screenshots (1280×800) → marketing/screenshots/
npm run video               # demo video (1920×1080, needs ffmpeg) → marketing/demo-video.mp4
```

Everything for store listings and launch posts lives in [`marketing/`](marketing): the listing text and permission justifications (`listing.md`), screenshots, the demo video and the social posts (`social.md`).

## Limitations

- **DRM**: videos protected with Widevine, FairPlay or PlayReady (Netflix, Disney+, and now Vimeo) are shown as *Protected* and can't be saved. That's by design.
- **YouTube** isn't supported: the Chrome Web Store doesn't allow YouTube downloaders, and YouTube's player streams media in pieces that can't be turned into a file without reverse-engineering it.
- Players that build the video in JavaScript without a playlist or manifest (some social networks) aren't detected yet.
- SaveVideo remuxes and never re-encodes: it's lossless and fast, but it can't convert to other formats such as WebM or MP3. Audio-only downloads from streams are M4A.
- Some sites block automated browsers, so Reddit and similar sites haven't been tested here yet.
- Browsers don't let extensions run on their own pages or stores.

## License

MIT
