# ReplayDocs: spec

## The incumbent

**Revision History: Writing Process Visibility for Google Docs & Slides** (Chrome Web Store id `dlepebghjlnddgihakmnpoiifjjpmomh`, by TabWrite LLC / revisionhistory.com).

- About 300K users, 4.1★ (241 ratings), version 1.15.0, category Education.
- **Free:** analysis of up to 150 documents a month. **Plus:** $32/year ($2.67/month billed annually): unlimited documents. **Schools & districts:** custom pricing.
- Privacy: analysis runs locally, but the extension sends product analytics (Google Analytics, PostHog), and Plus accounts sign in (Google SSO) with an email stored by the vendor.

### Its features

| Feature | Tier |
|---|---|
| Video-style replay of the document being written, with play/pause, speed and a scrubber | Free (150 docs/month) |
| Large pastes and large deletions marked on the replay timeline with icons, click to jump | Free |
| Summary bar: total editing time, number of editing sessions across days, word and character counts, % typed vs pasted | Free |
| Copy/paste detection: every paste with time, size, location; pasted from outside vs from inside the document | Free |
| Unusual writing pattern flags (sudden large additions, inconsistent speed, low-revision sections), with "not evidence" disclaimer | Free |
| Contribution breakdown per author in the replay | Free |
| Per-tab analytics for multi-tab documents | Free |
| Google Slides support (beta) | Free, doesn't count toward the limit |
| Works on Google Classroom submissions (any Doc you can open with edit access) | Free |
| PDF writing report download (beta) | Free/Plus |
| Unlimited documents | **Plus** |
| Account, Google SSO, subscription management | Plus |

## Our feature list

Parity (must-have): everything in the table above, with **no limit on documents and no account**.

Paid made free: unlimited documents (no counter at all).

Improvements (must-have unless marked):

1. **Text origin view.** Colour the document, at any point of the replay, by *how* each character got there (typed, pasted from outside, moved within the document) or *who* wrote it. The incumbent only marks events on the timeline.
2. **Library of analysed documents** kept on the device (like `chrome://history`), so a replay opens again instantly, and **incremental update**: re-analysing only downloads revisions newer than the cached ones.
3. **Typing-rhythm flags:** typing faster than people can type for a sustained minute, and long stretches typed with no corrections at all (what auto-typer tools produce when they "retype" text).
4. **Exports:** report (print / Save as PDF), CSV of every paste and deletion, CSV of sessions, plain text of the document at any moment of the replay.
5. **Private by construction:** no analytics, no account, no network requests other than to the Google Docs tab you asked about.
6. (later) Side-by-side diff between two moments.

## Main action and defaults

- **Main action:** on a Google Doc or Slides tab, click the toolbar button (or press **Alt+Shift+R**). A replay tab opens next to the document; analysis starts at once with a progress bar.
- On any other page the toolbar button opens the **library** (documents analysed before) with a one-line hint.
- Defaults:
  - paste threshold: an insertion of **20+ characters** in one edit counts as a paste;
  - a new session starts after **20 minutes** without edits; editing time counts gaps of up to **3 minutes**;
  - playback speed **10×**, skipping idle time; colour by **nothing** (plain text with the current edit highlighted);
  - keep analysed documents in the library: **on** (can be turned off; private windows never keep them).

## How it works

Google Docs keeps every edit in the document's revision log; the same log powers *File → Version history*. When you click the button the extension runs a small function **inside the Docs tab you clicked** (via `activeTab` + `scripting`) that reads that log with your existing session, the same way the Docs page does:

- `…/revisions/tiles` → list of revisions and the authors' display names and colours;
- `…/revisions/load?start=&end=` → the individual edits (insert text at index, delete range, style changes…), each with time and author.

The replay page rebuilds the document edit by edit. Nothing is sent anywhere else.

## Permissions

| Permission | Why | Browsers |
|---|---|---|
| `activeTab` | Read the revision log of the Docs/Slides tab you clicked, only after that click or shortcut. | all |
| `scripting` | Run the read function in that tab. | all |
| `storage` | Settings. | all |
| `unlimitedStorage` | The library of analysed documents (IndexedDB); long documents have hundreds of thousands of edits. | all |

No host permissions, no `tabs`, no `downloads` (exports use `<a download>` from the extension page).

Browser differences:
- Chrome: `incognito: "split"`. Firefox/Safari: `spanning`; documents analysed in private windows are never saved to the library.
- Firefox: `background.scripts`; `options_ui`.
- Safari: `options_ui`, no `incognito` key.

## Test documents

Google Docs content is private, so real-site testing happens on documents created for testing in the user's own account (written live with typing, pastes, deletions, corrections, a second tab, a comment-free Slides deck). Cases:

1. Fresh doc typed slowly with corrections.
2. Doc with an external paste (from another page) and an internal cut/paste (move).
3. Doc with two tabs.
4. Doc with long idle gaps → several sessions over two days.
5. Google Slides deck with text typed on two slides.
6. A doc in `/u/1/` (second Google account path).
7. A long doc (10k+ words) for performance.
8. A document opened from Google Classroom (same Docs URL; covered by 1–2).
9. Doc the user can only *view* → clear message that version history needs edit access.

Plus engine unit tests on recorded changelog fixtures (`test/fixtures/*.json`).

## Open questions for the user

- Name **ReplayDocs** (given). Slug `replaydocs`, gecko id `replaydocs@luistodobom`, Safari bundle `io.github.luistodobom.ReplayDocs`.
- Real-doc testing needs the extension loaded in a signed-in browser; the agent can't sign in. See README "Testing".
