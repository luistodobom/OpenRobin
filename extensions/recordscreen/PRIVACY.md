# RecordScreen privacy policy

_Last updated: 8 December 2026_

RecordScreen is a free, open-source browser extension for Chrome, Firefox and Safari that records your browser tab, screen or webcam. It is built to work entirely on your device.

## What RecordScreen does not do

- It does not collect, store or transmit any personal data, browsing history, page content, recordings or usage statistics.
- It does not send anything to any server. The extension makes no network requests of its own and contains no analytics, ads or tracking.
- It does not sell or share data with anyone.

## What stays on your device

- **Recordings.** Video and audio you record are stored locally in your browser (IndexedDB) so you can edit and export them. While you record, the video is saved there every second so it survives a crash. You can delete any recording from the editor or the Recordings page, and removing the extension deletes all of them.
- **Microphone and camera.** They are used only while you are recording (or previewing your camera bubble) and only after you allow them in your browser's own permission prompt. Nothing from them is kept except the recording you make.
- **Settings.** Your preferences (countdown, format, camera position, filename pattern and so on) and your teleprompter script are kept in the browser's extension storage. If you use your browser's sync (for example Chrome Sync or Firefox Sync), the browser may sync settings between your own devices. RecordScreen never sees or receives them anywhere else.
- **Exported files.** Videos, GIFs, audio and images you export are saved to your computer through your browser's downloads (in Safari, through a normal download link).

Recordings made in an incognito or private window are kept only for that private session and are deleted when it ends.

## Permissions

RecordScreen only accesses a tab when you start a recording on it (toolbar button, right-click menu or keyboard shortcut). In Chrome it records that tab with the tab-capture API, and shows its recording controls and drawing tools on that tab until the recording ends. Screen and window recordings use your browser's own picker, so you choose exactly what is shared.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
