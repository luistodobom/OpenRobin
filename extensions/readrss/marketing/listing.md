# ReadRSS: store submission text

## Chrome Web Store: Store listing tab

**Name:** ReadRSS — RSS Feed Reader
**Summary** (= manifest description, 132 characters):
Follow sites with RSS, Atom and JSON feeds and read new posts from your toolbar. Private: no account, no server. Free & open source.
**Category:** Productivity › Tools (or News & Weather)
**Language:** English

**Detailed description:**

ReadRSS puts every site you follow in one place. Click the toolbar button on any blog, news site, YouTube channel or GitHub project to follow it, and new posts show up in a popup with an unread count. A full-page reader with folders, stars and notes lets you get through them quickly.

Free and open source. No account, no ads, no tracking. Your browser fetches feeds straight from the sites you follow, and your feeds and posts never leave your computer.

Features
• Spots feeds on the site you're on and follows them in one click, or right-click "Follow this site"
• RSS, Atom and JSON Feed, plus YouTube channels, subreddits, GitHub releases, Mastodon, Bluesky, Medium, Substack and Google News searches
• A popup with your unread posts and an unread count on the toolbar button
• A full-page reader with folders, drag-and-drop ordering, search, stars, notes, and compact or comfortable lists
• Rules: hide, highlight, star, mark read or get notified about posts that match keywords or a regex
• A duplicate filter that hides the same story when it appears in several feeds
• Load the full article for feeds that only publish summaries
• Listen to any post with on-device text to speech
• Desktop notifications, per feed or for everything, with an optional sound
• Checks as often as every minute, with no limit on feeds and up to every post kept
• OPML import and export, and CSV export of posts
• Keyboard shortcuts (j/k, o, s, m, Shift+A, ?)
• Light and dark mode that follow your browser
• Asks for access only to the sites you follow, and skips tracking pixels in posts

How to use: click the toolbar button (or press Alt+Shift+R) on a site and press Follow. Open the reader from the popup, or paste any address or keywords into "Follow a site".

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/readrss

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/readrss
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800): `marketing/screenshots/1-popup.png`, `2-reader.png`, `3-rules.png`, `4-dark.png`
**Promo video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.
**Small promo tile (optional):** 440×280.

## Chrome Web Store: Privacy practices tab

**Single purpose:**
ReadRSS lets the user follow websites' RSS, Atom and JSON feeds and read their new posts in the browser.

**activeTab:**
When the user clicks the toolbar button, presses the shortcut or uses the right-click menu, ReadRSS gets temporary access to the current tab so it can look for that site's feed links. Nothing else on the page is read or stored.

**scripting:**
Runs a small discovery function (`chrome.scripting.executeScript`) in the current tab, only after the user opens the popup or picks "Follow this site". It reads the page's `<link rel="alternate">` feed tags and checks a few common feed paths on the same site (such as `/feed` or `/rss.xml`), then returns the feed addresses it found. It doesn't read the page's text, forms or cookies.

**storage:**
Saves the user's settings, folders and rules.

**unlimitedStorage:**
Posts are stored locally in IndexedDB so the reader works offline and the user can keep their whole history (the user chooses how many posts to keep per feed, up to all of them). Large collections can exceed the default quota.

**alarms:**
Checks the followed feeds for new posts on the schedule the user picks (every 1 minute to every 3 hours).

**notifications:**
Shows a desktop notification for new posts, only if the user turns notifications on (off by default), either for all feeds, for chosen feeds or through a rule.

**contextMenus:**
Adds "Follow this site with ReadRSS" to the page's right-click menu, "Follow this feed with ReadRSS" to links, and "Open ReadRSS", "Check feeds now" and "Mark all as read" to the toolbar button's menu.

**offscreen:**
Plays the optional new-post sound. A service worker can't play audio, so a hidden offscreen document plays a short chime with the Web Audio API and closes. Used only if the user turns the sound on (off by default).

**Host permission (optional `<all_urls>`):**
Optional and never requested at install. When the user follows a site, ReadRSS asks for access to that one site only (for example `*://*.theverge.com/*`), so the browser can download its feed in the background. Feeds are fetched directly from the site; there is no ReadRSS server. A switch on the settings page lets the user allow all sites at once instead, and remove access at any time.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/readrss/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

## Chrome Web Store: Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

## Firefox Add-ons (AMO)

Upload `dist/readrss-firefox.zip` (from `npm run package`). The manifest already declares `data_collection_permissions: none`.

**Name:** ReadRSS — RSS Feed Reader
**Summary** (≤250 characters):
Follow sites with RSS, Atom and JSON feeds and read new posts from your toolbar. Rules, notes, full articles and text to speech included. Private: no account, no server. Free and open source.
**Categories:** Feeds, News & Blogs; Productivity
**License:** MIT
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/readrss
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy:** paste the text of `PRIVACY.md`.
**Does the code use a minifier, bundler or other generator?** No. Source is submitted as is.

**Description:** use the Chrome description above, with these changes:
- In "How to use", change "Alt+Shift+R" to "Alt+Shift+R (change it in Add-ons → Manage Extension Shortcuts)".
- Add: "In Firefox, following a site opens the reader so Firefox can ask for access to that site."

**Notes to reviewer:**
> No build step: the uploaded files are the source. Feeds are fetched with `fetch()` from the background page, only from sites the user has followed and granted access to (optional host permissions requested per site). The XML parser is in `lib/xml.js` because it must also run in Chrome's service worker, which has no DOMParser. Post HTML is sanitized by an allow-list in `pages/sanitize.js` before it is inserted.

## Safari / App Store Connect

Build with `npm run safari` (generates the Xcode project), then archive and upload from Xcode with your Apple Developer account.

**Name:** ReadRSS
**Subtitle** (≤30): RSS reader in your toolbar
**Keywords** (≤100): rss,feed,reader,atom,news,blog,youtube,opml,subscribe,follow,unread,headlines
**Category:** Productivity (secondary: News)
**Price:** Free
**App Privacy:** Data Not Collected
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Marketing URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/readrss
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/readrss/PRIVACY.md
**Screenshots:** the four 1280×800 files in `marketing/screenshots/` (Mac App Store accepts 1280×800).

**Description:** use the Chrome description above, minus these bullets, because Safari has no notifications API and doesn't let users change extension shortcuts:
- "Desktop notifications, per feed or for everything, with an optional sound"
- the "(or press Alt+Shift+R)" part of "How to use"

Add at the end: "After installing, open Safari → Settings → Extensions and turn on ReadRSS."

**Review notes:**
> ReadRSS is a Safari Web Extension. The macOS app is only the container that Safari requires: it shows how to enable the extension in Safari Settings and has no other functionality. To test: enable ReadRSS in Safari → Settings → Extensions, open https://blog.rust-lang.org/, click the ReadRSS toolbar button and press Follow (allow access to the site when Safari asks). New posts appear in the popup; "Open reader" shows the full reader. No account or sign-in is needed.
