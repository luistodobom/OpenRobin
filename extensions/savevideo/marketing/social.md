# SaveVideo: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> Spent the last few weeks building a browser extension and it's finally out 🎉
>
> SaveVideo saves the video a page is playing, even HLS and DASH streams, as one MP4 with sound and subtitles. No limits, no app to install.
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> Fun part: the whole stream pipeline runs in the extension with zero dependencies. It parses HLS/DASH, fetches segments in parallel, decrypts AES-128 with WebCrypto, demuxes MPEG-TS and fMP4 and writes a fast-start MP4 with edit lists so audio stays in sync.
>
> Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** SaveVideo: a free, open-source alternative to Video DownloadHelper with unlimited HLS/DASH downloads

> I've used Video DownloadHelper for years, but the free version stops you after 3 stream downloads (then 1 every 2 hours), subtitles are Premium, and merging streams needs a separate app installed on your computer. So I built an open-source alternative that does all of it inside the browser, for free. It works in Chrome, Firefox and Safari.
>
> **Free here, Premium on Video DownloadHelper**
>
> - **Unlimited HLS and DASH downloads.**
> - **Subtitles**, saved as SRT or WebVTT.
>
> **Not in Video DownloadHelper at all**
>
> - **No companion app.** Streams are downloaded, decrypted and merged into one MP4 inside the extension.
> - **Audio and video kept in sync** when the site sends them separately, and the MP4 is "fast start", so it plays straight away.
> - **Stop & save** for live streams keeps everything recorded so far.
> - **Save for later** list (the one feature I liked in Video Downloader Professional).
> - Nothing from incognito windows goes into the history.
>
> **The basics you'd expect**
>
> - Finds MP4, WebM, audio files and streams as the page plays them, with a count on the toolbar icon.
> - Quality picker with estimated file size, audio-only option.
> - Right-click a video to save it, rename before saving, sub-folder and file name template.
> - A downloads page that looks like Chrome's own, with search and Show in folder.
>
> **Privacy:** no account, no ads, no tracking. It only talks to the site you're watching. MIT licensed.
>
> **Known limitations**
>
> - DRM-protected video (Netflix, Disney+, and Vimeo these days) can't be saved, by design.
> - No YouTube: the Chrome Web Store doesn't allow it.
> - It remuxes, it doesn't re-encode, so no MP3 or WebM conversion. Audio-only downloads are M4A.
> - Players that build video in JavaScript without a playlist aren't detected yet.
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/savevideo
>
> If you switch over, I'd really like to hear about any site where it finds nothing or the file comes out wrong.
>
> *Not affiliated with Video DownloadHelper or Video Downloader Professional.*

## Hacker News

**Title:** Show HN: SaveVideo – Open-source HLS/DASH video downloader that runs in the browser
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/savevideo

**First comment** (post it immediately after submitting):

> Hi HN. SaveVideo is a browser extension (Chrome, Firefox, Safari) that saves the video a page is playing as a single MP4. I built it because the popular downloaders either limit stream downloads unless you pay, or need a native helper app to merge streams.
>
> **Permissions, up front.** It needs `webRequest` + all-sites host access because that's the only way to see a player's playlist requests. The listener only reads response headers (Content-Type, Content-Length, Content-Range); it never reads bodies. The only requests SaveVideo makes are for the stream you chose, to the site serving it. `declarativeNetRequest` sets the page's Referer on those requests only (some CDNs refuse them otherwise). No analytics, no remote code.
>
> **Pipeline.** Everything is plain JS with no dependencies. HLS and DASH parsers (SegmentTemplate with `$Number$`/`$Time$`/SegmentTimeline, SegmentList, SegmentBase, multi-period), parallel segment fetching with retries, AES-128 via WebCrypto, an MPEG-TS demuxer (H.264 + AAC, SPS parsing for `avcC`, 33-bit timestamp wrap), packed ADTS audio with ID3 timestamps, and an fMP4 reader. The muxer writes one progressive MP4 with `moov` first, edit lists so separate audio and video renditions start in sync, and `co64` for files over 4 GB. Sample data lives in Blobs, which Chrome spills to disk, so long videos don't sit in RAM.
>
> **Where it runs.** MV3 service workers can't create blob URLs, so Chrome merges in an offscreen document; Firefox and Safari use a background extension tab.
>
> **Testing.** Generated fixtures (TS, fMP4, AES, DASH, live, packed audio) are checked with ffprobe, including A/V start offsets within 25 ms, then the extension is driven in Chromium and Firefox on real sites.
>
> DRM and YouTube are out of scope on purpose. Sites where it finds nothing are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/DataHoarder | Saving lectures, talks and live streams for offline use |
| r/firefox | Firefox build, no companion app needed |
| r/javascript | Weekly showcase thread, technical angle (dependency-free MP4 muxer) |

**Skip:** r/piracy-adjacent subreddits, r/productivity and r/privacy. Keep the pitch on saving videos you're allowed to keep (lectures, talks, your own uploads, public-domain films); check each subreddit's self-promotion rules first.
