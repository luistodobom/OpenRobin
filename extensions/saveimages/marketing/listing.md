# SaveImages: store submission text

## Chrome Web Store: Store listing tab

**Name:** SaveImages — Image Downloader
**Summary** (= manifest description, 126 chars):
Find, filter and download every image on a page: bulk save, ZIP, convert to JPG/PNG/WebP, edit and search. Free & open source.
**Category:** Tools (or Productivity › Tools)
**Language:** English

**Detailed description:**

SaveImages lists every image on the page you're viewing, including lazy-loaded pictures, CSS backgrounds, inline SVGs and images inside frames, each at its largest available size. Filter the list down to what you want and save it in one click: as separate files, as one ZIP, or converted to JPG, PNG or WebP. A built-in editor lets you crop, rotate and resize a picture before you save it.

Free and open source. No account, no ads, no tracking: nothing leaves your browser.

Features
• Finds every image: img and picture (largest srcset size), lazy-loaded images, CSS backgrounds, inline SVG, canvas, video posters, linked full-size images, favicons and sharing images, across frames and shadow DOM
• Shows width × height, file type and file size
• Smart filter: Photos, Graphics, or Icons & logos, worked out on your computer
• Hides smaller copies of the same picture and tiny tracking pixels
• Filter by size, file type, URL or alt text (with regular expressions), and sort by page order, size, type or name
• Download selected or all images, or the images in every tab of the window
• Download as one ZIP file named after the page
• Convert to JPG, PNG or WebP when saving, with a quality setting
• Image editor: crop, rotate, flip, resize, change format and quality, copy to the clipboard
• Capture any area of the page as a PNG
• Reverse image search with Google Lens, Bing, TinEye or Yandex
• Load more: scrolls the page once to load lazy images, then returns to where you were
• Show on page: scrolls to an image and outlines it
• Sub-folders and file name patterns ({domain}, {title}, {date}, {n}, {width}, {height}…)
• Small, medium and large grids, or a details list
• Works in the side panel too, following the tab you're on
• Right-click menu: save an image as JPG, PNG or WebP, edit it, search for it, or download all images on the page
• Light and dark mode

How to use: click the toolbar button or press Alt+Shift+I, then pick images and click Download.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800, in `marketing/screenshots/`):
1. `1-popup.png`: the image list over a Wikipedia article
2. `2-filters.png`: smart filter set to Photos, five selected, saving as JPG in a ZIP
3. `3-editor.png`: cropping and resizing a photo in the editor
4. `4-dark-panel.png`: the side panel in dark mode, list layout

**Promo video:** `marketing/demo-video.mp4` (upload to YouTube, then paste the link).
**Small promo tile (optional):** 440×280.

## Chrome Web Store: Privacy practices tab

**Single purpose:**
SaveImages finds the images on the web page the user is viewing and lets them filter, edit and download those images.

**activeTab:**
Gives temporary access to the current tab only when the user clicks the toolbar button, presses the keyboard shortcut or uses the right-click menu, so SaveImages can list the images on that page. Nothing runs on pages the user hasn't opened SaveImages on.

**scripting:**
Injects the image finder (`agent.js`) into the current tab's frames with `chrome.scripting.executeScript`. It reads image addresses, sizes and alt text from the page and returns the list to the popup. It also runs the optional page actions the user starts: "Load more" (scrolls down once and back to load lazy images), "Show on page" (scrolls to an image and outlines it) and "Capture area" (draws a selection box). It does not read form fields, cookies or page text other than image alt text and the page title.

**downloads:**
Saves the images the user picks with `chrome.downloads.download`, into the default download folder or the sub-folder they set, with the file names they chose. An `onDeterminingFilename` listener applies those names to the extension's own downloads only.

**storage:**
Stores the user's settings (filters, layout, sort order, folder and file-name pattern, convert format) with `chrome.storage.sync`, and passes a large image between the popup and the editor with `chrome.storage.session`.

**contextMenus:**
Adds right-click items on images ("Save image as JPG/PNG/WebP", "Edit image", "Search image with…") and on pages ("Download all images", "Capture an area").

**sidePanel:**
Lets the user open the same image list in Chrome's side panel, where it stays open and follows the active tab.

**offscreen:**
Service workers have no DOM or canvas. An offscreen document (reasons `BLOBS` and `DOM_PARSER`) converts images to JPG, PNG or WebP, builds ZIP files and crops area captures, then hands back a blob URL for `chrome.downloads` to save. It never loads remote pages.

