# NightPages: spec

An open-source dark mode for every website. NightPages is not affiliated with Dark Reader.

## Incumbent

| | Dark Reader |
|---|---|
| Store | [eimadpbcbfnmbkopoojfekhnkhdbieeh](https://chromewebstore.google.com/detail/dark-reader/eimadpbcbfnmbkopoojfekhnkhdbieeh) |
| Users / rating | ~7–10M users, 4.3★ (13.3K ratings) |
| Price | Free to install; asks users to **pay** for it (in-extension "Activation" with an email and code, plus donations). No feature list is gated on its site, but the app nags until activated. |
| Permissions | all sites, storage, context menus, alarms, fonts |

### Its features (from the public store listing, darkreader.org help and tips pages)

- On/off for everything; toggle the current site.
- Four engines: **Dynamic** (analyses style sheets, images and vector graphics), **Filter** (CSS invert with images reverted), **Filter+** (SVG filter, better colours), **Static** (a quick generic stylesheet).
- Dark and **light** scheme.
- Brightness, contrast, sepia and grayscale sliders.
- Custom font (pick or type a name) and text stroke.
- Custom background, text, selection and scrollbar colours (newer versions).
- Site list: "Invert listed only" or "Not invert listed", with domain, wildcard (`google.*`), path (`google.com/maps`) and `/regex/` patterns.
- "Only for this site": a theme that applies to one site.
- Detect sites that are already dark and leave them alone.
- Automation: active hours, sunrise/sunset from latitude/longitude, follow the system's dark mode.
- Keyboard shortcuts (toggle extension, toggle current site, switch engine).
- Dev tools: per-site fix editor (custom CSS, elements to invert / ignore).
- Settings sync, import/export, reset.
- Dark PDFs in the browser's viewer.
- Context menu entry for the current site.

## Our features

M = must-have, L = later.

### Parity
- M Global on/off, per-site toggle (popup, shortcut, right-click menu).
- M Engines: Dynamic (default), Invert colours (`filter`), Invert colours with truer hues (`filterPlus`), Simple dark (`static`).
- M Neighbouring areas that differ on the light page still differ in the dark one (≥ 1.05:1), measured in `test/run.mjs`.
- M Dark and light scheme.
- M Brightness, contrast, sepia, grayscale.
- M Font family (system font list in Chrome via `fontSettings`; a text field elsewhere) and text stroke.
- M Background, text, selection and scrollbar colours.
- M Site list with both modes and all four pattern kinds.
- M Per-site themes ("Customize for this site").
- M Already-dark site detection (on by default).
- M Automation: off, night by the computer's time zone, time range, system dark mode, sunset to sunrise from coordinates (computed locally, no network).
- M Shortcuts: Alt+Shift+D toggle everywhere, Alt+Shift+A toggle current site, switch engine (unset).
- M Site fixes: per-site CSS and "invert these elements" selectors.
- M Sync on/off, import/export JSON, reset.
- M Dark PDFs (Chrome's built-in viewer, off by default like a filter on the embed).
- M Works in iframes and open shadow roots; follows pages that change their styles later (SPAs, CSS-in-JS).

### Paid made free
- M Nothing to activate, no payment prompts, no donation banners. Everything is in the free build.

### Improvements
- M **Uses the site's own dark theme when it has one.** If a page ships `prefers-color-scheme: dark` styles or `light-dark()` colours, NightPages switches them on instead of generating colours, so the page looks the way its designers intended.
- M **Readable text guarantee.** Every text colour NightPages generates is checked against the background it sits on and lightened until it reaches WCAG 4.5:1 contrast.
- M **Dim images** slider for night reading (Dynamic engine), off by default.
- L Firefox browser theme, image analysis for dark transparent icons.

## Main action and defaults

- Install → every site is dark (Dynamic engine, dark scheme, brightness 100, contrast 100, sepia 0, grayscale 0).
- The toolbar popup's top switch turns the **current site** on or off; a second switch turns NightPages off everywhere.
- Already-dark sites are left alone; the popup says so and offers "Darken anyway".
- Automation off; site list mode "everywhere except listed sites"; font change off; PDFs off.

## Permissions

| Permission | Why | Browser differences |
|---|---|---|
| host `<all_urls>` + content script at `document_start` | A dark theme must be applied before the page first paints, on every page, without a click. `activeTab` cannot do that. | Safari asks the user to allow websites in its settings. |
| `storage` | Settings, site list, site fixes. | — |
| `contextMenus` | "Turn off on this site" in the right-click and toolbar menus. | — |
| `fontSettings` | Lists installed fonts for the font picker. | Chrome only; Firefox and Safari get a text field. |

No `tabs`, no `alarms` (pages re-check automation themselves), no network.

## Test sites

1. en.wikipedia.org/wiki/Moon (article)
2. developer.mozilla.org (docs, has its own dark theme → improvement path)
3. docs.python.org/3/tutorial (docs, `prefers-color-scheme`)
4. github.com/torvalds/linux (web app, CSS variables)
5. news.ycombinator.com (legacy `bgcolor` attributes, tables)
6. old.reddit.com (feed)
7. www.bbc.com/news (heavy JS, banners)
8. stackoverflow.com/questions (sticky UI, CSS variables)
9. www.youtube.com (already dark if system is dark; web components / shadow DOM)
10. craigslist.org / example.com (plain)
11. A PDF (www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf)

## Open questions (defaults chosen, change on request)

- Name: **NightPages** (given). Slug `nightpages`.
- Toolbar glyph: a crescent moon.
- PDF darkening off by default (it inverts images inside PDFs too).
