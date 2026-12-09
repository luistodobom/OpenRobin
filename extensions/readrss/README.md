# ReadRSS

Follow the sites you like and read their new posts from the toolbar. ReadRSS spots the RSS, Atom or JSON feed of the site you're on, follows it in one click, shows unread posts in a popup and in a full reader, and can notify you when something new arrives. It also works with YouTube channels, GitHub releases, Mastodon, Bluesky, subreddits and Google News searches. There is no account and no server: your browser fetches the feeds directly from the sites, and everything stays on your device.

It's an open-source alternative to Feeder's **RSS Feed Reader** extension, with every paid-plan feature that makes sense in a browser included for free. Not affiliated with Feeder.

| | RSS Feed Reader (free) | RSS Feed Reader (Plus / Professional) | **ReadRSS** |
|---|---|---|---|
| Spot feeds on the current site, follow in one click | ✓ | ✓ | ✓ |
| Popup with unread posts, full-page reader, unread badge | ✓ | ✓ | ✓ |
| Folders, rename feeds, mark all as read | ✓ | ✓ | ✓ |
| Desktop notifications (global or per feed), sound | ✓ | ✓ | ✓ |
| OPML import and export | ✓ | ✓ | ✓ |
| YouTube, Mastodon, Bluesky, Google News sources | ✓ | ✓ | ✓ |
| Feeds you can follow | 200 | 2,500 / 10,000 | **No limit** |
| Fastest update interval | 30 min | 5 min / 1 min | **1 min** |
| Posts kept per feed | 50 | 100 / 1,000 | **Up to all** |
| Rules: hide, highlight, star, mark read or notify on keywords or regex | – | ✓ | ✓ |
| Duplicate filter across feeds | – | Professional | ✓ |
| Notes on posts | – | ✓ | ✓ |
| Compact list mode | – | ✓ | ✓ |
| CSV export of posts | – | ✓ | ✓ |
| Listen to a post (text to speech) | – | Professional | ✓ (on device) |
| Load the full article for summary-only feeds | – | – | ✓ |
| Works without an account; feeds fetched directly, no third-party server | – | – | ✓ |
| Asks for access only to the sites you follow | – | – | ✓ |
| Conditional requests (ETag / Last-Modified), so checks are light | – | – | ✓ |
| Strips tracking pixels from posts | – | – | ✓ |
| Open source | – | – | ✓ |

Server-side features of the original (email alerts, newsletters, team sharing, Slack and webhook integrations, AI summaries) are out of scope, because ReadRSS has no server.

## Install (developer mode)

**Chrome:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the `extensions/readrss/extension` folder. After pulling changes, click the reload icon on the ReadRSS card.

**Firefox:** run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`.

**Safari:** run `npm run safari`, which builds `dist/safari`, compiles the wrapper app (ad-hoc signed) and opens it. Then, in Safari:
1. Settings → Advanced → turn on **Show features for web developers**.
2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off every time it quits.
3. Settings → Extensions → turn on **ReadRSS**.

### How to use
- **Follow a site:** open it and click the ReadRSS button. If the site has a feed, the popup shows it with a **Follow** button. You can also right-click a page (**Follow this site with ReadRSS**) or a link to a feed (**Follow this feed**), or use **Follow a site** in the reader, which takes an address, a YouTube channel, `r/subreddit`, `@user@server`, a GitHub repository or plain keywords (for Google News).
- **Read:** the popup lists unread posts, and clicking one opens it in a background tab. **Alt+Shift+R** opens the popup from anywhere. The reader (the inbox icon in the popup) has the full view: folders, search, starred posts, notes, a reading pane with **Load full article** and **Listen**, and keyboard shortcuts (`j`/`k`, `s`, `m`, `o`, `Shift+A`, and `?` for the full list).
- **Organise:** right-click a feed in the reader's sidebar, or use the pencil button above the list, to rename it, move it to a folder, turn on notifications or unfollow it. You can drag feeds onto folders.
- **Rules:** Settings → Rules. For example: "if Title contains *sponsored* in all feeds, then Hide it", or "if Title or content matches regex `\bRust\b` in folder *Dev*, then Notify me".

### Browser differences

| | Chrome | Firefox | Safari |
|---|---|---|---|
| Notifications and sound | ✓ (the sound plays from an offscreen document) | ✓ (the sound plays from the background page) | – (no notifications API; the settings are hidden) |
| Follow from the popup | ✓ | Opens the reader to show the permission prompt, because Firefox closes popups when a prompt opens | ✓ |
| Change the keyboard shortcut | `chrome://extensions/shortcuts` | Add-ons manager → Manage Extension Shortcuts | Not possible |
| Background | Service worker | Event page | Service worker |