**Host permission (optional `<all_urls>`):**
Optional and never requested at install. SaveImages asks with `chrome.permissions.request` only when the user starts something that needs it, and only for the sites involved:
- Converting, ZIP and the editor need the image's pixels, which the browser only shares with allowed sites, so SaveImages asks for the sites the images come from (for example `https://upload.wikimedia.org/*`).
- The side panel and "Download from all tabs" need to read tabs without a click on the toolbar button, so they ask for the site or for all sites.
Saving original files needs no host permission. The user can remove this access at any time on the options page or in Chrome's extension settings.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/saveimages/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

## Chrome Web Store: Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

---

## Firefox Add-ons (AMO)

**Upload:** `dist/saveimages-firefox.zip`, "On this site" (listed).
**Name:** SaveImages — Image Downloader
**Add-on URL:** saveimages
**Summary:**
Find, filter and download every image on a page: bulk save, ZIP, convert to JPG/PNG/WebP, edit and search. Free & open source.
**Categories:** Photos, Music & Videos; Download Management
**License:** MIT License
**Privacy policy:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/saveimages/PRIVACY.md
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Do you use a minifier, bundler or other tool?** No. The files in the package are the source files.
**Notes to reviewer:** No build step beyond copying files and adjusting the manifest (`scripts/build.mjs`). Images are only fetched when the user converts, zips or edits them, and only from sites the user allows when asked.

**Description:**

SaveImages lists every image on the page you're viewing, including lazy-loaded pictures, CSS backgrounds, inline SVGs and images inside frames, each at its largest available size. Filter the list down to what you want and save it in one click: as separate files, as one ZIP, or converted to JPG, PNG or WebP. A built-in editor lets you crop, rotate and resize a picture before you save it.

Free and open source. No account, no ads, no tracking: nothing leaves your browser.

Features
• Finds every image: img and picture (largest srcset size), lazy-loaded images, CSS backgrounds, inline SVG, canvas, video posters, linked full-size images, favicons and sharing images, across frames and shadow DOM
• Shows width × height, file type and file size
• Smart filter: Photos, Graphics, or Icons & logos, worked out on your computer
• Hides smaller copies of the same picture and tiny tracking pixels
• Filter by size, file type, URL or alt text (with regular expressions), and sort by page order, size, type or name
• Download selected or all images, or the images in every tab of the window
• Download as one ZIP file named after the page
• Convert to JPG, PNG or WebP when saving, with a quality setting
• Image editor: crop, rotate, flip, resize, change format and quality, copy to the clipboard
• Capture any area of the page as a PNG
• Reverse image search with Google Lens, Bing, TinEye or Yandex
• Load more: scrolls the page once to load lazy images, then returns to where you were
• Show on page: scrolls to an image and outlines it
• Sub-folders and file name patterns
• Opens in Firefox's sidebar too
• Right-click menu: save an image as JPG, PNG or WebP, edit it, search for it, or download all images on the page
• Light and dark mode

How to use: click the toolbar button or press Alt+Shift+I, then pick images and click Download.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages

**Screenshots:** the same four PNGs.

---

## Safari / App Store Connect

**App name:** SaveImages — Image Downloader
**Subtitle** (30 chars max): Save every image on a page
**Bundle ID:** io.github.luistodobom.SaveImages
**Category:** Utilities (secondary: Productivity)
**Keywords** (100 chars max): image downloader,save images,bulk download,zip,webp to jpg,convert,photos,extension,safari
**Price:** Free
**App Privacy:** Data Not Collected
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/saveimages/PRIVACY.md
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Marketing URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/saveimages
**Screenshots:** the four 1280×800 PNGs (Mac app screenshots accept 1280×800).

**Description:**

SaveImages is a Safari extension that lists every image on the page you're viewing, including lazy-loaded pictures, CSS backgrounds, inline SVGs and images inside frames, each at its largest available size. Filter the list down to what you want and save it: one image as a file, several as one ZIP, converted to JPG, PNG or WebP if you like. A built-in editor lets you crop, rotate and resize a picture before you save it.

Free and open source. No account, no ads, no tracking: nothing leaves your Mac.

• Smart filter: Photos, Graphics, or Icons & logos
• Filter by size, file type, URL or alt text; sort by page order, size, type or name
• Save as ZIP, convert to JPG, PNG or WebP
• Image editor: crop, rotate, flip, resize
• Capture any area of the page
• Reverse image search with Google Lens, Bing, TinEye or Yandex
• Right-click menu on images and pages
• Light and dark mode

To turn it on, open Safari › Settings › Extensions and tick SaveImages.

**Review note:**
SaveImages is a Safari Web Extension. The macOS app is only the container that Safari requires: it shows how to turn the extension on in Safari Settings. All features are in the extension. To test: enable SaveImages in Safari › Settings › Extensions, open any page with pictures (for example https://en.wikipedia.org/wiki/Hummingbird), click the SaveImages toolbar button and allow access to the site when Safari asks. Saving needs access to the site the images come from, because Safari extensions save files by reading the image first.
