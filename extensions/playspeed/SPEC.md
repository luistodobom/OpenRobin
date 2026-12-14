# PlaySpeed — spec

An open-source replacement for two extensions, merged into one:

| Incumbent | Store | Users | Price |
|---|---|---|---|
| **Transpose: pitch ▸ speed ▸ loop** | [CWS `ioimlbgefgadofblnajllknopjboejda`](https://chromewebstore.google.com/detail/ioimlbgefgadofblnajllknopjboejda) | ~1M (4.2★) | Free core; "Studio" $4.99/mo, $34.99/yr or $149.99 lifetime (3 songs free) |
| **YouTube Playback Speed Control** | [CWS `hdannnflhlmdablckfkjpleikpphncik`](https://chromewebstore.google.com/detail/hdannnflhlmdablckfkjpleikpphncik) | ~300K (4.4★) | Free |

The user's brief: *a speed overlay on every video with keyboard shortcuts (like YouTube Playback Speed Control); clicking it opens the full pitch / speed / loop panel (like Transpose).*

## Incumbent features

### YouTube Playback Speed Control (all free)
- Speed overlay button on the player (+ / − / readout); clicking the readout resets to 1×.
- Keys `+` faster, `−` slower, `*` reset (configurable; arrow keys as options); step 0.25 (configurable).
- Shift + mouse wheel changes speed (can be turned off).
- Overlay display modes (always, show/hide, simple, none), six positions, fade, hide settings button.
- Works on all HTML5 video, including embedded YouTube players; acts on the playing/focused player; keys ignored while typing.
- "Time saved" statistic.

### Transpose
Free: pitch ±12 semitones with fine-tune; speed 25–400% keeping pitch; A–B loops; named markers with jump; compact view; works on any page with audio or video; local-file player; tab-audio fallback; mouse wheel on values; remember changes.
Paid ("Studio", 3 songs free): equalizer (low/mid/high), vocal reducer, stem mix, formant control, varispeed (speed + pitch together), reference tuning, clips (named loops with their own settings), clip sequences, practice ramp (slow-to-fast), count-in, notes per song, timeline with draggable markers and loop handles, chord/beat/key/tempo detection, custom keyboard shortcuts, MIDI, side view, cloud sync (Google sign-in).

## PlaySpeed features

| Feature | Source | Status |
|---|---|---|
| Speed overlay on every `<video>` (− readout +), six positions, four display modes | YPSC | must |
| Click the readout → full panel on the page (pitch, loops, markers, sound, notes) | brief | must |
| Configurable in-page shortcuts: faster, slower, reset, pitch ±, loop A / B / on-off, add marker, open panel; step setting | YPSC + Transpose Studio | must |
| Shift + wheel over a video changes speed | YPSC | must |
| Speed 0.07–16× (panel slider 0.25–4×), presets, keep pitch on/off (varispeed) | both (varispeed was paid) | must |
| Pitch ±12 semitones + ±50 cents fine-tune, reference tuning (A4 = 415–466 Hz) | Transpose (tuning was paid) | must |
| A–B loop with nudge, saved loops ("clips") with their own speed/pitch | Transpose (clips were paid) | must |
| Practice ramp: speed rises every loop repeat up to a target | Transpose Studio | must |
| Named markers, click to jump, timeline with markers, loop region and drag handles | Transpose (timeline was paid) | must |
| Equalizer (low / mid / high ±12 dB), vocal reducer, volume boost to 300 % | Transpose Studio + improvement (boost) | must |
| Notes per video | Transpose Studio | must |
| Works on `<audio>` too (popup panel), embedded players (all frames) | both | must |
| Local-file player (audio/video files, nothing uploaded) | Transpose | must |
| Tab audio mode for players that can't be processed directly | Transpose | Chrome only, must |
| Remember speed/pitch: off / per site / per video; keep speed across videos | both + improvement | must |
| Turn off on this site | improvement | must |
| Time saved statistic | YPSC | must |
| Firefox and Safari support | improvement (Transpose is Chromium-only) | must |
| No account; all data local; works in private windows without storing anything | improvement | must |
| Stem separation, chord/key/tempo detection, formant, MIDI, count-in, clip sequences | Transpose Studio | later (needs ML models / large scope) |

## Main action and defaults
- **Main action:** the overlay on the video (top-left, shown while hovering the video and briefly after each change). `+`/`−` buttons change speed; clicking the readout opens the panel.
- Toolbar button opens the same panel as a popup for the tab's main player.
- Defaults: step 0.25 (keys) / 0.05 (panel slider), keep pitch on, Shift+wheel on, remember = off, keep speed across videos on, overlay mode "hover", position top-left. Keys `+ − *`, `[ ]` pitch, `Alt+A` / `Alt+B` loop points, `Alt+L` loop on/off, `Alt+M` marker, `Alt+P` panel.

## Permissions
- `storage` — settings (sync) and per-video loops/markers/notes (local).
- Content scripts on `<all_urls>`, all frames — the overlay and keyboard shortcuts must appear on every video without a click (that is the whole product). Nothing is read from pages beyond the `<video>`/`<audio>` elements, `location` (to key saved data) and the document title.
- `tabCapture` + `offscreen` (Chrome only) — optional Tab audio mode, only when the user clicks it.
- `web_accessible_resources`: the panel page (embedded as an iframe over the video) and the audio worklet.

Per browser: Firefox and Safari drop `tabCapture`/`offscreen` (Tab audio hidden). Safari's keyboard shortcut page can't be opened (link hidden).

## Real sites to test on
1. YouTube watch page (MSE video)
2. YouTube embed on a third-party page (iframe)
3. Vimeo
4. Wikimedia Commons video (plain `<video src>` cross-origin file)
5. Internet Archive audio (`<audio>`)
6. Dailymotion
7. TED talk
8. BBC/NPR podcast page with `<audio>`
9. Twitch VOD / clip (heavy JS)
10. A dark site with a sticky header (e.g. a news site with embedded video)

## Open questions (defaults chosen; tell me to change)
- Name **PlaySpeed**, folder `extensions/playspeed` (given).
- Default keys follow YPSC (`+ − *`); Alt+letter for loop/marker keys to avoid clashing with YouTube's single-letter keys.
- Per-video loops, markers and notes are saved automatically (not in private windows).
