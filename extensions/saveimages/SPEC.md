# SaveImages: spec

An open-source replacement for two popular image downloaders. SaveImages is not affiliated with either.

## Incumbents

| | Image downloader – Imageye | Image Downloader – Save pictures |
|---|---|---|
| Store | [agionbommeaifngbhincahgmoflcikhm](https://chromewebstore.google.com/detail/image-downloader-imageye/agionbommeaifngbhincahgmoflcikhm) | [daeljdgmllhgmbdkpgnaojldjkdgkbjg](https://chromewebstore.google.com/detail/image-downloader-save-pic/daeljdgmllhgmbdkpgnaojldjkdgkbjg) |
| Users / rating | ~2M, 4.8★ (16.9K) | ~300K, 4.8★ (1.6K) |
| Price | Free core + **Imageye Pro** (monthly or lifetime): Smart Filter, Image Studio | Free |
| Data disclosure | declares handling PII and payment info | declares handling web history |

### Their features (from the public store listings)

**Free (one or both):**
- Find all images on the page; view each image's size.
- Filter by width and height, by URL, by file type.
- Sort by position on the page.
- Select specific images, Select all, download several at once.
- Download from several tabs in one click.
- Choose a download folder (a sub-folder for the images).
- Copy the original image URL.
- Convert WebP to JPG; convert to WebP, JPG or PNG.
- Reverse image search.
- Layout options (e.g. two columns).
- Use from Chrome's side panel.
- Capture a selected area of the page (beta).
- Works on big sites (Instagram, Facebook, Pinterest).

**Paid (Imageye Pro):**
- Smart Filter (filter images by what they are).
- Image Studio (edit images before saving).

## Our features

Must-have = M, later = L.

### Parity
- M Finds `<img>` (largest `srcset` candidate), `<picture>`, lazy-load attributes (`data-src`, `data-srcset`, …), CSS background images (incl. `::before`/`::after`), inline `<svg>`, `<video poster>`, `<input type=image>`, linked images (`<a href>` to an image file, usually the full-size one), favicons and `og:image`, open shadow roots and all frames.
- M Shows width × height and file type for every image; file size when the browser knows it.
- M Filters: minimum/maximum width and height, URL text, file type (JPG, PNG, GIF, WebP, AVIF, SVG, ICO, BMP).
- M Sort by position on page (default), size, file type, or name.
- M Select by click, shift-click ranges, Select all, invert; download selected or all shown.
- M Download from all tabs in the current window.
- M Sub-folder for downloads, with placeholders (`{domain}`, `{title}`, `{date}`).
- M Copy image URL, open image in a new tab, download a single image.
- M Convert on download to JPG, PNG or WebP (WebP → JPG included).
- M Reverse image search: Google Lens, Bing, TinEye, Yandex (setting picks the default).
- M Layouts: small, medium and large grid, and a details list.
- M Side panel (Chrome `sidePanel`, Firefox sidebar). It follows the active tab.
- M Capture a selected area of the page as PNG.
- M Right-click menu on images and pages.

### Paid made free
- M **Smart filter**: "Photos", "Graphics" and "Icons & logos", classified locally from size, format and shape (no AI service, nothing sent anywhere). Also "Hide duplicates".
- M **Image editor**: crop, rotate, flip, resize, convert format and quality, then save.

### Improvements
- M **Download as ZIP** (one file, named after the page).
- M **Load more images**: scrolls the page once to trigger lazy loading, then puts the scroll position back.
- M **Show on page**: scrolls to the image on the page and outlines it.
- M File name patterns (`{name}`, `{n}`, `{title}`, `{domain}`, `{date}`, `{width}`, `{height}`).
- M Private by construction: no network requests except fetching the images the user asked to save, and opening a search engine the user picked.
- L Download history.

## Main action and defaults

- **Toolbar button** opens the popup: all images on the page **in page order**, with tiny images (16 px or less: tracking pixels, spacers) hidden, and none selected. The main button reads "Download all N" until something is selected, then "Download N".
- Keyboard shortcut: `Alt+Shift+I` opens the popup.
- Defaults: save as original files (no conversion, no ZIP, no extra permission), no sub-folder, original file names, no Save As dialog, layout medium grid, reverse search Google Lens.

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Read the images of the tab the user opened SaveImages on, only after a click. |
| `scripting` | Inject the image finder into that tab. |
| `downloads` | Save the images (Chrome, Firefox). |
| `storage` | Settings and filters. |
| `contextMenus` | "Download all images", "Save image as JPG/PNG/WebP", "Search image", "Edit image". |
| `sidePanel` (Chrome only) | Open the image list in the side panel. |
| `offscreen` (Chrome only) | Create blob URLs for ZIP and converted files (service workers can't). |
| optional host access | Asked for only when needed: converting, ZIP and editing need to read the image bytes (asked per image site); the side panel and "all tabs" need to read other tabs (asked per site or once for all sites). |

Per browser:
- **Firefox:** no `sidePanel`/`offscreen`; uses `sidebar_action` and the event page's DOM.
- **Safari:** no `downloads` API. Saving goes through `<a download>` from an extension page, which needs the image bytes, so Safari always asks for image-site access when saving and saves several images as one ZIP. No side panel.

## Test sites (real, public)

1. https://en.wikipedia.org/wiki/Lighthouse (article, srcset)
2. https://www.flickr.com/explore (photo grid, lazy loading; Unsplash was dropped: it shows headless Chrome an "Access Denied" page)
3. https://www.nasa.gov/image-of-the-day/ (large photos)
4. https://developer.mozilla.org/en-US/docs/Web/HTML/Element/img (docs, SVG)
5. https://github.com/ (dark, SVG and backgrounds)
6. https://www.pinterest.com/ideas/ (feed, heavy JS)
7. https://news.ycombinator.com/ (almost no images; GIF spacer)
8. https://www.bbc.com/news (long page, banners, lazy loading)
9. https://commons.wikimedia.org/wiki/Main_Page (linked full-size images)
10. https://www.apple.com/ (heavy JS, background images, picture)

## Open questions (defaults chosen; easy to change)

- Name "SaveImages" and slug `saveimages`, as given.
- Shortcut `Alt+Shift+I`.
- Tiny images (≤ 16 px) hidden by default.