Everything is feature-detected in `extension/lib/platform.js`. What a browser can't do is hidden, not broken.

### Incognito and private windows
ReadRSS stores no browsing data, so it uses one shared ("spanning") instance in every browser. If you allow it in private windows, a feed you follow from one is kept like a bookmark. Feeds are always fetched without cookies (`credentials: 'omit'`), so following a site doesn't reveal your login to it.

## How it works
- `extension/background.js`: the refresh alarm, unread badge, notifications, right-click menu, feed indicator, and the message API the pages use.
- `extension/lib/core.js`: following feeds, conditional fetching, merging new posts (dedupe, rules, auto-read), trimming old posts, folders, read/star/note state.
- `extension/lib/feed.js` + `lib/xml.js`: a small, forgiving XML parser (a service worker has no `DOMParser`) and the RSS 0.9x/1.0/2.0, Atom and JSON Feed parsers, including Media RSS, enclosures, `xml:base` and non-UTF-8 encodings.
- `extension/lib/discover.js`: finds feeds via `<link rel="alternate">`, same-origin probing of common paths (run inside the page with `activeTab`) and known URL schemes (YouTube, GitHub, Reddit, Mastodon, Bluesky, Medium, Substack, Google News).
- `extension/lib/db.js`: IndexedDB stores for feeds and posts. Only the background opens it.
- `extension/lib/rules.js`, `lib/opml.js`: rules, and OPML import/export.
- `extension/pages/popup.*`: the toolbar popup. `pages/reader.*`: the full reader. `pages/options.*`: settings, the feed list, rules and import/export.
- `extension/pages/sanitize.js`: makes post HTML safe. It uses an allow-list of tags and attributes, resolves relative URLs, strips tracking pixels, and turns video embeds into links. `pages/extract.js`: the "Load full article" extractor.
- `extension/pages/ui.css`: the shared Chrome WebUI design system, copied from PageToPDF.

## Development
```bash
npm install            # Playwright (the only dev dependency)
npm run build          # dist/chrome, dist/firefox, dist/safari
npm run package        # dist/readrss-chrome.zip, dist/readrss-firefox.zip
npm run icons          # extension/icons/*.png from the SVGs
npm test               # unit tests + end-to-end tests in Chromium (fixtures)
node test/unit.mjs --web   # also parse live feeds from real sites
node test/run.mjs --web    # also discover + follow feeds on real sites
node test/ui.mjs           # screenshots of every page, light and dark → test/out/ui
npm run test:firefox   # real Firefox over WebDriver BiDi
npm run screenshots    # marketing/screenshots (1280×800)
npm run video          # marketing/demo-video.mp4
npm run icon-preview   # marketing/icon-preview.png
npm run safari         # build and open the Safari app
```

## Limitations
- Sites that refuse automated requests or sit behind a bot wall can't be followed, because the feed has to be downloadable without cookies. Reddit, for example, often answers with 404 or 429.
- If a feed redirects to a different domain from the one you allowed, ReadRSS reports that it can't reach the feed. Use **Allow all sites** in Settings → Privacy and data, or follow the final address.
- "Load full article" uses a heuristic and can miss the text on very script-heavy pages. **Open** always shows the original.
- Feeds are checked while the browser is running. There is no server checking for you while it's closed.
- Subscriptions are stored per browser profile and aren't synced between computers. Use OPML export and import to move them.

## License
MIT. See [LICENSE](../../LICENSE).
