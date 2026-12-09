# PlaySpeed: store submission text

## Chrome Web Store

### Store listing tab

**Name:** PlaySpeed — Video Speed, Pitch & Loop
**Summary** (= manifest description, 121 characters): Speed control on every video with shortcuts, plus pitch shift, A–B loops, markers and EQ for practice. Free & open source.
**Category:** Tools (or Productivity › Tools)
**Language:** English

**Detailed description:**

PlaySpeed puts a small speed control on every video on the web. Press + and − (or your own keys) to go faster or slower, or Shift + scroll over the video. Click the speed to open a full practice panel: change the pitch or key without changing the speed, loop a hard passage from A to B and let it speed up a little every time it repeats, drop named markers, and shape the sound with an equalizer and vocal reducer. It is made for musicians learning a song, students getting through lectures, and anyone who watches at 1.5×.

Free and open source. No account, no ads, no tracking, and no "3 songs free" limit: everything is included.

Features
• Speed overlay on every video (YouTube, Vimeo, embedded players, any HTML5 video), shown while you hover and after each change; six positions, three sizes
• Keyboard shortcuts you can change: faster, slower, reset, pitch up/down, loop start/end, loop on/off, add marker, open the panel, skip back/forward
• Shift + mouse wheel over a video changes speed
• Speed from 0.07× to 16×, with "keep pitch" on, or off for varispeed (speed and pitch together, like a turntable)
• Pitch shift ±12 semitones with ±50 cents fine-tune, and reference tuning (A = 415 to 466 Hz)
• A–B loop with fine nudging and draggable handles on a timeline
• Practice ramp: start slow and speed up every time the loop repeats
• Saved loops with their own speed and pitch, named markers, and notes for each video
• Equalizer (bass, mid, treble), vocal reducer and volume boost up to 300%
• Works on audio players too, and plays your own audio and video files (nothing is uploaded)
• Tab audio mode for players that block sound processing
• Remember speed and pitch for each site or each video, or keep your speed across videos
• Turn PlaySpeed off on any site with one click
• "Time saved" counter
• Light and dark mode

How to use: hover over a video and use the overlay's − and + buttons, or press + / −. Click the speed number (or the toolbar button, or Alt+Shift+S) for pitch, loops, markers and sound.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/playspeed

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/playspeed
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800): `marketing/screenshots/1-overlay-panel.png`, `2-loop-markers.png`, `3-sound.png`, `4-dark.png`.
**Promo video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.

### Privacy practices tab

**Single purpose:**
PlaySpeed controls how video and audio play in the browser: playback speed, pitch, loops and sound, with an on-video speed control and keyboard shortcuts.

**activeTab:**
Lets the toolbar popup and keyboard shortcut talk to the tab the user is looking at, so the panel can control that tab's player. No page content is read.

**storage:**
Saves the user's settings (shortcut keys, overlay position, speed step) and, for each video, the loops, markers and notes the user creates, plus a "time saved" total. Stored locally (settings in browser sync storage); nothing is sent anywhere. Nothing is stored for private/incognito windows.

**tabCapture:**
Used only for "Use tab audio", which the user turns on from the panel menu for players whose sound can't be processed directly (for example DRM-protected or cross-origin media). It calls chrome.tabCapture.getMediaStreamId for the current tab, and the audio is pitch-shifted and equalized locally in an offscreen document, then played back. The audio is never recorded, stored or sent anywhere, and capture stops when the user turns it off, closes the tab or navigates away.

**offscreen:**
Hosts the audio processing for "Use tab audio" (reason USER_MEDIA): a service worker cannot play or process a media stream. The offscreen document exists only while tab audio is on.

**Host permission / content scripts on all sites (`<all_urls>`, all frames):**
The on-video speed control and keyboard shortcuts must appear on every video without a click; that is the main feature, and videos are often in embedded players (iframes). The content script only looks at the page's `<video>` and `<audio>` elements, the page address (to remember the user's loops and markers for that video) and the page title (shown in the panel). It does not read or send page text, form data, cookies or browsing history. Sound processing uses the Web Audio API on the page's own media element, entirely on the device.

**Web accessible resources:**
`pages/panel.html` is shown in an iframe over the video when the user clicks the speed overlay; `content/dsp.js` is the audio worklet that does the pitch shifting.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/playspeed/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

### Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

## Firefox Add-ons (AMO)

Upload `dist/playspeed-firefox.zip` (from `npm run package`).

**Name:** PlaySpeed — Video Speed, Pitch & Loop
**Summary:** Speed control on every video with shortcuts, plus pitch shift, A–B loops, markers and EQ for practice. Free & open source.
**Categories:** Photos, Music & Videos; Tabs (optional second)
**Licence:** MIT
**Privacy policy:** paste the text of `PRIVACY.md`.
**Homepage / support:** as for Chrome.
**Does the add-on use a minifier, bundler or other tool to generate code?** No. The package is the source in `extension/`; `scripts/build.mjs` only rewrites `manifest.json` for Firefox.

**Description:** use the Chrome description above, with these changes (Firefox has no tab capture API):
- remove the bullet "Tab audio mode for players that block sound processing";
- in "How to use", keep Alt+Shift+S (Firefox supports it) and add: "Change the keys in about:addons › ⚙ › Manage Extension Shortcuts, or on PlaySpeed's own settings page."

**Notes for reviewers:**
Content scripts run on all sites because the speed overlay and shortcuts appear on every video. The only network request is a HEAD request (or a 1-byte Range request) for the media URL the page is already playing, made from the page like the player's own request, with `redirect: 'manual'`,, to detect cross-origin redirects before routing it through Web Audio (a tainted element would go silent). No data is sent anywhere. Audio processing uses an AudioWorklet (`content/dsp.js`, plain JavaScript, no WebAssembly).

## Safari (App Store Connect)

Archive `safari/PlaySpeed/PlaySpeed.xcodeproj` in Xcode with your team, then submit as a macOS app.

**Name:** PlaySpeed for Safari
**Subtitle** (30 characters): Video speed, pitch and loops
**Keywords:** video speed,playback speed,pitch,transpose,loop,practice,music,youtube,shortcuts,equalizer
**Category:** Productivity (secondary: Music)
**Price:** Free
**App Privacy:** Data Not Collected
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/playspeed/PRIVACY.md
**Screenshots:** the four 1280×800 PNGs in `marketing/screenshots/`.

**Description:** the Chrome description without "Tab audio mode" and without "Change the keys in…" (Safari has no page to change its toolbar shortcut; the in-page keys can still be changed on PlaySpeed's settings page).

**Review note:**
PlaySpeed is a Safari web extension. The app itself only shows how to turn the extension on in Safari Settings › Extensions. To test: enable the extension, allow it on all websites, open any page with a video (for example a YouTube video), hover over the video and use the speed control in its top-left corner, or click the toolbar button for pitch, loops and sound.
