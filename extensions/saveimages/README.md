# SaveImages

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that finds **every image on a page** and lets you filter them and save them in one click. It finds regular images, the largest version in a responsive `srcset`, lazy-loaded images, CSS backgrounds, inline SVGs, canvases, video posters, linked full-size images, and images inside frames and shadow DOM. You can save them as they are, convert them to JPG, PNG or WebP, or put them in a ZIP file.

It's an open replacement for Image downloader – Imageye and Image Downloader – Save pictures, with Imageye Pro's paid features included free, plus a few new ones. It isn't affiliated with either.

| | Imageye (free) | Imageye Pro | Save pictures | **SaveImages** |
|---|:-:|:-:|:-:|:-:|
| Find all images, see their size | ✓ | ✓ | ✓ | ✓ also file type and file size, plus backgrounds, SVG, canvas, frames, shadow DOM |
| Filter by width/height and URL | ✓ | ✓ | ✓ | ✓ min and max, URL text or `/regex/`, `-word` to exclude |
| Filter by file type | – | – | ✓ | ✓ JPG, PNG, GIF, WebP, AVIF, SVG, ICO, BMP |
| Select some or all, bulk download | ✓ | ✓ | ✓ | ✓ click, shift-click ranges, select all, Ctrl/⌘+A |
| Download from all tabs in the window | – | – | ✓ | ✓ |
| Download into a sub-folder | – | – | ✓ | ✓ with `{domain}`, `{title}`, `{date}` |
| Convert to JPG / PNG / WebP | ✓ | ✓ | – | ✓ for any image, JPG on white where it's transparent |
| Copy image URL, reverse image search | ✓ | ✓ | copy only | ✓ Google Lens, Bing, TinEye or Yandex |
| Layouts | ✓ | ✓ | 2 columns | ✓ small, medium, large grid, and a list with details |
| Side panel | ✓ | ✓ | – | ✓ Chrome side panel, Firefox sidebar; follows the active tab |
| Capture an area of the page | beta | beta | – | ✓ saved as PNG |
| **Smart filter** (what the image is) | – | ✓ | – | ✓ Photos, Graphics, Icons & logos, classified on your device |
| **Image editor** | – | ✓ | – | ✓ crop, rotate, flip, resize, convert, copy |
| **Download as one ZIP file** | – | – | – | ✓ |
| **Hide smaller copies** (thumbnails of the same picture) | – | – | – | ✓ |
| **Load more images** (lazy pages) | – | – | – | ✓ scrolls once, then puts the page back |
| **Show on page** | – | – | – | ✓ scrolls to the image and outlines it |
| **File name patterns** | – | – | – | ✓ `{name}`, `{n}`, `{width}`, `{height}`, `{alt}`, … |
| No account, no tracking, open source | – | – | – | ✓ |

## Install (developer mode)

Clone this repository, then:

- **Chrome**: open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. It stays installed until Firefox quits.
- **Safari** (macOS 14 or later, needs Xcode): run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **SaveImages**, and allow it on websites when Safari asks.

Click the toolbar button (or press **Alt+Shift+I**) to see the page's images, then **Download all**. Right-click an image to save it as JPG, PNG or WebP, edit it or search for it; right-click a page to capture an area or open the image list in a tab.

### Permissions, and when SaveImages asks for more

Clicking the toolbar button lets SaveImages read **that one tab**. Saving images **as they are** needs nothing else: the browser downloads them straight from the site. A few features need to read the **image files themselves**. SaveImages asks for access only to the sites those images come from, the first time you use one of these features:

- converting to JPG/PNG/WebP, making a ZIP file and the image editor;
- the side panel (which follows whichever tab you switch to) and **all tabs** (these ask once for all sites).

You can see and remove this access under Settings → Site access.

### Browser differences

