# MobilePreview: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> Spent the last few weeks building a browser extension and it's finally out 🎉
>
> MobilePreview shows any site on iPhones, Pixels, iPads and laptops side by side in one tab, with touch scrolling, the real mobile user agent, and screenshots with the device frame.
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> Fun part: scroll one device and the others follow, and the Responsive mode lets you drag the screen to any width while the page re-lays out live.
>
> No account and no limits on devices or screenshots. Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** MobilePreview: a free, open-source alternative to Phone Simulator that keeps devices in sync

> I used the "Phone Simulator – Free Mobile View" extension for a while, but the free version shows ads, stops at 2 devices, and limits screenshots and videos per day. So I built an open-source alternative with everything unlocked, plus a few things it doesn't do. It works in Chrome, Firefox and Safari.
>
> **Free here, paid on Phone Simulator**
>
> - **As many devices side by side as you want**, zoomed to fit the window.
> - **Unlimited screenshots and recordings**, full quality, no length limit.
> - **Every device and every setting**, including custom devices, app mode and presentation mode.
> - **No ads.**
>
> **Not in Phone Simulator at all**
>
> - **Synced scrolling.** Scroll one device and the others follow.
> - **Responsive mode.** Drag the edge to any width, with a live width × height readout.
> - **Nothing collected.** No account, no analytics, and the extension talks to no server except the site you're previewing.
>
> **The basics you'd expect**
>
> - 77 devices with realistic frames, status bar and mobile browser bars, in portrait or landscape.
> - The device's user agent goes to the server too, so mobile redirects work.
> - Touch emulation: drag to scroll with momentum, touch events, touch-only CSS.
> - An on-screen keyboard that appears when you tap a text field.
> - Screenshots as PNG with a transparent background, WebP or JPEG; video as WebM, MP4 or GIF with an optional camera bubble.
> - Works on localhost and staging.
>
> **Privacy:** no account, no ads, no tracking. It's MIT licensed.
>
> **Known limitations**
>
> - It's an emulation in your desktop browser, not a real phone: Safari-only or Android-only rendering bugs won't show up.
> - Hover rules in stylesheets loaded from another domain can't be switched off for touch devices.
> - When several devices are open, the server sees the first device's user agent for all of them (the page itself still sees each device's own).
> - No cloud share links or remote real devices (those need a server).
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview
>
> If you switch over, I'd really like to hear about any site where mine does worse.
>
> *Not affiliated with Mobile FIRST or Phone Simulator.*

## Hacker News

**Title:** Show HN: MobilePreview – Open-source multi-device website preview in a tab
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/mobilepreview

**First comment** (post it immediately after submitting):

> Hi HN. MobilePreview is a browser extension (Chrome, Firefox, Safari) that shows a page on several phones, tablets and laptops side by side in one tab. I built it as a free alternative to a popular "phone simulator" extension that limits devices, screenshots and recordings unless you pay.
>
> **How the devices work.** Each device is an iframe sized to the device's CSS viewport and scaled down with a CSS transform. A content script registered with `world: 'MAIN'` overrides `navigator.userAgent`, `userAgentData`, `platform`, `devicePixelRatio`, `screen`, `maxTouchPoints` and `matchMedia`, so `(pointer: coarse)` and `(hover: none)` match. Same-origin stylesheets get their hover/pointer media queries rewritten too.
>
> **Permissions, since someone will ask.** Most sites send `X-Frame-Options` or `frame-ancestors`, and servers choose the mobile layout from the User-Agent header. So it uses `declarativeNetRequest` session rules scoped with `tabIds` to the preview tab only. They drop those two response headers for sub-frames and set the device's UA and client hints. The rules disappear when the tab closes. The content scripts are registered only while a preview tab is open, and they check they're inside a preview frame before doing anything. Host access is optional and requested from the preview tab, not at install.
>
> **Touch.** Mouse drags become `scrollBy` calls on the nearest scrollable element (with `behavior: 'instant'`, because sites with `scroll-behavior: smooth` otherwise barely move), with inertia, synthetic `TouchEvent`s, and the click after a drag suppressed.
>
> **Screenshots** use `captureVisibleTab` after a temporary 1:1 layout, then a canvas mask cut from the vector frame, so the PNG is transparent around the device. **Recording** in Chrome uses `getDisplayMedia` with `preferCurrentTab` and Region Capture (`CropTarget`) to crop to one device. GIFs come from a small encoder in the extension.
>
> Limits: it's emulation, not a real WebKit or Android engine. The header UA is one per tab, so with mixed devices the server sees the first one. Cross-origin stylesheets can't be rewritten.
>
> Nothing is uploaded and it's MIT licensed. Sites where it breaks are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/webdev | Showoff Saturday thread only |
| r/Frontend | Testing responsive layouts on many devices at once |
| r/web_design | Screenshots with device frames for portfolios and client decks |
| r/firefox, r/chrome | Check the rules first |

**Skip:** r/productivity, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
