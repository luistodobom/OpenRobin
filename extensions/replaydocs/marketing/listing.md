# ReplayDocs: store submission text

## Chrome Web Store: Store listing tab

**Name:** ReplayDocs — Writing Replay for Google Docs
**Summary** (manifest description, 128 characters):
Replay how a Google Doc or Slides deck was written: editing time, sessions, pastes, authors and unusual patterns. Free and open.

**Category:** Education (secondary choice: Productivity › Tools)
**Language:** English

**Detailed description:**

ReplayDocs plays back how a Google Doc or Google Slides deck was written, edit by edit, like a video. It reads the document's own revision history (the same data behind File → Version history) and shows how long it took, when it was written, what was typed and what was pasted.

Everything is free, with no document limit and no account. It's open source. Nothing leaves your browser: the extension talks only to the Google Docs tab you clicked.

Features
• Video-style replay with play/pause, speed from 1× (real time) to 500×, skip idle time and a scrubber
• Pastes, moved text and large deletions marked on the timeline: click one to jump to it
• Summary: total editing time, writing sessions across days, words, characters, edits, % typed vs pasted
• Colour the text by how it got there (typed, pasted from outside, moved within the document) or by who wrote it, at any moment of the replay
• Writing patterns, each explained in plain words: large pastes, typing faster than people can type, long runs with no corrections, a whole document written in one short session, very little revision, uneven speed between sessions
• Contributors: each author's share of the final text, time spent, typed, pasted and deleted
• Per-tab breakdown for documents with several tabs
• Google Slides: replay of text on every slide and in speaker notes
• Writing sessions list with time, words per minute and changes
• Report you can print or save as PDF, plus CSV exports of every paste and deletion and of sessions, and the text at any moment
• Library of documents you've replayed, kept on your device: reopen instantly, and updates only download new edits

How to use: open a Google Doc or Slides deck you can edit, then click the ReplayDocs button (or press Alt+Shift+R).

Writing patterns can have ordinary explanations, such as pasting your own notes, dictation or fast typing. Use them to start a conversation, not as proof.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/replaydocs

Not affiliated with Google. Google Docs and Google Slides are trademarks of Google LLC.

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/replaydocs
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots:** `marketing/screenshots/1-replay.png`, `2-typed-or-pasted.png`, `3-writing-patterns.png`, `4-authors-dark.png` (1280×800).
**Video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.
**Small promo tile (optional):** 440×280.

## Chrome Web Store: Privacy practices tab

**Single purpose:**
ReplayDocs replays the revision history of the Google Doc or Slides deck the user is viewing, showing how it was written: editing time, sessions, pastes, authors and writing patterns.

**activeTab:**
When the user clicks the toolbar button or presses the shortcut on a Google Docs or Slides tab, this gives temporary access to that one tab so the extension can read that document's revision history. Without the click, the extension has no access to any site.

**scripting:**
Runs a small read-only function inside the Google Docs tab the user clicked. It requests the document's revision history from docs.google.com with the user's existing session, the same requests the Version history panel makes, and returns it to the extension's replay page. It does not change the page or the document.

**storage:**
Saves the user's settings (paste threshold, session gap, playback speed, colouring, library on/off, toolbar icon colour).

**unlimitedStorage:**
The library keeps replayed documents in IndexedDB on the user's device so they reopen instantly and updates only download new edits. A long document's history can have hundreds of thousands of edits, more than the default quota. The user can turn the library off or clear it on the options page.

**Host permissions:** None.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types: the revision history is processed in the browser and never collected or transmitted. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/replaydocs/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

## Chrome Web Store: Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

## Firefox Add-ons (AMO)

Upload `dist/replaydocs-firefox.zip` (from `npm run package`). The manifest already declares `data_collection_permissions: none`.

**Name:** ReplayDocs — Writing Replay for Google Docs
**Summary** (≤250 characters):
Replay how a Google Doc or Slides deck was written, edit by edit: editing time, sessions, what was typed and what was pasted, who wrote what, and unusual writing patterns. No account, no limits, nothing leaves your browser. Free and open source.
**Categories:** Other; Productivity
**License:** MIT
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/replaydocs
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy:** paste the text of `PRIVACY.md`.
**Does the code use a minifier, bundler or other generator?** No. Source is submitted as is.

**Description:** use the Chrome description above, changing "Alt+Shift+R" to "Alt+Shift+R (change it in Add-ons → Manage Extension Shortcuts)".

**Notes to reviewer:**
> No build step: the uploaded files are the source. The extension has no host permissions. When the user clicks the toolbar button on a docs.google.com document, `activeTab` + `scripting.executeScript` run `pageGet` (`lib/reader.js`) in that tab, which makes same-origin GET requests to the document's `/revisions/tiles` and `/revisions/load` endpoints (the ones Google's Version history uses) and returns the JSON. The replay page (`pages/replay.js`) rebuilds the document from those edits locally (`lib/changelog.js`, `lib/engine.js`). Nothing is sent anywhere else. To test you need a Google account and a document you can edit; any document with some typing history works.

## Safari / App Store Connect

Build with `npm run safari` (generates the Xcode project in `safari/`), then archive and upload from Xcode with your Apple Developer account.

**Name:** ReplayDocs
**Subtitle** (≤30): Replay how a Doc was written
**Keywords** (≤100): google docs,revision history,writing,replay,paste,plagiarism,teacher,essay,slides,version,ai
**Category:** Education (secondary: Productivity)
**Price:** Free
**App Privacy:** Data Not Collected
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Marketing URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/replaydocs
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/replaydocs/PRIVACY.md
**Screenshots:** the four 1280×800 files in `marketing/screenshots/` (Mac App Store accepts 1280×800).

**Description:** use the Chrome description above, minus the "(or press Alt+Shift+R)" part of "How to use", because Safari doesn't let users change extension shortcuts. Add at the end: "After installing, open Safari → Settings → Extensions and turn on ReplayDocs."

**Review notes:**
> ReplayDocs is a Safari Web Extension. The macOS app is only the container that Safari requires: it shows how to enable the extension in Safari Settings and has no other functionality. To test: enable ReplayDocs in Safari → Settings → Extensions, sign in to Google in Safari, open any Google Doc you can edit and click the ReplayDocs toolbar button. A replay page opens and plays back the document's edits. No ReplayDocs account is needed.
