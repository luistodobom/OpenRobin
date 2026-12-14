# ReplayDocs: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> New free, open-source browser extension: ReplayDocs 🎬
>
> Click it on any Google Doc and watch the doc being written, edit by edit. See the editing time, the sessions, what was typed and what was pasted, and who wrote what.
>
> No document limit, no account, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> How it works: Google Docs keeps every keystroke in the revision log behind Version history. ReplayDocs reads that log in your own tab and rebuilds the doc character by character, so it knows where each letter came from.
>
> Code: github.com/luistodobom/OpenRobin

## Reddit

**Title:** ReplayDocs: a free, open-source writing replay for Google Docs (no 150-doc limit, no account)

> If you teach, you may know the "Revision History" extension that replays how a Google Doc was written. It's useful, but the free plan stops at 150 documents a month, and the extension sends analytics. So I built an open-source alternative with no limit and no tracking. It works in Chrome, Firefox and Safari.
>
> **Everything you'd expect**
>
> - Video-style replay with speed control and a scrubber.
> - Editing time, writing sessions across days, words, % typed vs pasted.
> - Every paste and large deletion on the timeline; click to jump to it.
> - Contributors, per-tab stats, and Google Slides support.
> - A report you can print or save as PDF.
>
> **Things I added**
>
> - **Colour the text by origin** at any point of the replay: typed, pasted from outside, or moved within the document. Or colour it by author.
> - **Typing-rhythm flags:** typing faster than people can type, and long runs with no corrections at all, which is what "auto-typer" tools that retype pasted text produce.
> - **A local library** of documents you've replayed. They reopen instantly, and updating only downloads new edits.
> - **CSV exports** of pastes, deletions and sessions, and the text at any moment.
>
> **Privacy:** no account and no analytics. The only requests go from the Docs tab you clicked to docs.google.com. It's MIT licensed.
>
> **Please read the flags carefully.** A paste can be someone's own notes, and fast typing can be dictation. Every flag says so. Use them to start a conversation, not as proof.
>
> **Known limitations**
>
> - You need edit access to the document (Google only shows revision history to editors).
> - Slides replays the text in boxes and notes, not images or layout.
> - It can't tell *where* a paste came from, only that the text arrived in one go.
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/replaydocs
>
> *Not affiliated with Revision History / TabWrite, or with Google.*

## Hacker News

**Title:** Show HN: ReplayDocs – Replay how a Google Doc was written, open source
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/replaydocs

**First comment** (post it immediately after submitting):

> Hi HN. ReplayDocs is a browser extension (Chrome, Firefox, Safari) that plays back how a Google Doc or Slides deck was written. I built it as a free, open alternative to a popular paid extension for teachers.
>
> **Data source.** Docs keeps an operation log for every document: the one behind Version history. With `activeTab` + `scripting`, the extension runs a function in the Docs tab you clicked that fetches `/revisions/load` in batches with your session. No host permissions, no server.
>
> **Replay.** The ops are things like "insert 'abc' at index 120" and "delete 87–93", grouped in multi-op batches. The engine applies them to a buffer that keeps, per character, the author and whether it was typed, pasted from outside, or moved (a large insert whose text already existed in the doc or was just deleted). Keyframes make seeking instant on documents with 100k+ edits.
>
> **Flags.** Sessions split on 20-minute gaps; there are heuristics for big pastes, sustained speed above ~130 wpm, long runs with no corrections, and very low revision. They're labelled as conversation starters, not evidence, because they really aren't proof of anything.
>
> **Caveat.** The revision endpoints are undocumented, so this may need fixes when Google changes them. Reports of documents that replay wrong are very welcome.
>
> MIT licensed.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/Teachers and r/chrome_extensions. Read r/Teachers' self-promotion rules first; if links aren't allowed, answer threads that ask about checking Google Docs history instead.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/edtech | Free alternative with no document limit |
| r/professors | Checking essays fairly, with the caveats up front |
| r/GoogleDocs | How the revision log works |
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |

**Skip:** r/privacy and r/productivity. They usually remove self-promotion.
