# MobilePreview: store submission text

## Chrome Web Store

### Store listing tab

**Name:** MobilePreview — Mobile & Responsive Simulator
**Summary** (= manifest description, 127/132 chars): See any website on iPhone, Android, iPad and laptop frames side by side, with touch, screenshots and video. Free & open source.
**Category:** Developer Tools
**Language:** English

**Detailed description:**

MobilePreview shows the page you're on as it looks on real phones, tablets and laptops, side by side in one tab. Each device has its own screen size, pixel ratio, user agent and touch support, so sites send their real mobile layout. You can drag to scroll like a finger, type with an on-screen keyboard, and save screenshots or videos with the device frame.

Free and open source. No account, no ads, no tracking, and no limits on devices, screenshots or recordings.

Features
• 77 devices: current iPhones, Pixels, Galaxy phones and foldables, iPads, Android tablets, laptops, desktop screens and a watch
• Add your own devices with any size, pixel ratio and user agent
• Responsive mode: drag the edge to any width and watch the layout change
• As many devices side by side as you like, zoomed to fit the window
• Scroll one device and the others follow; click a link and they all go there
• Touch emulation: drag to scroll with momentum, real touch events, touch-only styles
• Each device sends its own user agent and client hints, so mobile redirects and server-side detection work
• Realistic frames with Dynamic Island, notch, punch-hole, home button, status bar and mobile browser bars
• App mode without browser bars, to preview an installed web app
• On-screen keyboard that slides up when you tap a text field
• Portrait and landscape
• Screenshots of one or all devices: PNG with a transparent background around the frame, WebP or JPEG, or copied to the clipboard
• Video of a device as WebM, MP4 or GIF, with optional microphone and camera bubble
• Presentation mode and full screen
• Uses your existing sign-ins, so you can preview the pages behind a login
• Works on localhost, staging servers and any website
• Light and dark mode

How to use: click the toolbar button, right-click a page or link and choose "Preview page on devices", or press Alt+Shift+M.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800, in `marketing/screenshots/`):
1. `1-devices.png`: one page on iPhone, Pixel and iPad
2. `2-picker.png`: the device picker
3. `3-responsive.png`: Responsive mode next to a phone in landscape
4. `4-dark.png`: dark mode with the screenshot menu

**Promo video (optional):** upload `marketing/demo-video.mp4` to YouTube and paste the link.
**Small promo tile (optional):** 440×280.

### Privacy practices tab

**Single purpose:**
MobilePreview shows the web page the user chooses inside phone, tablet and laptop frames in a preview tab, so they can see and test how it looks and behaves on those devices.

**activeTab:**
When the user clicks the toolbar button or presses the keyboard shortcut, this gives the extension the address of the current tab so it can open that page in the preview. The extension doesn't read or change the page in that tab.

**scripting:**
Used with `scripting.registerContentScripts` to add the device script to pages shown inside the preview tab's device frames. The script makes each page behave like the device: it reports the device's user agent, screen size, pixel ratio and touch support to the page, turns mouse drags into touch scrolling, shows the on-screen keyboard, and keeps scrolling and navigation in sync between devices. It checks that it is running inside a MobilePreview device frame and does nothing anywhere else. The scripts are registered only while a preview tab is open and are removed when the last one closes. They don't collect or send any data.

**declarativeNetRequestWithHostAccess:**
Session rules (`declarativeNetRequest.updateSessionRules`) limited with `tabIds` to the preview tab, so no other tab is affected. They (1) set the `User-Agent` and `Sec-CH-UA-*` request headers to the selected device's values, so sites send their mobile version, (2) send the `Sec-Fetch-*` headers of an ordinary page visit for pages the user opens in the preview, so sites accept the user's existing session, and (3) remove the `X-Frame-Options` and `Content-Security-Policy` response headers from pages loaded in the preview's frames, because many sites forbid being shown in a frame and could otherwise not be previewed. The rules are deleted when the preview tab closes and are never persisted. The extension doesn't read request or response contents.

**storage:**
Saves the user's settings, their custom devices, and which devices were shown last.

**cookies:**
Makes sites the user is signed in to work inside the preview. Browsers hide a site's cookies from `document.cookie` when the page is in a frame, so sites that read a CSRF token from it appear signed out. While a preview tab is open, the device script asks for the cookies of the page it runs in (`cookies.getAll` with that page's own URL) and saves cookies that page sets (`cookies.set`), exactly as `document.cookie` does in a normal tab. HttpOnly cookies are never given to the page or overwritten, requests from any other tab or frame are refused, and cookies are never sent anywhere else.

