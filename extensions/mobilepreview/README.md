# MobilePreview

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that shows the page you're on as it looks on **phones, tablets and laptops, side by side in one tab**. Each device has its own screen size, pixel ratio, user agent and touch support, so sites send their real mobile layout. You can drag to scroll like a finger, type with an on-screen keyboard, and save screenshots or videos with the device frame.

It's an open replacement for the "Phone Simulator – Free Mobile View" extension, with everything that tool limits or charges for included free, plus a few new features.

| | Phone Simulator (free) | Phone Simulator (Plus / Max) | **MobilePreview** |
|---|:-:|:-:|:-:|
| Device frames, rotation, status bar and browser bars | ✓ | ✓ | ✓ 77 devices, vector frames |
| Device user agent and pixel ratio, touch scrolling with inertia | ✓ | ✓ | ✓ also sent as the request header, so mobile redirects work |
| Custom devices | ✓ | ✓ | ✓ size, pixel ratio, type, frame and user agent |
| Devices side by side, with shared navigation | 2 | more | ✓ **unlimited**, zoomed to fit |
| Screenshots (PNG/WebP, transparent around the frame) | 20 a day | ✓ | ✓ **unlimited**, plus JPEG, screen only, copy to clipboard |
| Video (WebM/MP4/GIF, microphone, camera) | 5 a day, 5 min | ✓ | ✓ **unlimited** |
| App mode, on-screen keyboard, presentation mode, custom background | some locked | ✓ | ✓ |
| Ads | yes | – | **none** |
| **Synced scrolling** across devices | – | – | ✓ |
| **Responsive device** you resize by dragging, with a live width × height | – | – | ✓ |
| Account, analytics, data collection | collects data (per its store listing) | | **none**: nothing leaves your browser |
| Cloud share links, remote real devices | – | ✓ | – (they need a server) |

MobilePreview is not affiliated with Mobile FIRST or Phone Simulator.

## Install (developer mode)

Clone this repository, then:

- **Chrome** (116 or later): open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. It stays installed until Firefox quits.
- **Safari** (macOS 14 or later, needs Xcode): run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **MobilePreview**, and allow it on websites when Safari asks.

Open a preview with the toolbar button, the right-click menu (**Preview page on devices** or **Preview link on devices**), or **Alt+Shift+M**. The first time, the preview tab asks for permission to show websites inside its device frames.

### Using it

- **+ Device** adds a device; each device's name opens the picker to change it. The picker is searchable by name or size (`390x844`).
- Each device's title bar has rotate, screenshot, record and close buttons. **Responsive** shows width and height fields and drag handles on its right and bottom edges.
- The chain-link button turns **sync** on and off: scrolling, links, back/forward and the address bar then apply to every device.
- **Display** (the monitor icon) turns the frame, status bar, browser address bar (off = app mode), on-screen keyboard, touch emulation and scrollbars on and off, and sets the background colour.
- The camera button in the toolbar saves or copies one image of all devices. **⋮** has presentation mode (Esc to leave), full screen, "Open page in a normal tab" and Settings.
- **Settings** also has screenshot format, video format, microphone and camera, your own devices, and site access.

### Signed-in sites

Devices use the browser's own session: if you're signed in to a site in a normal tab of the same profile, you're signed in on the devices too. What you do there is real (it's your account). If you're signed out, sign in in a normal tab first, then reload the preview: some sign-in pages refuse to work inside a frame.

### Browser differences

Chrome, Firefox and Safari share one code base. `scripts/build.mjs` writes a manifest for each browser, and `extension/lib/platform.js` detects which features are available:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Devices, frames, touch emulation, sync, keyboard, screenshots | ✓ | ✓ | ✓ |
| Sites that forbid being framed (`X-Frame-Options`, `frame-ancestors`) | ✓ | ✓ | where Safari allows header rules; otherwise the device offers **Open in a tab** |
| Device user agent sent to the server | ✓ (plus client hints) | ✓ | where Safari allows header rules |
| Recording | just the device (the browser asks to share this tab, and the video is cropped to the device) | the window or screen you pick, as is | the window or screen you pick, as is |
| Video formats | WebM, MP4, GIF | WebM, GIF | MP4, GIF |
| Change the keyboard shortcut | ✓ | ✓ | – |

### Incognito and private windows

Like every Chrome extension, MobilePreview does nothing in incognito windows until you allow it: its toolbar button, right-click menu and shortcut simply aren't there. To use it in incognito, open `chrome://extensions`, click **Details** under MobilePreview and turn on **Allow in Incognito**. A preview opened from an incognito window opens in that window, and its header rules belong to the incognito session and are removed when the preview closes.

MobilePreview stores no browsing data in any window: it keeps only your settings, your own devices and which devices were shown last. Pages shown in a private window's preview stay in that private session like any other page. Firefox (**Run in Private Windows** in `about:addons`) and Safari (**Allow in Private Browsing** in Settings → Extensions) work the same way.