Chrome, Firefox and Safari share one code base. `scripts/build.mjs` writes a manifest for each browser, and `extension/lib/platform.js` detects which features are available:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Find, filter, select, convert, ZIP, editor, area capture | ✓ | ✓ | ✓ |
| Side panel | ✓ side panel | ✓ sidebar | – |
| Download straight from the site, sub-folder, “Ask where to save” | ✓ | ✓ | – (no downloads API: images are read and saved through a link, several at once as one ZIP) |
| Convert to WebP | ✓ | ✓ | – (Safari can't encode WebP) |
| Change the keyboard shortcut | ✓ | ✓ | – |

### Incognito and private windows

SaveImages does nothing in incognito windows until you allow it (`chrome://extensions` → **Details** → **Allow in Incognito**). It runs in *split* incognito mode, so images saved from an incognito window go to incognito's own downloads list and don't appear in your regular profile. In Firefox (**Run in Private Windows**), images saved from a private window are saved as private downloads. SaveImages keeps no other data.

## How it works

- **`extension/agent.js`** is injected into every frame of the tab when you open SaveImages. It walks the DOM (and open shadow roots) in page order and collects `<img>` (`currentSrc`, the largest `srcset` candidate, lazy-load attributes like `data-src`), `<picture>` sources, computed CSS `background-image` (also on `::before`/`::after`), inline `<svg>` (serialised with the symbols it `<use>`s), `<canvas>`, video posters, image inputs, links to image files, favicons and `og:image`. `blob:` images are turned into data URLs, because they only exist inside the page. It only reads; "Show on page", the area selector and "Load more images" add a temporary overlay or scroll, and put everything back.
- **`extension/pages/images.js`** is the list: the popup, the side panel (`?panel=1`) and a tab (`?tab=<id>`) are the same page. Every image is loaded once, which gives its real size for the filters. **`extension/lib/images.js`** has the smart filter, duplicate grouping (Wikipedia `220px-` thumbnails, WordPress `-300x200`, `@2x`, size-only query parameters), filters, sorting and file names.
- **`extension/background.js`** saves. Original files go straight to `chrome.downloads`, so no extra permission is needed. Converting and ZIP files need a DOM, so in Chrome they run in an offscreen document and in Firefox in the background page (`pages/offscreen-tasks.js` → `lib/save.js`). **`lib/zip.js`** is a small ZIP writer with no dependencies (stored entries: images are already compressed). Area capture uses `captureVisibleTab` and crops it.
- **`extension/pages/studio.js`** is the image editor (crop, rotate, flip, resize, convert, copy).

## Development

```bash
npm install
npx playwright install chromium
node test/unit.mjs          # duplicates, smart filter, filters, names, ZIP (no browser)
node test/run.mjs           # Chromium: finding, saving, converting, ZIP, area capture, right-click, the list, settings and editor pages (light/dark screenshots in test/out/ui)
node test/run.mjs --web     # also 10 real sites (test/sites.json): find, list, save, ZIP; screenshots in test/out/web
node test/shipped.mjs       # the real manifest without host access: what works, and what asks
node test/firefox.mjs       # Firefox over WebDriver BiDi: finding, saving, ZIP, area capture, pages, private windows
npm test                    # unit + run + shipped
npm run package             # dist/saveimages-chrome.zip (Chrome Web Store) and dist/saveimages-firefox.zip (addons.mozilla.org)
npm run safari              # build and open the Safari app (for the App Store, archive safari/SaveImages in Xcode with your team)
npm run icons               # PNG icons from extension/icons/*.svg
npm run screenshots         # store screenshots (1280×800) → marketing/screenshots/
npm run video               # demo video (1920×1080, needs ffmpeg) → marketing/demo-video.mp4
```

Everything for store listings and launch posts lives in [`marketing/`](marketing): the listing text and permission justifications (`listing.md`), screenshots, the demo video and the social posts (`social.md`).

## Limitations

- Browsers don't let extensions read their own pages (`chrome://`, `about:`), their extension stores, or the built-in PDF viewer.
- Images inside cross-origin iframes are found only when SaveImages has access to that frame's site (with the toolbar click it has access to the tab's own site).
- Some sites refuse to serve images to other sites ("hotlink protection"). Their thumbnails may not show in the list, and those images are hidden.
- Converting keeps only the first frame of an animated GIF.
- Sizes of images that haven't finished loading show as “…”, and a minimum-size filter hides them until they load.

## License

MIT
