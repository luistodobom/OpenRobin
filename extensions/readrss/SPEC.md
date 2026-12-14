# ReadRSS: spec

## The incumbent

**RSS Feed Reader** by Feeder (Really Simple AB): <https://chromewebstore.google.com/detail/rss-feed-reader/pnjaodmkngahhkoihejjehlcdlnohgmp>

- About 500,000 Chrome users, rated 4.1 from 7.4K ratings. Also available for Edge and Firefox.
- The extension is free, but it nudges you to a feeder.co account. Paid plans: Plus $9.99/mo ($7.99/mo yearly), Professional $19.99/user/mo, and Enterprise.

### Free tier
- Spot a feed on the current site (the toolbar button gets a green plus), then follow it from the popup.
- "Follow this page" from the right-click menu.
- A popup that lists unread posts, and a full-page reader.
- An unread count on the toolbar button.
- Folders with drag-and-drop ordering, and per-feed settings (rename the feed, number of posts shown).
- Desktop notifications for new posts, on for everything or per feed, with an optional sound.
- Mark all as read and reload feeds; old posts can be marked read automatically.
- Export your feeds for backup or for another reader, and import feeds from another reader.
- Light and dark themes that follow the OS.
- Keyboard navigation.
- RSS and Atom, plus YouTube, Mastodon, Bluesky, Google News and Google Alerts sources.
- Limits: 200 feeds, 50 posts kept per feed, updates every 30 minutes to 2 hours (the extension's local mode says 10 minutes).

### Paid tiers (Plus / Professional)
- Updates every 5 minutes or every minute; new posts appear without reloading.
- More posts kept per feed (100 / 1,000) and more feeds (2,500 / 10,000).
- **Rules and filters:** hide, tag (highlight) or alert on posts that match keywords.
- **Duplicate filter:** hides a story already seen in another feed.
- Notes and annotations on posts.
- Compact mode.
- CSV export of posts.
- Listen to articles (text to speech).
- Translation and AI summaries, which are server-side.
- Email alerts, team sharing, Slack and webhook integrations, and public dashboards, all of which need Feeder's servers.

## Our feature list

Legend: **M** = must-have for 1.0, **L** = later.

### Parity
- **M** Feed discovery on the current page from `<link rel="alternate">`, common paths (`/feed`, `/rss.xml`, `/atom.xml`, `/index.xml`, `/feed.xml`) and known sites (YouTube channel, subreddit, GitHub repo). The popup shows **Follow**.
- **M** Right-click menu: "Follow this site" on a page, and "Follow feed" on a link to a feed.
- **M** A popup with unread posts. Clicking a post opens it and marks it read. Also: Mark all as read, Refresh, Open reader, Settings.
- **M** A full-page reader (`reader.html`) shaped like `chrome://history`: search pill, left nav (All, Unread, Starred, folders, feeds), a post list and a reading pane.
- **M** An unread count on the toolbar button (can be turned off).
- **M** Folders: create, rename, delete, and move feeds between them by dragging or with a menu.
- **M** Per-feed settings: rename, folder, notifications on or off, open the site, unfollow.
- **M** Desktop notifications for new posts, global or per feed, with an optional sound. Hidden in Safari, which has no notifications API.
- **M** Mark all read, either globally or per feed or folder.
- **M** Automatically mark posts older than N days as read.
- **M** OPML import and export.
- **M** Light and dark mode that follows the browser.
- **M** Keyboard shortcuts in the reader (j/k, o, m, s, Shift+A, r, /, ?), plus a browser shortcut to open the popup.
- **M** RSS 2.0, RSS 1.0 (RDF), Atom and JSON Feed.
- **M** Helpers for YouTube, Reddit, GitHub, Mastodon, Bluesky and Google News search. Google Alerts already produces RSS.

### Paid features made free
- **M** Update interval down to **1 minute** (1, 5, 10, 15, 30 or 60 minutes, 3 hours). Default: 10 minutes.
- **M** No feed limit. Keep 50, 100, 200, 500 or 1,000 posts per feed, or all of them (default 200). Starred posts are never removed.
- **M** **Rules:** if a post's title, content, author or link contains a phrase or matches a regex (in all feeds, one folder or one feed), then hide it, highlight it, notify, mark it read or star it. Rules apply to new posts, and you can apply them to existing posts too.
- **M** **Duplicate filter** (on by default): a post whose link matches one already stored from another feed is hidden. Posts without a link are matched by title.
- **M** **Notes** on any post.
- **M** **Compact mode**: a one-line list density.
- **M** **CSV export** of the posts in the current view.
- **M** **Listen** to a post with on-device text to speech (`speechSynthesis`).
- **L** Translation and summaries with Chrome's on-device AI APIs (`Translator`, `Summarizer`), hidden where they're unavailable.
- **Out of scope:** email newsletters, email alerts, team features and integrations. These need a server, which goes against the "private by construction" principle.

### Improvements over the original
1. **No account, no server.** Feeds are fetched directly from the sites by your browser, not through a third party, so nobody learns what you read.
2. **Per-site permission.** We ask for access only to the sites you follow (Feeder asks to read every site), and there's an optional "allow all sites" switch.
3. **Full article view:** "Load full article" pulls the main text of the original page into the reading pane, for feeds that only publish summaries.
4. **Polite fetching:** conditional requests (ETag / Last-Modified), so unchanged feeds cost almost nothing.
5. **Tracking-pixel blocking** in posts, and an option to not load remote images at all.

## Main action and defaults
- **Main action:** click the toolbar button to open the popup, which shows unread posts plus "Follow" when the current site has a feed. Shortcut: Alt+Shift+R opens the popup.
- **Defaults:**

  | Setting | Default |
  |---|---|
  | Update interval | 10 min |
  | Unread badge | on |
  | Notifications | off (turn on globally or per feed) |
  | Sound | off |
  | Posts kept per feed | 200 |
  | Auto mark read | off |
  | Duplicate filter | on |
  | Open links in | background tab |
  | Load images | on (tracking pixels are always stripped) |
  | List density | comfortable |
  | Toolbar icon | black |
  | Feed indicator on every site | off (needs all-sites access) |

## Permissions

| Permission | Why |
|---|---|
| `storage`, `unlimitedStorage` | Settings in `storage.sync`. Feeds and posts in IndexedDB, which can grow past 10 MB with many feeds. |
| `alarms` | Periodic feed refresh. |
| `notifications` | New-post notifications (Chrome and Firefox). |
| `contextMenus` | "Follow this site" and "Follow feed". |
| `activeTab`, `scripting` | When you click the button or the menu item, read the current page's `<link rel="alternate">` tags and probe same-origin feed paths. Nothing else on the page is read. |
| `offscreen` (Chrome only) | Plays the optional notification sound; a service worker can't play audio. |
| `optional_host_permissions: <all_urls>` | Requested **per site** when you follow a feed (for example `https://example.com/*`), so the background can download that feed. "Allow all sites" is an optional switch. It is also needed for the optional feed indicator on every site. |

### Per browser
- **Firefox:** event page; no `offscreen`. The sound plays from the background page. Permission prompts can't be shown from the popup, so "Follow" hands off to the reader page.
- **Safari:** no `notifications` API, so notification settings are hidden. No `offscreen`.

## Real public sites to test on
1. <https://www.theverge.com/> (news, `link rel=alternate`, Atom)
2. <https://news.ycombinator.com/> (RSS at `/rss`, a plain site)
3. <https://developer.chrome.com/blog> (docs/blog, Atom)
4. <https://www.youtube.com/@Google> (YouTube channel feed, heavy JS)
5. <https://www.reddit.com/r/programming/> (`.rss` helper, sticky UI)
6. <https://github.com/microsoft/vscode/releases> (GitHub releases Atom)
7. <https://mastodon.social/@Mastodon> (Mastodon RSS)
8. <https://xkcd.com/> (classic RSS and Atom, images in content)
9. <https://daringfireball.net/> (JSON Feed and Atom, dark site)
10. <https://www.nasa.gov/> (cookie banner, long page)
11. <https://blog.python.org/> (Blogger, RSS 2.0)
12. <https://en.wikipedia.org/wiki/RSS> (no site feed, the negative case)

## Decisions taken (flag if you disagree)
- **Name:** ReadRSS (given). Slug `readrss`, gecko id `readrss@luistodobom`, Safari bundle `io.github.luistodobom.ReadRSS`.
- **Network:** the playbook says "make no network requests". An RSS reader has to download feeds, so ReadRSS fetches **only the feed and article URLs you follow, directly from those sites**, with no analytics and no third parties.
- **Private windows:** ReadRSS stores no browsing data. Following a feed is an explicit action, so it uses `"incognito": "spanning"` in all browsers. A feed followed from a private window is kept, like a bookmark.
