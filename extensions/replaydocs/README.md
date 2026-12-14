# ReplayDocs

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that shows **how a Google Doc or Google Slides deck was written**. Click its toolbar button on a document and it replays the writing edit by edit, next to a summary: editing time, writing sessions over days, words, what was typed and what was pasted, who wrote what, every large paste and deletion, and writing patterns worth a closer look. It reads the document's own version history, in your browser, with nothing uploaded anywhere.

It's an open replacement for the "Revision History: Writing Process Visibility for Google Docs & Slides" extension, with no document limit and no account, plus a few new features.

| | Revision History (free) | Revision History (Plus, $32/year) | **ReplayDocs** |
|---|:-:|:-:|:-:|
| Replay of the writing, with speed control and a scrubber | ✓ | ✓ | ✓ real-time to 500×, skips pauses |
| Large pastes and deletions marked on the timeline, click to jump | ✓ | ✓ | ✓ deleted text shown struck through |
| Editing time, sessions across days, word and character counts, typed vs pasted | ✓ | ✓ | ✓ |
| Paste detection: time, size, author; from outside vs within the document | ✓ | ✓ | ✓ |
| Unusual writing patterns | ✓ | ✓ | ✓ plus typing-speed and no-corrections patterns |
| Contribution per author | ✓ | ✓ | ✓ |
| Per-tab analysis of multi-tab documents | ✓ | ✓ | ✓ |
| Google Slides | beta | beta | ✓ slide text, speaker notes |
| Writing report (PDF) | beta | ✓ | ✓ print or save as PDF |
| Documents per month | 150 | unlimited | **unlimited** |
| **Text coloured by origin** (typed / pasted / moved) or **by author**, at any moment | – | – | ✓ |
| **Library** of replayed documents, opens offline, **updates download only new edits** | – | – | ✓ |
| **CSV exports** of pastes and deletions, sessions; text at any moment | – | – | ✓ |
| Account, analytics | Google sign-in for Plus; Google Analytics and PostHog | | **none**: nothing leaves your browser |

ReplayDocs is not affiliated with Revision History or TabWrite LLC, nor with Google.

## Install (developer mode)

Clone this repository, then:

- **Chrome** (116 or later): open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. It stays installed until Firefox quits.
- **Safari** (macOS 14 or later, needs Xcode): run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **ReplayDocs**.

### Using it

