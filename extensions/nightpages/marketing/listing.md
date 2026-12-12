# NightPages: store submission text

## Chrome Web Store: Store listing tab

**Name:** NightPages — Dark Mode for Every Website
**Summary** (= manifest description, 114/132 chars): Dark mode for every website: readable colours, your own schedule and per-site control. Free, open source, private.
**Category:** Accessibility (alternative: Productivity › Tools)
**Language:** English

**Detailed description:**

NightPages gives every website a dark theme that is easy on your eyes, from the moment the page appears. It rebuilds each site's own colours instead of just inverting the screen, so photos, logos and code still look right, and it makes sure the text it produces is always readable. When a site already has its own dark mode, NightPages turns that on instead.

Free and open source. No account, no ads, no tracking, and nothing to activate or pay for.

Features
• Dark theme for every site, applied before the page paints, including iframes, shadow DOM and pages that change later
• Readable text guaranteed: every colour NightPages generates meets WCAG 4.5:1 contrast against its background
• Keeps cards, sidebars and table stripes distinct, the way they are on the light page
• Uses a site's built-in dark mode when it has one, so the page looks the way its designers intended
• Leaves sites that are already dark alone (with a "Darken anyway" button)
• Four engines: Dynamic (best), Invert colours, Invert colours with truer hues, and Simple dark
• Dark or light theme, with brightness, contrast, sepia, grayscale and "dim images" sliders
• Your own background, text, selection and scrollbar colours, font and text stroke
• Turn it on or off per site, or keep separate settings for one site
• Site lists with domains, wildcards, paths or regular expressions
• Schedule: at night (sunset to sunrise for your computer's time zone, no location needed), between set times, or with your system's dark mode
• Site fixes: your own CSS and "invert these elements" per site
• Dark PDFs in Chrome's PDF viewer (optional)
• Keyboard shortcuts and a right-click menu entry
• Settings sync, import/export and reset

How to use: it works as soon as it's installed. Click the toolbar button to turn it off for a site or adjust the theme, right-click a page, or press Alt+Shift+A (this site) or Alt+Shift+D (everywhere).

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800): `marketing/screenshots/1-popup.png`, `2-before-after.png`, `3-reading.png`, `4-settings.png`.
**Promo video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.

## Chrome Web Store: Privacy practices tab

**Single purpose:**
NightPages shows websites with a dark (or light) colour theme of the user's choosing, so pages are comfortable to read at night.

**Host permission (`<all_urls>`) and the content script:**
A dark theme has to be applied on every page the user opens, before the page first paints, with no click; otherwise each page flashes white. That is only possible with a content script that runs at `document_start` on all sites, which needs host access to all URLs. `activeTab` cannot do this, because it requires a click on each page. The content script reads the page's style sheets, inline styles and images only to compute dark colours, writes its own `<style>` elements, and removes them all when it is turned off. It does not read form contents, cookies or page text for any other purpose, and it sends nothing anywhere.

Host access is also used for one more thing, which the privacy policy discloses: when a page's style sheet or a small image comes from another origin, browsers don't let a content script read it. NightPages's background script then downloads that same public file again, **without cookies or credentials** (`credentials: 'omit'`), from the address the page itself uses. This lets it compute colours for it (style sheets up to 8 MB; images up to 2 MB, only to tell whether a dark logo on a transparent background needs inverting). The files are kept in memory only, never stored or sent anywhere else.

**storage:**
Saves the user's settings: theme, schedule, site lists, per-site themes and site fixes. It uses `storage.sync` if the user keeps sync turned on, `storage.local` otherwise, and `storage.session` for sites toggled in private windows, which are forgotten when the last private window closes.

**contextMenus:**
Adds one checkbox item, "Dark theme on this site", to the page's right-click menu and the toolbar button's menu, so the user can turn the theme off or on for the current site.

