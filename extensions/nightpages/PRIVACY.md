# NightPages privacy policy

_Last updated: 8 December 2026_

NightPages is a free, open-source browser extension for Chrome, Firefox and Safari that shows websites in a dark (or light) theme. It works entirely on your device.

## What NightPages does not do

- It does not collect, store or transmit personal data, browsing history, page content or usage statistics.
- It contains no analytics, ads or tracking, and it does not sell or share data with anyone.
- It never sends anything about you or the pages you visit to the developer or to any other server.

## Network requests

To recolour a page, NightPages needs to read the page's style sheets. Browsers don't let extensions read style sheets loaded from another address, so NightPages downloads those same files again, from the same addresses the page itself just used, usually straight from the browser's cache. It does the same for small images (to see whether a dark logo would disappear on a dark background). These requests are sent **without cookies**, contain nothing but the file's address, and their contents are only used on your device to work out colours.

## What stays on your device

- **Settings.** Your theme, schedule, site lists and site fixes are kept in the browser's extension storage. If you use your browser's sync (Chrome Sync or Firefox Sync) and leave "Sync settings" on, the browser syncs them between your own devices; NightPages never receives them anywhere. In Safari, or with "Sync settings" off, they stay on this device.
- **Location for "sunset to sunrise".** If you enter a latitude and longitude, they are stored with your settings and used only on your device to calculate sunrise and sunset. NightPages never asks the browser for your location.
- **Time zone for "At night".** This schedule reads the time zone set on your computer and looks up its main city in a list inside the extension to calculate sunset and sunrise. Nothing is stored or sent.
- **Backups.** "Export" saves a settings file to your computer only when you click it.

## Private windows

In incognito or private windows, sites you turn on or off are remembered only in memory for that private session and are forgotten when the last private window closes. They are never added to your site list.

## Permissions

NightPages asks for access to all websites because a dark theme has to be applied while each page loads, before it first appears, without a click. It uses that access only to restyle the page in your browser and to re-read the page's own style sheets and small images as described above.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
