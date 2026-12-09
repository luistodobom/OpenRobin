# ReadRSS: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> RSS never died, it just got stuck behind accounts and paywalls.
>
> ReadRSS is a feed reader that lives in your browser toolbar. Click Follow on any site, YouTube channel or GitHub repo, and new posts show up with an unread count.
>
> Free, open source, no account, no server.
>
> [STORE LINK]

Optional reply:

> Everything paid in the big feed reader extension is free here: keyword rules, a duplicate filter, notes, 1-minute checks, text to speech, CSV export.
>
> Feeds are fetched straight from each site, with ETag/Last-Modified so checks are tiny.
>
> Code: github.com/luistodobom/OpenRobin

## Reddit

**Title:** ReadRSS: a free, open-source RSS reader extension with no account (alternative to RSS Feed Reader / Feeder)

> I liked the "RSS Feed Reader" extension, but it keeps pointing you to a feeder.co account, and the features I wanted (keyword rules, the duplicate filter, faster updates) are on its paid plans. So I built an open-source alternative that does all of it locally, for free. It works in Chrome, Firefox and Safari.
>
> **Free here, paid in RSS Feed Reader**
>
> - **Rules.** Hide, highlight, star, mark read or get notified about posts that match keywords or a regex, in all feeds, one folder or one feed.
> - **Duplicate filter.** The same story from three feeds shows up once.
> - **Checks every minute** if you want, no feed limit, and keep as many posts as you like.
> - **Notes** on posts, **compact mode**, **CSV export**.
> - **Listen** to a post with on-device text to speech.
>
> **Not in RSS Feed Reader at all**
>
> - **No account and no server.** Your browser fetches each feed straight from the site, so nobody else sees what you read.
> - **Per-site access.** It asks for access to the sites you follow, not to every site.
> - **Full article** for feeds that only publish a summary.
> - **Tracking pixels stripped** from posts, and an option to not load remote images.
>
> **The basics you'd expect**
>
> - Spots feeds on the current site; follow in one click or from the right-click menu.
> - RSS, Atom, JSON Feed, plus YouTube, subreddits, GitHub releases, Mastodon, Bluesky and Google News searches.
> - Popup with unread posts, badge, full-page reader, folders, stars, keyboard shortcuts.
> - Notifications, OPML import/export, light and dark mode.
>
> **Privacy:** no account, no ads, no tracking, no analytics. It's MIT licensed.
>
> **Known limitations**
>
> - Reddit sometimes blocks automated feed requests, so subreddit feeds can fail for a while.
> - Safari has no notifications API, so no notifications there.
> - Sites without a feed can't be followed (it doesn't scrape pages).
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/readrss
>
> If you're moving from another reader, export OPML there and import it in Settings. I'd love to hear about any feed that doesn't parse.
>
> *Not affiliated with Feeder.*

## Hacker News

**Title:** Show HN: ReadRSS – An RSS reader browser extension with no account or server
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/readrss

**First comment** (post it immediately after submitting):

> Hi HN. ReadRSS is a feed reader that runs entirely in the browser (Chrome, Firefox, Safari). Click Follow on a site and its posts land in a toolbar popup and a full-page reader. I built it as a free alternative to the popular "RSS Feed Reader" extension, whose rules, duplicate filter and fast updates are paid and which nudges you toward an account.
>
> **No server.** The extension's background script fetches feeds directly from each site. Host access is optional and requested per site when you follow it, so the install prompt asks for nothing scary. Requests are conditional (ETag / Last-Modified), run four at a time, and back off for feeds that keep failing.
>
> **Parsing.** Chrome's MV3 service worker has no DOMParser, so there's a small dependency-free XML parser that handles RSS 0.9x/1.0/2.0, Atom, JSON Feed, Media RSS, `xml:base` and non-UTF-8 charsets.
>
> **Discovery.** It reads `<link rel="alternate">`, maps known sites (YouTube channel pages, subreddits, GitHub repos, Mastodon and Bluesky profiles, Medium, Substack) to their feed URLs, and as a last resort probes a few common paths on the same origin.
>
> **Reading.** Post HTML goes through an allow-list sanitizer that also drops tracking pixels. "Full article" runs a small readability-style extractor on the original page. Listen uses `speechSynthesis`, so text to speech stays on the device.
>
> Everything is stored in IndexedDB. MIT licensed. Feeds that break it are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/rss. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/chrome_extensions | "I built this", the paid-features-for-free angle |
| r/selfhosted | Check the rules first; angle: a reader with no server at all |
| r/opensource | Lead with the code and the MIT licence |
| r/SideProject | "I built this" |
| r/coolgithubprojects | Link straight to the repo |
| r/firefox, r/chrome | Check the rules first |
| r/webdev | Showoff Saturday thread only; technical angle (feed parsing in a service worker) |

**Skip:** r/privacy, r/productivity and r/InternetIsBeautiful. They usually remove self-promotion.
