# NightPages

A dark mode for every website. NightPages rewrites each page's own colours into a dark (or light) theme as it loads, keeps text readable, leaves sites that are already dark alone, and switches a site's own built-in dark theme on when it has one. It runs in Chrome, Firefox and Safari, has no account, ads or tracking, and everything in it is free.

NightPages is an open-source alternative to Dark Reader and is not affiliated with it.

| | Dark Reader | **NightPages** |
|---|:-:|:-:|
| Four engines (recolour, two kinds of invert, plain dark) | ✓ | ✓ |
| Dark and light themes; brightness, contrast, sepia, grayscale | ✓ | ✓ |
| Background, text, selection and scrollbar colours | ✓ | ✓ |
| Custom font and text stroke | ✓ | ✓ |
| Site list ("only these sites" / "all except these"), with wildcards, paths and regular expressions | ✓ | ✓ |
| Per-site adjustments | ✓ | ✓ ("Only for this site", any number of sites) |
| Leaves already-dark sites alone | ✓ | ✓ with a one-click "Darken anyway" |
| Schedule: set hours, sunset to sunrise, system dark mode | ✓ | ✓, plus “at night” from your computer’s time zone, with no location to enter; set from the toolbar popup |
| Keyboard shortcuts, right-click toggle | ✓ | ✓ |
| Site fixes (custom CSS, elements to flip back) | ✓ (developer tools) | ✓ (in Settings) |
| Settings sync, import/export, reset | ✓ | ✓ |
| Dark PDFs in the browser's viewer | ✓ | ✓ (Chrome) |
| Free, no payment or activation prompts | asks you to pay | ✓ |
| **Uses a site's own dark theme** when it has one (`prefers-color-scheme`, `light-dark()`) | – | ✓ |
| **Readable text guarantee**: every generated text colour reaches WCAG 4.5:1 against the theme background | – | ✓ |
| **Dim images** for night reading | – | ✓ |
| Dark logos on transparent backgrounds are flipped so they stay visible | ✓ | ✓ |

## Install (developer mode)

**Chrome / Edge / Brave:** open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick `extensions/nightpages/extension`.

**Firefox:** run `npm run build`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. Allow it on all sites when Firefox asks.

**Safari (macOS 14+):** run `npm run safari`. It builds `dist/safari`, compiles the wrapper app (ad-hoc signed) and opens it. Then in Safari:
1. Settings → Advanced → turn on **Show features for web developers**;
2. Develop → Developer Settings → turn on **Allow unsigned extensions** (Safari resets this every time it quits);
3. Settings → Extensions → enable **NightPages** and allow it on all websites.

### Using it

Every site is dark as soon as it's installed. Click the moon in the toolbar to turn the current site on or off, switch between dark and light, change the engine or adjust brightness, contrast, sepia, grayscale and image dimming. Turn on **Only for _site_** to keep adjustments for one site. The switch at the top turns NightPages off everywhere.

Shortcuts: **Alt+Shift+D** turns NightPages on/off, **Alt+Shift+A** toggles the current site; "switch engine" can be given a key on the browser's shortcuts page. Right-click a page → **Dark theme on this site** does the same as Alt+Shift+A.

### Browser differences

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| All engines, themes, schedule, sites, fixes | ✓ | ✓ | ✓ |
| Font picker lists installed fonts | ✓ | – (type a font name) | – (type a font name) |
| Dark PDFs | ✓ | – (Firefox's PDF viewer has its own dark mode) | – |
| Change keyboard shortcuts | ✓ | ✓ | – |
| Settings sync | ✓ (Chrome Sync) | ✓ (Firefox Sync) | device only |

### Incognito and private windows

NightPages darkens private windows once you allow it there (Chrome: "Allow in Incognito"; Firefox: "Run in Private Windows"; Safari: "Allow in Private Browsing"). Sites you turn on or off while in a private window are remembered only for that private session and forgotten when the last private window closes, so your site list doesn't record private browsing.

## How it works

- `content/engine.js` runs in every frame at `document_start`. The **Dynamic** engine reads each style sheet the page loads (cross-origin ones are fetched by the background, without cookies) and inserts an override sheet right after it with every colour mapped: background colours are flipped into a range anchored at the theme's background, text colours into a range anchored at its text colour, borders in between. CSS variables get role-specific copies (`--npb--x` for backgrounds, `--npt--x` for text, `--npr--x` for borders, `--nps--x` for shadows) and every `var()` in a colour property is pointed at the right copy, including `rgb(var(--triplet))` patterns. Inline styles and legacy `bgcolor`/`color` attributes, open shadow roots, constructed (adopted) sheets, `@media`/`@supports`/`@layer`/`@container`, nesting, `@import` and keyframes are covered. Sheets that change later (single-page apps, CSS-in-JS `insertRule`) are picked up by a mutation observer plus a cheap rule-count check.
- Before committing, the engine judges the page as the site paints it (all NightPages styles switched off for a moment): if the background behind its text and most of the screen is already dark, the page is left alone. If the page ships `prefers-color-scheme: dark` rules or `light-dark()` colours, those are switched on instead and the page is checked again.
- **Invert colours** and **Invert colours, truer hues** (`filter` and `filterPlus` in the code) invert the whole page with a CSS filter or an SVG colour matrix and flip images, video and frames back. **Simple dark** (`static`) is a fixed generic stylesheet.
- `lib/color.js` parses CSS colours and holds the transform and the readable-text check; `lib/sites.js` holds defaults, site patterns, the schedule (including the NOAA sunrise/sunset equations) and decides what each page should look like; `lib/timezones.js` (generated by `scripts/timezones.mjs`) has the main city of every time zone.
- `background.js` handles shortcuts, the right-click entry, fetching cross-origin style sheets and small images, private-window site toggles and the toolbar icon.
- `pages/popup.*` and `pages/options.*` are the toolbar popup and settings page, built on `pages/ui.css` (Chrome's own WebUI tokens).

## Development

```bash
npm install                 # Playwright (the only dev dependency)
npm run build               # dist/chrome, dist/firefox, dist/safari
npm run package             # dist/nightpages-chrome.zip, dist/nightpages-firefox.zip
npm test                    # fixtures in headless Chromium; add -- --web for real websites
node test/ui.mjs            # popup/settings screenshots (light + dark) and every entry point
npm run test:firefox        # real Firefox via WebDriver BiDi
npm run icons               # PNG icons from the SVGs; node scripts/icon-preview.mjs for the preview
npm run screenshots         # store screenshots → marketing/screenshots
npm run video               # demo video → marketing/demo-video.mp4
```

`test/run.mjs` measures what a reader sees on each page: the share of visible text that meets WCAG contrast against the background it actually sits on, the share of neighbouring areas that are still distinguishable, the mean luminance of a screenshot, and the state NightPages chose. It also checks that turning NightPages off leaves no trace in the page.

## Limitations

- Browser pages (`chrome://`, the extension stores, other extensions' pages) can't be changed by any extension.
- Closed shadow roots and pictures inside `<canvas>` aren't changed. Large background photos are left as they are (use **Dim images**).
- Filter engines invert at the GPU level: fixed-position elements can scroll with the page on some sites, and text may look slightly softer.
- Sites with very large style sheets can take a moment longer to appear the first time.
- Dark PDFs use a filter over Chrome's viewer, so pictures in the PDF are inverted too.

## License

MIT. See [LICENSE](../../LICENSE).
