# ReadRSS privacy policy

_Last updated: 8 December 2026_

ReadRSS is a free, open-source RSS reader extension for Chrome, Firefox and Safari. It works entirely in your browser. There is no ReadRSS account and no ReadRSS server.

## What ReadRSS does not do

- It does not collect, store or transmit your browsing history, the pages you visit, or usage statistics.
- It has no analytics, ads or tracking, and it loads no remote code.
- It does not sell or share data with anyone. There is nothing to share: no data reaches the developer.

## Network requests

An RSS reader has to download feeds. ReadRSS makes only these requests, directly from your browser to the sites involved and never through a third party:

- **Feeds you follow**, checked at the interval you choose (every 10 minutes by default). Requests are sent without cookies and use conditional headers, so an unchanged feed costs almost nothing.
- **Feed discovery**, when you open the popup or use "Follow this site". ReadRSS reads the current page's feed links and, if there are none, checks a few common feed addresses on that same site.
- **Full articles**, only when you click "Load full article" on a post.
- **Images and site icons** in posts and lists, which load from the sites you follow. Tracking pixels are removed, and you can turn images off in Settings → Reading.
- **Google News**, only if you follow a keyword search. That feed comes from news.google.com.

## What stays on your device

- **Feeds and posts.** The feeds you follow, their posts, your read and starred state, notes, and folders are stored locally in your browser (IndexedDB and extension storage). Settings → Privacy and data → **Delete all feeds and posts** removes them. Uninstalling the extension removes them too.
- **Rules** are stored locally in extension storage.
- **Settings** are kept in the browser's extension storage. If you use your browser's sync (for example Chrome Sync or Firefox Sync), the browser may sync these settings between your own devices. ReadRSS never sees or receives them anywhere else.
- **Exports** (OPML and CSV) are saved as normal downloads on your computer.

## Private windows

ReadRSS stores no browsing data, so private windows (incognito in Chrome, private windows in Firefox and Safari) work the same as normal ones, if you allow the extension there. A feed you choose to follow from a private window is kept, like a bookmark. The same applies in all three browsers.

## Permissions

- **Site access** is requested per site when you follow a feed, so that the browser can download that feed in the background. You can instead allow all sites in Settings, which the optional "Show when a site has a feed" indicator needs. ReadRSS still downloads only the feeds you follow. With the indicator on, the only thing it reads from the pages you open is their feed links (`<link rel="alternate">`).
- **activeTab and scripting** let ReadRSS look for feed links on the current page when you click its button or right-click menu.
- **Notifications** (Chrome and Firefox) announce new posts, if you turn them on. **Alarms** schedule feed checks. **Storage and unlimited storage** keep your feeds and posts. **Context menus** add the right-click items. **Offscreen** (Chrome only) plays the optional notification sound.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