## How it works

- **`extension/pages/preview.js`** is the preview tab. Each device is an `<iframe>` sized to the device's CSS viewport, with a vector frame from `lib/frames.js` around it, scaled down with a CSS transform. It draws the status bar, mobile browser bars and on-screen keyboard, and keeps devices in sync over `postMessage`.
- **`extension/background.js`** opens the preview and, while a preview tab is open:
  - registers the two device scripts below with `scripting.registerContentScripts` (all frames, `document_start`), and unregisters them when the last preview closes;
  - answers `document.cookie` for device pages (browsers hide a site's cookies from scripts in frames). Only a device's own page can ask, only for its own address, and `HttpOnly` cookies are never given out or replaced;
  - adds `declarativeNetRequest` session rules limited to that tab: the device's `User-Agent` and `Sec-CH-UA-*` headers on requests, `Sec-Fetch-*` headers of an ordinary visit on the pages the preview opens, and no `X-Frame-Options` / `Content-Security-Policy` on the pages framed in it. The rules are removed when the tab closes.
- **`extension/content/frame-main.js`** runs in the page's own JavaScript world (`world: 'MAIN'`). It reports the device's `navigator.userAgent`, `userAgentData`, `platform`, `devicePixelRatio`, `screen` size and `maxTouchPoints`, and makes `matchMedia('(pointer: coarse)')` and `(hover: none)` match.
- **`extension/content/frame.js`** turns mouse drags into touch scrolling (with momentum, touch events and no click after a drag), rewrites hover and pointer media queries in the page's own stylesheets, types from the on-screen keyboard, and reports the URL, title, theme colour and scroll position to the preview. Both scripts check that they're inside a MobilePreview device frame and do nothing anywhere else.
- **Sites with a service worker** can answer page loads themselves, so the header rules never apply and the page is refused. The preview then opens a small file of the same site (`/robots.txt` or `/favicon.ico`) in the frame and puts the page there in an `<object>`, which browsers load without the service worker. If that page then moves to another site, the preview starts over on the new site, so it isn't a third party there (the device's Back doesn't cross that point). The site's worker itself isn't touched.
- **`extension/pages/capture.js`** takes screenshots with `tabs.captureVisibleTab` after laying the devices out at 1:1 for a moment. It then cuts the image to the device's silhouette, so the PNG is transparent around the frame.
- **`extension/pages/recorder.js`** records with `getDisplayMedia` and `MediaRecorder`, cropped to the device with Region Capture in Chrome. `lib/gif.js` is a small GIF encoder (median-cut palette, LZW).
- **`extension/lib/devices.js`** is the device catalogue: CSS size, pixel ratio, frame style and user agent.

## Development

```bash
npm install
npx playwright install chromium firefox
node test/run.mjs           # local fixtures: emulation, framing, touch, keyboard, sync, devices, display, screenshots, recording, permission
node test/web.mjs           # 10 real sites on iPhone, Pixel and iPad: loads, framing, drag-scroll → test/out/web/
node test/session.mjs       # signed-in sites: cookies, CSRF token in scripts, service workers, redirects (local HTTPS site, needs openssl)
node test/ui.mjs            # UI screenshots (light/dark) → test/out/ui/, plus menus, toolbar icon and context menu
node test/incognito.mjs     # preview in an incognito window, header rules scoped and removed
node test/firefox.mjs       # Firefox: emulation, framing, header rules, sync, screenshots (WebDriver BiDi)
npm run package             # dist/mobilepreview-chrome.zip (Chrome Web Store) and dist/mobilepreview-firefox.zip (addons.mozilla.org)
npm run safari              # build and open the Safari app (for the App Store, archive safari/MobilePreview in Xcode with your team)
npm run icons               # PNG icons from the SVGs, and marketing/icon-preview.png
npm run screenshots         # store screenshots (1280×800) → marketing/screenshots/
npm run video               # demo video (1920×1080, needs ffmpeg and a 2× display) → marketing/demo-video.mp4
```

Everything for store listings and launch posts lives in [`marketing/`](marketing): the listing text and permission justifications (`listing.md`), screenshots, the demo video and the social posts (`social.md`).

## Limitations

- It's emulation in your desktop browser, not a real phone. Layout, user agent, touch and pixel ratio match the device, but the rendering engine is your browser's, so Safari-only or Android-only bugs won't show up.
- The user agent sent to the server is one per preview tab: with several devices open, the server sees the first device's. Each page still sees its own device's user agent in JavaScript.
- Hover rules in stylesheets loaded from another domain can't be rewritten, so a few sites still show hover effects on touch devices.
- Some sign-in pages (Google's, for example) and banks refuse to work inside a frame even as an ordinary visit, and the browser's own pages can't be shown. Sign in in a normal tab, or use the device's **Open in a tab**.
- Cloud share links and remote real devices aren't included: they need a server.

## License

MIT