**contextMenus:**
Adds "Preview page on devices" and "Preview link on devices" to the right-click menu.

**Host permission (optional `<all_urls>`):**
Optional and never requested at install. The preview tab asks for it once, with an explanation, the first time the user opens a preview. It is needed to show websites inside the preview's device frames (the device script and header rules above only work on sites the extension can access) and to take screenshots of the preview tab with `tabs.captureVisibleTab`. The extension never runs anything in the user's other tabs. The user can remove access at any time on the settings page.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/mobilepreview/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

### Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

## Firefox Add-ons (AMO)

Upload `dist/mobilepreview-firefox.zip` (`npm run package`).

**Name:** MobilePreview — Mobile & Responsive Simulator
**Summary:** See any website on iPhone, Android, iPad and laptop frames side by side, with touch, screenshots and video. Free & open source.
**Categories:** Web Development; Other
**License:** MIT
**Privacy policy:** paste PRIVACY.md, or link https://github.com/luistodobom/OpenRobin/blob/main/extensions/mobilepreview/PRIVACY.md
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Does it use a minifier, bundler or other tool?** No. The uploaded files are the source.
**Data collection:** none (declared in the manifest).

**Description** (Firefox records the window or screen you pick, not just the device, so that part is worded differently):

MobilePreview shows the page you're on as it looks on real phones, tablets and laptops, side by side in one tab. Each device has its own screen size, pixel ratio, user agent and touch support, so sites send their real mobile layout. You can drag to scroll like a finger, type with an on-screen keyboard, and save screenshots with the device frame.

Free and open source. No account, no ads, no tracking, and no limits.

Features
• 77 devices: current iPhones, Pixels, Galaxy phones and foldables, iPads, Android tablets, laptops, desktop screens and a watch
• Your own devices with any size, pixel ratio and user agent
• Responsive mode: drag the edge to any width
• As many devices side by side as you like, zoomed to fit
• Scroll one device and the others follow; click a link and they all go there
• Touch emulation: drag to scroll with momentum, touch events, touch-only styles
• Each device sends its own user agent, so mobile redirects work
• Realistic frames with status bar and mobile browser bars, or app mode without them
• On-screen keyboard, portrait and landscape
• Screenshots of one or all devices: PNG with a transparent background, WebP or JPEG
• Screen recording to WebM or GIF, with optional microphone and camera bubble
• Presentation mode and full screen; light and dark mode

How to use: click the toolbar button, right-click a page or link, or press Alt+Shift+M.

Source code: https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview

**Notes to reviewer:** The extension removes `X-Frame-Options` and `Content-Security-Policy` response headers and sets the User-Agent only for requests from its own preview tab (session DNR rules with `tabIds`), so pages can be shown in device frames. The content scripts are registered only while a preview tab is open and do nothing outside its frames. No remote code, no requests to any server other than the site being previewed.

## Safari / App Store Connect

Build with `npm run safari` (Xcode project in `safari/MobilePreview/`), then archive in Xcode.

**Name:** MobilePreview — Device Simulator
**Subtitle** (≤30 chars): See sites on phones & tablets
**Keywords** (≤100 chars): mobile,responsive,simulator,iphone,ipad,android,preview,device,frame,screenshot,web developer
**Category:** Developer Tools (secondary: Utilities)
**Price:** Free
**App Privacy:** Data Not Collected
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Marketing URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview
**Privacy Policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/mobilepreview/PRIVACY.md
**Screenshots:** the four 1280×800 PNGs in `marketing/screenshots/` (Mac App Store accepts 1280×800).

**Description:**

MobilePreview is a Safari extension that shows the page you're on as it looks on phones, tablets and laptops, side by side in one tab. Each device has its own screen size, pixel ratio, user agent and touch support. Drag to scroll like a finger, use the on-screen keyboard, and save screenshots with the device frame. Includes 77 devices, your own custom sizes, a Responsive mode you resize by dragging, synced scrolling and navigation, and app mode.

Free and open source. No account, no ads, no tracking.

**Review notes:** The app is a wrapper for the Safari web extension; it has a single window that explains how to turn the extension on in Safari Settings → Extensions. All features are in the extension. It collects no data.
