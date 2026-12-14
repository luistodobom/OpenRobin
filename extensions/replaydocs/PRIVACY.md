# ReplayDocs privacy policy

_Last updated: 8 December 2026_

ReplayDocs is a free, open-source browser extension for Chrome, Firefox and Safari that replays how a Google Doc or Google Slides deck was written. It is built to work entirely on your device.

## What ReplayDocs does not do

- It does not collect, store on any server or transmit any personal data, document content, browsing history or usage statistics.
- It contains no analytics, ads or tracking, and needs no account.
- It does not sell or share data with anyone.

## What it reads, and when

ReplayDocs reads a document's version history **only when you click its toolbar button (or press its shortcut) on that document's tab**. It then asks Google Docs for that document's revision history, from inside that tab and with the session that tab already has, exactly as Google Docs' own *File → Version history* does. These requests go only to `docs.google.com`, for that one document. ReplayDocs never reads other tabs, other documents or any other website.

## What stays on your device

- **The library.** Unless you turn it off in Settings, the history of each document you replay is kept in the browser's extension storage (IndexedDB) on this device, so it opens again instantly and later updates only download new edits. You can remove one document or all of them from the library or from Settings at any time.
- **Settings.** Your preferences are kept in the browser's extension storage. If you use your browser's sync (for example Chrome Sync or Firefox Sync), the browser may sync these settings between your own devices. ReplayDocs never sees or receives them anywhere else.
- **Exports and reports** are created in your browser and saved to your computer through a normal download or the print dialog.

**Incognito and private windows (Chrome, Firefox, Safari):** documents replayed there are never saved to the library; their history exists only in the replay tab and is discarded when it closes.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
