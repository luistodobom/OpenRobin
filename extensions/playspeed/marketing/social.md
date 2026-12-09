# PlaySpeed: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> Spent the last few weeks building a browser extension and it's finally out 🎉
>
> PlaySpeed puts a speed control on every video, and one click gives you pitch shifting, A–B loops that speed up as you learn, markers and an EQ. Made for learning songs (and surviving lectures).
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> Fun part: the pitch shifter is a phase vocoder in an AudioWorklet, about 200 lines of plain JS with no WASM. The hard bit was cross-origin video: route it through Web Audio without CORS and it goes silent forever, so it checks first.
>
> Code: github.com/luistodobom/OpenRobin

## Reddit

**Title:** PlaySpeed: a free, open-source alternative to Transpose and YouTube Playback Speed Control, in one extension

> I practise guitar along with YouTube videos and was using two extensions: one for a quick speed control with keyboard shortcuts, and Transpose for pitch and loops. Transpose's best practice tools are in its paid Studio plan, and the free tier only covers 3 songs. So I built one open-source extension that does both: a speed overlay on every video, and clicking it opens the full practice panel. It works in Chrome, Firefox and Safari.
>
> **Free here, paid on Transpose Studio**
>
> - **Practice ramp:** start a loop at 70% and speed up a little every repeat.
> - **Saved loops** with their own speed and pitch, plus **notes** for each video.
> - **Equalizer** and **vocal reducer**.
> - **Varispeed** (speed and pitch together) and **reference tuning** (A = 432, 442…).
> - A **timeline** with draggable loop handles and markers.
> - **Custom keyboard shortcuts**, and no song limit.
>
> **Not in either one**
>
> - Firefox and Safari support.
> - **Volume boost** up to 300%.
> - Remember speed **per site or per video**, or turn it off on a site.
> - Pitch and loop keys right on the page (`[` `]`, Alt+A / Alt+B).
>
> **The basics you'd expect**
>
> - A speed overlay on every video (YouTube, Vimeo, embeds, any HTML5 video), `+` `−` `*` keys, Shift + scroll.
> - Pitch ±12 semitones with fine-tune, speed from 0.07× to 16×.
> - A–B loops and markers, audio players, your own local files, and tab audio for players that block processing (Chrome).
> - "Time saved" counter.
>
> **Privacy:** no account, no ads, no tracking. Your loops and notes stay in your browser. MIT licensed.
>
> **Known limitations**
>
> - DRM players (Netflix, Spotify) and some cross-origin players don't allow pitch or EQ directly. Speed still works, and in Chrome "Use tab audio" handles the rest.
> - Live streams usually stay at 1×.
> - No stem separation or chord detection (yet).
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/playspeed
>
> If you use Transpose, I'd really like to hear where mine sounds worse or misses a player.
>
> *Not affiliated with Transpose or YouTube Playback Speed Control.*

## Hacker News

**Title:** Show HN: PlaySpeed – Open-source speed, pitch and loop control for any web video
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/playspeed

**First comment** (post it immediately after submitting):

> Hi HN. PlaySpeed is a browser extension (Chrome, Firefox, Safari) that adds a speed overlay and keyboard shortcuts to every HTML5 video, and a panel for pitch shifting, A–B loops with a practice ramp, markers and EQ. It replaces two extensions I used for learning music, one of which puts most of these tools behind a subscription.
>
> **Pitch shifting.** An AudioWorklet runs a streaming phase vocoder: 2048-point FFT, 4× overlap, identity phase locking (peaks keep their phase relationships, which removes most of the "phasiness"). It's plain JS, about 2% CPU for stereo, and bypassed completely at 0 semitones. Speed itself is just `playbackRate` with `preservesPitch`, or without it for varispeed.
>
> **The silent-video trap.** `createMediaElementSource` on a cross-origin element without CORS doesn't fail; it outputs zeros, permanently, for the life of that element. So before routing, it checks `mediaKeys` (DRM), the source origin vs `crossOrigin`, same-origin URLs that redirect elsewhere (a `HEAD` with `redirect: 'manual'` returns an opaque redirect), and draws a frame to a canvas to test for taint. If any fail, speed still works and the panel explains why pitch doesn't. In Chrome, "Use tab audio" captures the tab instead and runs the same DSP in an offscreen document.
>
> **Sites fighting back.** Some players reset `playbackRate` on every new video or ad. It re-applies your speed only within a couple of seconds of a source change, and otherwise follows the site, so live streams that force 1× don't get into a tug of war.
>
> Nothing is uploaded and it's MIT licensed. Players where it breaks are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/guitar, r/Bass, r/piano | Learning songs: loops with a practice ramp, pitch to your tuning (check each sub's self-promotion rules; some only allow it in a weekly thread) |
| r/musicians | Practice tool, free and no song limit |
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/webdev | Showoff Saturday thread only, Web Audio angle |
| r/firefox, r/chrome | Check the rules first |

**Skip:** r/productivity, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
