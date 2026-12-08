# PageToPDF: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> Spent the last few weeks building a browser extension and it's finally out 🎉
>
> PageToPDF captures an entire web page as a PDF you can actually search, with working links and page breaks that don't slice text in half.
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> Fun part: I wrote the PDF writer from scratch with no dependencies. It lays an invisible text layer over each screenshot, the same trick OCR tools use, so Ctrl+F works.
>
> Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** PageToPDF: a free, open-source alternative to GoFullPage that makes searchable PDFs

> I used GoFullPage for a while, but the features I wanted most (smart page splitting, annotations, URL/date on the PDF) are behind its Premium plan. So I built an open-source alternative that includes all of them for free, plus a few things GoFullPage doesn't do at all. It works in Chrome, Firefox and Safari.
>
> **Free here, Premium on GoFullPage**
>
> - **Smart page splitting.** It never cuts a line of text in half, and you can preview the page breaks.
> - **URL, date and page numbers** in the PDF header and footer.
> - **Draw, crop and redact.**
>
> **Not in GoFullPage at all**
>
> - **Searchable PDFs.** An invisible text layer is lined up with the screenshot, so Ctrl+F and copy/paste work.
> - **High-res capture** at 2×, 3× or 4× (Chrome).
> - **Remove backgrounds** for ink-friendly printing.
> - **Real redaction.** It removes the hidden text and links under the black box, not just the pixels.
>
> **The basics you'd expect**
>
> - Full-page capture to PNG, JPG or PDF.
> - Scrolling areas inside the page (chats, mail, web apps).
> - Sticky headers and cookie bars shown once instead of on every screen.
> - Clickable links in the PDF.
>
> **Privacy:** no account, no ads, no tracking. Captures stay in your browser. It's MIT licensed.
>
> **Known limitations**
>
> - It can't capture the browser's own pages or extension stores.
> - Text inside cross-origin iframes isn't searchable.
> - Infinite feeds stop at a configurable height limit.
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/pagetopdf
>
> If you switch over from GoFullPage, I'd really like to hear about any page where mine does worse.
>
> *Not affiliated with GoFullPage.*

## Hacker News

**Title:** Show HN: PageToPDF – Open-source full-page web capture to searchable PDF
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/pagetopdf

**First comment** (post it immediately after submitting):

> Hi HN. PageToPDF is a browser extension (Chrome, Firefox, Safari) that captures a whole web page by scrolling, screenshotting and stitching. It exports PNG, JPG, or a PDF that keeps the real text and links. I built it as a free alternative to GoFullPage, whose more useful features are paid.
>
> **Text layer.** The PDF writer is written from scratch with no dependencies. Each page is one image with invisible text on top: a Type0/Identity-H font with a ToUnicode map, in render mode 3, the same technique OCR tools use. While scrolling, the capture script records the position of every visible line of text and every link. Those boxes become the text layer and the URI annotations.
>
> **Page breaks.** It uses DOM structure (text lines, table rows, cards, code blocks) plus pixel analysis to choose cuts, so it never splits a line or a table row.
>
> **Sticky elements.** These are hidden after the first screen. Every change to the page is undone afterwards.
>
> **High-res mode (Chrome).** It uses the DevTools protocol (`Emulation.setDeviceMetricsOverride` + `Page.captureScreenshot`). That needs the `debugger` permission, which Chrome won't allow as an optional permission. It only attaches while a hi-res capture runs.
>
> **Redaction.** It removes the text layer and links under the box too, not just the pixels.
>
> Nothing is uploaded and it's MIT licensed. Pages where it breaks are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/DataHoarder | Archiving pages as searchable PDFs |
| r/webdev | Showoff Saturday thread only |
| r/javascript | Weekly showcase thread, technical angle (dependency-free PDF writer) |
| r/firefox, r/chrome | Check the rules first |

**Skip:** r/productivity, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
