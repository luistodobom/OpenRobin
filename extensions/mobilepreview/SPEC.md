# MobilePreview: spec

See how any website looks on phones, tablets and laptops, side by side, in a browser tab. MobilePreview is not affiliated with Mobile FIRST or its "Phone Simulator" extension.

## Incumbent

| | Phone Simulator – Free Mobile View (publisher "Mobile FIRST") |
|---|---|
| Store | [ckejmhbmlajgoklhgbapkiccekfoccmk](https://chromewebstore.google.com/detail/phone-simulator-free-mobi/ckejmhbmlajgoklhgbapkiccekfoccmk) ([publisher page](https://chromewebstore.google.com/publisher/mobile-first/ufdb93bf98d1a2916151b955f66f82f20), the only extension it lists) |
| Users / rating | ~1M users, 4.9★ (5.4K ratings), v4.29.0 (Dec 2026) |
| Price | Freemium with in-app purchases ("Plus", "Max" plans; monthly or annual). Free tier shows ads. |
| Data | Its store disclosure says it collects personally identifiable info, authentication info, location, user activity and website content. |

### Its features (from the public store listing and its website)

Free tier: ads; ~54 devices; up to 2 devices in parallel; 20 screenshots/day; 5 videos/day, 5 min max, normal quality; some settings locked.

- Device catalogue: phones, tablets, desktop screens, a smartwatch (54 free, ~100+ paid).
- Realistic device frames; portrait / landscape rotation.
- Multi-device comparison side by side with shared navigation and one combined capture image (paid beyond 2 devices).
- Screenshots: PNG/WEBP, transparent mockup with the frame, high definition (daily limit on free).
- Video recording: WEBM / MP4 / GIF, optional camera and microphone (limits on free).
- Touch emulation: touch scrolling with inertia, zoom; each device applies its user agent and pixel ratio.
- Custom devices (any resolution).
- Settings: PWA mode (no browser bars), fullscreen, native keyboard, landscape, dark UI, presentation mode, custom background, display settings (status bar battery, URL bar).
- Works on localhost and staging; no account needed.
- Paid cloud services: share links (password-protected, non-expiring) and "Live device" (a remote real iPhone/Android streamed to the tab).

## Our features

M = must-have, L = later, X = out of scope (needs a server, see below).

### Parity
- M Open the current page in a device frame with one click (toolbar button, right-click menu on a page or link, Alt+Shift+M).
- M Built-in catalogue of 60+ devices: current and recent iPhones, iPads, Pixels, Galaxy phones/foldables/tablets, Surface, laptops and desktop screens, one smartwatch. Each has its CSS viewport, pixel ratio, user agent and frame style.
- M Device frames drawn as vectors (generic, not copies of any manufacturer artwork): Dynamic Island, notch, home button, punch-hole, tablet, laptop, monitor, watch. Frame on/off.
- M Rotate portrait / landscape.
- M Many devices side by side, with shared navigation (address bar, back, forward, reload) and one combined screenshot.
- M Screenshot one device or all devices: PNG with transparent background around the frame, or screen only; WebP and JPEG; copy to clipboard.
- M Record video of a device: WebM or MP4 (where the browser can encode it) and GIF, with optional microphone and a camera bubble.
- M Touch emulation: mouse drag scrolls with inertia, touch events are fired, round touch cursor, links don't fire after a drag; `navigator.userAgent`, `maxTouchPoints`, `devicePixelRatio`, `ontouchstart` and `matchMedia('(pointer: coarse)')` report the device.
- M Device user agent sent to the server (so mobile redirects and server-side detection work), plus `Sec-CH-UA-Mobile`.
- M Custom devices (name, width, height, pixel ratio, type, user agent), saved in settings.
- M Display settings: status bar (clock, signal, battery), browser address bar or "app mode" (PWA, no browser bars), on-screen keyboard that appears when a text field is focused, hide scrollbars, custom background colour.
- M Presentation mode (hides all controls, Esc to exit) and fullscreen.
- M Works on localhost, staging and any http(s) page.

### Paid made free
- M Unlimited devices in parallel, unlimited screenshots and recordings, no length limit, full quality, all devices and all settings, no ads.

### Improvements
- M **Synced scrolling** across devices (on by default when several devices are shown), not only shared navigation.
- M **Responsive device** with drag handles to resize the viewport freely and a live width × height readout, like the browser's dev tools but in a frame.
- M **Private by construction**: no account, no analytics, no network requests of its own; the incumbent declares it collects personal data.
- M **Zoom to fit** keeps every device on screen; zoom 25–200%.
- L Full-length (scrolling) screenshot of a device.

### Out of scope
- X Share links and "Live device" (real phones in a data centre): both need servers run by someone, which goes against "nothing leaves the browser". Mentioned in README as not included.

## Main action and defaults

- **Main action:** toolbar click opens a new tab next to the current one, showing the current page on the last used devices (first run: iPhone 16 Pro). No popup.
- Defaults: frame on, status bar on, browser bars on, keyboard on, touch emulation on, hide scrollbars on, sync scroll on, zoom "Fit", screenshot PNG with frame and transparent background, video WebM (MP4 when the browser can record it natively, i.e. Safari), mic and camera off.

## Permissions

| Permission | Why | Browsers |
|---|---|---|
| `activeTab` | Read the URL of the tab the user clicked from, to open it in the preview. | all |
| `scripting` | Register the device script (touch, user agent, keyboard, sync) into pages shown inside the preview, only while a preview tab is open. | all |
| `declarativeNetRequestWithHostAccess` | Session rules scoped to the preview tab only: send the device's User-Agent, and drop `X-Frame-Options` / `Content-Security-Policy` from pages framed in the preview so they can be displayed. | all (Safari: feature-detected) |
| `storage` | Settings, custom devices, last used devices. | all |
| `cookies` | `document.cookie` in device pages, so signed-in sites work (never HttpOnly cookies). | all |
| `contextMenus` | "Open page / link in MobilePreview". | all |
| optional host `<all_urls>` | Needed to show any site in a frame and to screenshot the preview tab. Asked once, from the preview tab, with a one-paragraph explanation. | all |

No `downloads` (files are saved with `<a download>`), no `tabs`, no `debugger`.

Per browser:
- **Recording:** Chrome records exactly the device using region capture (`CropTarget`) of the current tab. Firefox and Safari can't share a single tab with a crop, so they record the window/screen the user picks; MP4 where `MediaRecorder` supports it.
- **Safari:** `declarativeNetRequest` header changes may be unavailable; sites that forbid framing then show a notice with "Open in a tab".
- **Main-world script** (`navigator`, `devicePixelRatio`, `matchMedia`): registered with `world: 'MAIN'` where supported.

## Test sites (real, public)

1. https://en.wikipedia.org/wiki/Smartphone (article, mobile redirect to `en.m.wikipedia.org` by UA)
2. https://developer.mozilla.org/en-US/docs/Web/CSS/Media_queries (docs)
3. https://github.com/luistodobom/OpenRobin (web app, sends `X-Frame-Options: deny`)
4. https://news.ycombinator.com/ (feed, not responsive)
5. https://www.bbc.com/news (heavy JS, banners, sticky header)
6. https://tailwindcss.com/ (dark site, responsive nav)
7. https://web.dev/ (long page)
8. https://www.google.com/ (sticky UI, X-Frame-Options, UA-dependent layout)
9. https://openstreetmap.org/ (touch/drag map)
10. https://getbootstrap.com/ (responsive breakpoints, hamburger menu)

## Open questions for the user

- Name: "MobilePreview" as given. Store name proposal: "MobilePreview — Mobile & Responsive Device Simulator".
- Default device on first run: iPhone 16 Pro (a common current phone).