**fontSettings:**
Used only to list the fonts installed on the computer (`chrome.fontSettings.getFontList`) in the optional "Use a different font" picker in the settings page. NightPages never changes the browser's font settings.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/nightpages/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

## Chrome Web Store: Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

---

## Firefox Add-ons (AMO)

**Package:** `dist/nightpages-firefox.zip` (from `npm run package`)
**Name:** NightPages — Dark Mode for Every Website
**Add-on URL slug:** nightpages
**Summary** (≤250 chars): Dark mode for every website: readable colours, your own schedule and per-site control. Free, open source, private.
**Categories:** Appearance; Accessibility
**License:** MIT License
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy:** paste the text of `PRIVACY.md`.

**Description** (the Chrome text without Chrome-only features):

NightPages gives every website a dark theme that is easy on your eyes, from the moment the page appears. It rebuilds each site's own colours instead of just inverting the screen, so photos, logos and code still look right, and it makes sure the text it produces is always readable. When a site already has its own dark mode, NightPages turns that on instead.

Free and open source. No account, no ads, no tracking, and nothing to activate or pay for.

Features
• Dark theme for every site, applied before the page paints, including iframes, shadow DOM and pages that change later
• Readable text guaranteed: every colour NightPages generates meets WCAG 4.5:1 contrast against its background
• Keeps cards, sidebars and table stripes distinct, the way they are on the light page
• Uses a site's built-in dark mode when it has one
• Leaves sites that are already dark alone (with a "Darken anyway" button)
• Four engines: Dynamic (best), Invert colours, Invert colours with truer hues, and Simple dark
• Dark or light theme, with brightness, contrast, sepia, grayscale and "dim images" sliders
• Your own background, text, selection and scrollbar colours, font (type its name) and text stroke
• Turn it on or off per site, or keep separate settings for one site
• Site lists with domains, wildcards, paths or regular expressions
• Schedule: at night (sunset to sunrise for your computer's time zone, no location needed), between set times, or with your system's dark mode
• Site fixes: your own CSS and "invert these elements" per site
• Keyboard shortcuts and a right-click menu entry
• Settings sync, import/export and reset

Source code: https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages

**Technical details for reviewers:**
- Does this add-on use a minifier, bundler or code generator? **No.** The submitted files are the source files in the repository, unmodified apart from the manifest that `scripts/build.mjs` generates for Firefox.
- Data collection: none (`data_collection_permissions: { required: ["none"] }`).
- Notes for reviewers: "NightPages applies a dark colour theme to web pages. The content script runs at document_start on all sites to avoid a white flash. The background page re-downloads cross-origin style sheets and small images without credentials only to compute their dark colours (see PRIVACY.md); nothing is sent anywhere. No remote code, no analytics."

---

## Safari / App Store Connect

The Xcode project is in `safari/NightPages` (bundle id `io.github.luistodobom.NightPages`, macOS 14+). Build with `npm run safari`, then archive in Xcode.

**App name:** NightPages — Dark Mode
**Subtitle** (≤30): Dark mode for every website
**Promotional text:** Every website in a dark theme that's easy on your eyes, with text that's always readable. Free, open source, private.
**Keywords** (≤100): dark mode,dark theme,night mode,dark reader,eye strain,night,sepia,reading,accessibility,safari
**Category:** Utilities (secondary: Productivity)
**Price:** Free
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Marketing URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/nightpages/PRIVACY.md
**App Privacy:** Data Not Collected.
**Screenshots:** the four 1280×800 PNGs from `marketing/screenshots/` (accepted sizes include 1280×800 and 2880×1800).

**Description:** use the Firefox description above.

**Review notes:**
"NightPages is a Safari Web Extension. The app itself only shows how to turn the extension on in Safari › Settings › Extensions. To test: enable NightPages there, allow it on all websites, then open any website (for example https://en.wikipedia.org): the page is shown with a dark theme. Click the NightPages toolbar button to turn it off for that site or adjust brightness and sepia. No account is needed and no data is collected."