1. Open a Google Doc or Slides deck **you can edit** (Google shows version history only to editors; for a student's submitted work in Google Classroom, open it from the submission as the teacher).
2. Click the **ReplayDocs** toolbar button, or press **Alt+Shift+R**. A replay tab opens next to the document and downloads its history (a progress bar shows how far it is; long documents take a few seconds).
3. Press **play**, or drag along the timeline. Above the timeline, bars show how much was typed (blue), pasted (amber) and deleted (red) along the way; markers show pastes, moves and large deletions, and dashed lines show where a new writing session began.
4. **Typed / pasted** colours the text by how it got there; **Authors** colours it by who wrote it.
5. The side panel lists writing patterns, pastes and deletions, sessions, contributors and tabs. Click any of them to jump there.
6. **Report** prints a writing report (choose *Save as PDF* to keep it). **⋮** exports CSV files and the text at the current moment.

The toolbar button anywhere else opens the **library** of documents you've replayed. **Update** on a replay downloads only the edits made since.

**Writing patterns are not proof.** People paste their own notes, dictate, type fast or write a draft elsewhere. The patterns show where to look and what to ask about.

### Browser differences

Chrome, Firefox and Safari share one code base. `scripts/build.mjs` writes a manifest for each browser:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Replay, analysis, library, report, exports | ✓ | ✓ | ✓ |
| Incognito / private windows | separate instance (`"split"`); nothing kept | nothing kept | nothing kept |
| Change the keyboard shortcut | ✓ | ✓ | – |

### Incognito and private windows

Like every extension, ReplayDocs does nothing in incognito or private windows until you allow it there. When allowed, documents replayed in private windows are **never added to the library**: their history lives only in the replay tab and is gone when it closes.

## How it works

- **`extension/background.js`**: the toolbar button and shortcut. On a Google Docs or Slides tab it opens `pages/replay.html?tab=<id>` next to it; the click gives the extension temporary access to that one tab (`activeTab`). Anywhere else it opens the library.
- **`extension/lib/reader.js`**: small functions run *inside the document's tab* with `scripting.executeScript`. They read the document's id and the session token the Docs page already holds, and call the same two endpoints Docs' own *Version history* uses, on the document's own origin and with the tab's own session: `…/revisions/tiles` (revision count, authors' names and colours) and `…/revisions/load?start=&end=` (the edits, in batches).
- **`extension/lib/changelog.js`**: turns Google's revision log into a compact, columnar edit list. Docs commands: insert text (`is`), delete a range (`ds`), groups (`mlti`), styles and objects; multi-tab documents tag edits with their tab. Slides commands are arrays with numeric opcodes (create slide, create shape, insert/delete text in a shape).
- **`extension/lib/engine.js`**: rebuilds the document edit by edit, tracking for every character who typed it and how it arrived (typed, pasted from outside, moved or copied within). An insertion of 20+ characters in one edit is a paste; it's "within the document" if that text was already there or was just cut. It builds keyframes so any moment can be shown instantly, and computes sessions, editing time, contributors, tabs and writing patterns.
- **`extension/pages/replay.*`**: the replay page and the print report. **`library.*`**: the list of replayed documents. **`options.*`**: settings.
- **`extension/lib/db.js`**: the library, in IndexedDB on this device.

## Development

```bash
npm install
npx playwright install chromium firefox
node test/fixtures/make.mjs # simulated revision logs in Google's format (typing, typos, pastes, a move, 2 authors, 2 tabs, Slides)
node test/engine.mjs        # analysis engine: final text, sessions, pastes, moves, flags, seeking, 60k-edit performance
node test/run.mjs           # Chromium end to end against stand-in docs.google.com: replay, colours, jumps, exports, report, update, batching, errors, library, settings, the shipped manifest
node test/firefox.mjs       # Firefox end to end (WebDriver BiDi)
npm run package             # dist/replaydocs-chrome.zip and dist/replaydocs-firefox.zip
npm run safari              # build and open the Safari app
npm run icons               # PNG icons from the SVGs
npm run screenshots         # store screenshots (1280×800) → marketing/screenshots/
npm run video               # demo video (1920×1080, needs ffmpeg) → marketing/demo-video.mp4
```

### Testing on real documents

Google documents are private, so the automated tests serve `docs.google.com` from simulated logs in Google's own format (recorded from real Docs and Slides traffic). To test on real documents: load the extension in a browser where you're signed in to Google, open a document you can edit (a fresh one where you type, paste, cut and delete is best), click the button and compare the replay with *File → Version history*.

Everything for store listings and launch posts lives in [`marketing/`](marketing).

## Limitations

- **Edit access needed.** Google only shows version history to editors, so view-only and comment-only documents can't be replayed.
- **Undocumented format.** The revision endpoints are the ones Google Docs itself uses, not a public API. If Google changes them, ReplayDocs shows a clear error until it's updated.
- **Text only.** Images, drawings, tables' structure, comments and suggestions' accept/reject states aren't replayed; table cells appear as tab-separated text. Formatting changes count as edits but aren't shown.
- **Slides** show the text of each slide and its speaker notes, not the slide layout.
- **What counts as a paste** is a guess from the edit size: Google's Smart Compose and autocorrect insert a few characters at once (below the 20-character threshold), and very long dictated phrases can look like a paste. The threshold is in Settings.
- Documents converted from Word files start with the whole imported text in their first edit, which counts as a paste.

## License

MIT
