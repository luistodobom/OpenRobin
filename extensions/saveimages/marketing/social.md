# SaveImages: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> Spent the last few weeks building a browser extension and it's finally out 🎉
>
> SaveImages finds every image on a page, lets you filter to just the photos, and saves them in one click: as files, as one ZIP, or converted to JPG/PNG/WebP.
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> Fun part: the "Photos / Graphics / Icons" filter that other image downloaders charge for runs entirely on your computer. No AI service, just size, format and shape. The ZIP writer is under 80 lines with no dependencies.
>
> Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** SaveImages: a free, open-source alternative to Imageye that also zips and edits your images

> I used Imageye to grab pictures from pages for a while. The two features I actually wanted, the smart filter and the image editor, are part of its paid Pro plan. So I built an open-source image downloader that does all of it for free. It works in Chrome, Firefox and Safari.
>
> **Free here, Pro on Imageye**
>
> - **Smart filter.** Show only Photos, Graphics, or Icons & logos. It runs locally from each image's size, format and shape.
> - **Image editor.** Crop, rotate, flip and resize, choose the format and quality, then save or copy.
>
> **Not in Imageye at all**
>
> - **Download as one ZIP**, named after the page.
> - **Hide smaller copies.** The same picture at several sizes (thumbnails, @2x, srcset) is listed once, at its largest.
> - **Load more.** It scrolls the page once to load lazy images, then puts you back where you were.
> - **Show on page.** It scrolls to an image and outlines it.
> - **File name patterns** like `{domain}-{n}` or `{title}/{name}`.
>
> **The basics you'd expect**
>
> - Every image on the page, including CSS backgrounds, inline SVGs, lazy-loaded images and images in frames, with size and type.
> - Filters by size, type and URL (regex works), and sorting.
> - Download selected, all, or from every tab in the window.
> - Convert to JPG, PNG or WebP (WebP → JPG included).
> - Reverse image search (Google Lens, Bing, TinEye, Yandex).
> - Side panel, area capture, right-click menu, dark mode.
>
> **Privacy:** no account, no ads, no tracking. It only fetches the images you ask it to save. It's MIT licensed.
>
> **Known limitations**
>
> - It can't read the browser's own pages or extension stores.
> - Converting, zipping and editing need access to the site the images come from, so the first time it asks for that site.
> - In Safari, several images are always saved as one ZIP (Safari extensions can't save many files at once).
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages
>
> If you switch over, I'd really like to hear about any page where it misses images that another extension finds.
>
> *Not affiliated with Imageye or any other image downloader.*

## Hacker News

**Title:** Show HN: SaveImages – open-source image downloader for Chrome, Firefox and Safari
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages

**First comment** (post it immediately after submitting):

> Hi HN. SaveImages is a browser extension that lists every image on a page and lets you filter, edit and download them, alone, in bulk or as one ZIP. It replaces the image downloaders with millions of users that put the useful parts behind a subscription.
>
> **Finding images.** A script injected into every frame walks the DOM and open shadow roots. It picks the largest `srcset` candidate (by width or density), reads lazy-load attributes only when they replace a placeholder, and collects CSS backgrounds (including `::before`/`::after`), inline SVG (serialised with the `<use>` targets it references), canvases, video posters, linked full-size images, favicons and `og:image`. File sizes come from the Resource Timing API, so nothing is fetched twice.
>
> **Duplicates.** Thumbnails of the same picture (`220px-`, `-300x200`, `@2x`, size-only query parameters) collapse into the largest one.
>
> **Smart filter.** Photos, Graphics, Icons & logos are classified from dimensions, aspect ratio and format. No model and no network.
>
> **Permissions.** It only uses `activeTab` + `scripting` to read the page you clicked on. Saving original files uses `chrome.downloads` directly and needs no host access. Converting, zipping and editing need the image bytes, which the browser only gives to allowed origins, so it asks for those exact image origins at that moment (`chrome.permissions.request`). The side panel and "all tabs" ask for broader access only when you open them. In Chrome, an offscreen document does the canvas and ZIP work, because a service worker can't. The ZIP writer is a small stored-mode writer with CRC32 and no dependencies.
>
> Nothing is uploaded and it's MIT licensed. Pages where it misses images are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/DataHoarder | Saving whole galleries as one ZIP with consistent file names |
| r/webdev | Showoff Saturday thread only; technical angle (srcset, shadow DOM, Resource Timing) |
| r/graphic_design | Grabbing reference images and logos, with the editor |
| r/firefox, r/chrome, r/Safari | Check the rules first |

**Skip:** r/productivity, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
