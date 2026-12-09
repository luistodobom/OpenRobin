# SaveVideo privacy policy

_Last updated: 8 December 2026_

SaveVideo is a free, open-source browser extension for Chrome, Firefox and Safari that saves the videos a web page is playing. It is built to work entirely on your device.

## What SaveVideo does not do

- It does not collect, store or transmit any personal data, browsing history, page content or usage statistics.
- It does not send anything to any server of ours; there is none. It contains no analytics, ads or tracking, and loads no remote code.
- It does not sell or share data with anyone.

## Network requests

SaveVideo only makes requests when you start a download, and only to the site that serves the video you chose (the same playlist, segment, key and subtitle addresses the site's own player uses). It sends the page's address as the `Referer` of those requests, as the player does, because some video servers refuse requests without it.

To find videos, SaveVideo reads the **response headers** (content type and size) of the media requests a page makes, and the addresses of `<video>`/`<audio>` elements, the page title and its preview image when you open the toolbar popup. It never reads the content of other requests, form data, cookies or passwords.

## What stays on your device

- **Videos found on a tab.** The list of videos detected on each tab is kept in the browser's session memory and is cleared when the tab or the browser closes.
- **History and "Save for later".** The titles, file names, sizes, dates and page addresses of files you saved, and the videos you saved for later, are kept in the extension's local storage so the *Downloads* page can list them. You can remove any entry, clear the list, or turn history off in Settings. Removing the extension deletes all of it.
- **Settings.** Your preferences are kept in the browser's extension storage. If you use your browser's sync (for example Chrome Sync or Firefox Sync), the browser may sync these settings between your own devices. SaveVideo never sees or receives them anywhere else.
- **Downloaded files** are saved to your computer through your browser's downloads (in Safari, through a normal download link).

## Private and incognito windows

Videos downloaded from an incognito or private window are saved as files, but are never added to the history or the "Save for later" list, and the list of videos found in a private tab is kept in memory only.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
