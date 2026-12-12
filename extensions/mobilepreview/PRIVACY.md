# MobilePreview privacy policy

_Last updated: 8 December 2026_

MobilePreview is a free, open-source browser extension for Chrome, Firefox and Safari that shows web pages inside phone, tablet and laptop frames. It is built to work entirely on your device.

## What MobilePreview does not do

- It does not collect, store or transmit any personal data, browsing history, page content or usage statistics.
- It does not send anything to any server. It contains no analytics, ads or tracking, and contacts no server of its own. The only requests it makes itself go to the site you're previewing, when that site doesn't load the usual way. The pages you preview are loaded by your browser directly from their websites, exactly as when you visit them.
- It does not sell or share data with anyone.

## What stays on your device

- **Settings.** Your preferences (frame, status bar, keyboard, screenshot and video formats and so on) and the devices you add yourself are kept in the browser's extension storage. If you use your browser's sync (for example Chrome Sync or Firefox Sync), the browser may sync these settings between your own devices. MobilePreview never sees or receives them anywhere else.
- **Last used devices.** Which devices the preview showed last and its zoom level are kept in the browser's local extension storage. No page addresses are stored.
- **Cookies.** Devices use your browser's own session, so sites you're signed in to are signed in there too. While a preview is open, MobilePreview passes a site's cookies to that same site's page in the device, as `document.cookie` does in a normal tab, and saves the ones the page sets. A copy is kept in that page's own session storage until the preview tab closes. Cookies marked `HttpOnly` are never passed on, and no cookie goes to another site or leaves your browser.
- **Screenshots and videos.** They are created in your browser and saved to your computer through a normal download, or copied to your clipboard if you choose that. Microphone and camera are used only while you record with them turned on, and only in your browser.

In incognito and private windows MobilePreview keeps nothing beyond the settings above. The pages you preview there stay in that private session, like any other page.

## Permissions

MobilePreview only works inside its own preview tab. While a preview tab is open, it adds its device script to the pages shown in that tab's device frames, and it adjusts the requests made from that tab only: it sends the selected device's user agent, loads pages as ordinary visits, and lets pages be shown inside a frame. These changes end when the preview tab closes. It never reads or changes your other tabs. Access to websites is optional, asked for the first time you open a preview, and can be removed at any time on the settings page (Chrome, Firefox) or in Safari's extension settings.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
