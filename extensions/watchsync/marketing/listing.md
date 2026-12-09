# WatchSync: store submission text

## Chrome Web Store: Store listing tab

**Package:** `dist/watchsync-chrome.zip` (from `npm run package`)
**Name:** WatchSync — Watch Party with Chat & Video
**Summary** (= manifest description, 127/132 chars): Watch videos in sync with friends on any site, with chat, reactions and video calls. No account, no server. Free & open source.
**Category:** Social & Communication (alternative: Entertainment)
**Language:** English

**Detailed description:**

WatchSync lets you watch videos with friends at the same time, wherever they are. Start a party, send the link, and when anyone plays, pauses, seeks or changes the speed, everyone's video does the same. It works on any site with an HTML5 video, not a fixed list of services. Chat, react and talk on camera in a sidebar next to the video. There's no account and no WatchSync server: browsers connect directly to each other, encrypted.

Free and open source. No account, no ads, no tracking, and nothing to subscribe to.

Features
• Synced play, pause, seek and playback speed on any site with an HTML5 video
• One-click invite link; friends open it and click the toolbar button to join
• Chat sidebar next to the video, with *bold*, _italic_ and ~strike~, links, images and GIFs, and a typing indicator
• Clickable timestamps: a time like 12:34 in chat jumps everyone there
• Emoji reactions that float over the video, even in fullscreen (the host can turn them off)
• Peer-to-peer video and voice calls, with mute and camera toggles
• "Up next" queue: add this page or a link, watch an item now (everyone goes there), remove; right-click any link to add it during a party
• Follow the host to the next episode or video automatically
• Wait for everyone: if someone is buffering, the party pauses and resumes together
• Host-only control ("Only I control playback")
• Your own name, emoji avatar and colour; see who's here, with a crown for the host
• Rooms last as long as their link: rejoin recent rooms from the popup
• Light and dark mode, following your system

How to use: open a video page, click the WatchSync toolbar button (or press Alt+Shift+W) and choose Start a watch party. The invite link is copied; send it to your friends. Each friend opens it, clicks their WatchSync button and chooses Join the watch party. On services that need a subscription, everyone watches on their own account.

Source code, issues and feature requests: https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots** (1280×800): `marketing/screenshots/1-start.png` (popup over a page: start a party), `2-chat.png` (three people in sync, chat sidebar), `3-call.png` (video call tiles in the sidebar), `4-dark.png` (dark mode, Up next queue).
**Promo video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.
**Small promo tile (optional):** 440×280.

## Chrome Web Store: Privacy practices tab

**Single purpose:**
WatchSync keeps the video on a web page in sync between friends (play, pause, seek, speed) and adds a party sidebar with chat, reactions and video calls, connecting the participants' browsers directly to each other.

**activeTab:**
Gives temporary access to the current tab when the user clicks the toolbar button (or presses the keyboard shortcut) and chooses Start a watch party or Join the watch party. This is what lets WatchSync add the party to the tab the user picked, and nothing else, without site access at install.

**scripting:**
Used only on a tab that is in a party. `chrome.scripting.executeScript` injects `agent.js`, which adds the party sidebar (an iframe of the extension's own `party.html`, so the site can't read the chat), finds the page's main `<video>` element, reports and applies play/pause/seek/speed, and draws reactions and chat bubbles over the video. It re-injects the agent after the party tab reloads or follows the host to the next episode, and calls small functions in that tab to show the sidebar, pass a queue item to it, or remove everything when the user leaves. On Netflix and YouTube only, it also injects `site-main.js` into the page's main world, because those players reject direct `currentTime` changes; that script listens for a seek time from the agent and calls the player's own seek function, and reads or sends nothing. The only page data WatchSync reads is the video element's state and the party tab's address and title (shared with party members so they can follow to the next episode). It does not read browsing history, cookies, form data or any other page content.

**storage:**
`storage.sync` holds the user's settings (name, avatar, colour, behaviour toggles, relay and STUN/TURN lists). `storage.local` holds the recent-rooms list (room link, page address and title, last used; never for private windows; the user can delete it in Settings) and the sidebar width. `storage.session` (memory only, cleared when the tab or browser closes) holds the per-tab party state: which tab is in which room, chat history and playback state.

**contextMenus:**
Adds "Add link to WatchSync queue" and "Add page to WatchSync queue" to the right-click menu. The items are hidden unless a party is going on, and they only add the clicked link or the current page (address and title) to the party's "Up next" queue.

**Host permission (optional `<all_urls>`):**
Optional and never requested at install. When the user starts or joins a party, the popup requests access to that one site only (`chrome.permissions.request` for the site's origin), so the party can come back after the page reloads or moves to the next episode, which activeTab alone doesn't cover. Declining still works for the current page. Granted sites are listed on the options page, where the user can remove them.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package.

**Data usage:** Check none of the data types. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

The developer collects nothing and runs no server. For completeness (this is also in PRIVACY.md): party content (chat, images, reactions, playback, the party page's address and title, camera and microphone while a call is on) goes directly to the other party members over WebRTC, encrypted with DTLS. To find each other, browsers post short handshake notes to public Nostr relays (defaults: nos.lol, nostr.mom, relay.snort.social, relay.nostr.net); the notes are encrypted with AES-GCM using a key derived from the invite link's secret, which is in the URL fragment and never reaches the relays or the website, and they are ephemeral, signed with a throwaway key. Public STUN servers (Google, Cloudflare) answer a standard WebRTC request for the browser's public address. Relays and STUN servers see the user's IP address, as any server does; they can be changed in Settings, and a TURN server is used only if the user adds one.

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/watchsync/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

## Chrome Web Store: Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

---

## Firefox Add-ons (AMO)

**Package:** `dist/watchsync-firefox.zip` (from `npm run package`; Firefox 140 or later)
**Name:** WatchSync — Watch Party with Chat & Video
**Add-on URL slug:** watchsync
**Summary** (≤250 chars): Watch videos in sync with friends on any site, with chat, reactions and video calls. No account, no server. Free & open source.
**Categories:** Social & Communication; Photos, Music & Videos
**License:** MIT License
**Homepage:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync
**Support site:** https://github.com/luistodobom/OpenRobin/issues
**Privacy policy:** paste the text of `PRIVACY.md`.

**Description** (the Chrome text without Chrome-only features):

WatchSync lets you watch videos with friends at the same time, wherever they are. Start a party, send the link, and when anyone plays, pauses, seeks or changes the speed, everyone's video does the same. It works on any site with an HTML5 video, not a fixed list of services. Chat, react and talk on camera in a sidebar next to the video. There's no account and no WatchSync server: browsers connect directly to each other, encrypted.

Free and open source. No account, no ads, no tracking, and nothing to subscribe to.

Features
• Synced play, pause, seek and playback speed on any site with an HTML5 video
• One-click invite link; friends open it and click the toolbar button to join
• Chat sidebar next to the video, with *bold*, _italic_ and ~strike~, links, images and GIFs, and a typing indicator
• Clickable timestamps: a time like 12:34 in chat jumps everyone there
• Emoji reactions that float over the video, even in fullscreen (the host can turn them off)
• Peer-to-peer video and voice calls, with mute and camera toggles
• "Up next" queue: add this page or a link, watch an item now (everyone goes there), remove; right-click any link to add it during a party
• Follow the host to the next episode or video automatically
• Wait for everyone: if someone is buffering, the party pauses and resumes together
• Host-only control ("Only I control playback")
• Your own name, emoji avatar and colour; see who's here, with a crown for the host
• Rooms last as long as their link: rejoin recent rooms from the popup (rooms joined in private windows aren't remembered)
• Light and dark mode, following your system

How to use: open a video page, click the WatchSync toolbar button (or press Alt+Shift+W) and choose Start a watch party. Send the copied link; each friend opens it, clicks their WatchSync button and chooses Join the watch party.

Source code: https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync

**Technical details for reviewers:**
- Does this add-on use a minifier, bundler or code generator? **No.** The submitted files are the source files in the repository, unmodified apart from the manifest that `scripts/build.mjs` generates for Firefox.
- Data collection: none (`data_collection_permissions: { required: ["none"] }`).
- Notes for reviewers: "WatchSync syncs an HTML5 video between friends. Nothing runs until the user starts or joins a party from the toolbar popup; then agent.js is injected into that tab, and site access is requested for that one origin so the party survives reloads. On Netflix and YouTube, site-main.js is injected into the page world only to call the player's own seek function. Peers find each other by posting AES-GCM-encrypted, ephemeral Nostr events (kind 21059) to public relays, then connect over WebRTC; the room key stays in the URL fragment. lib/nostr.js and lib/schnorr.js are a small self-written Nostr client and BIP-340 implementation with no dependencies. No remote code, no analytics. To test: open https://commons.wikimedia.org/wiki/File:Caminandes-_Llama_Drama_-_Short_Movie.ogv?embedplayer=yes in two windows with different profiles, start a party in one and open the copied link in the other."

---

## Safari / App Store Connect

The Xcode project is in `safari/WatchSync` (bundle id `io.github.luistodobom.WatchSync`, macOS 14+). Build with `npm run safari`, then archive in Xcode.

**App name:** WatchSync — Watch Party
**Subtitle** (≤30): Watch videos with friends
**Promotional text:** Watch any web video in sync with friends, with chat, reactions and video calls. No account, no server. Free and open source.
**Keywords** (≤100): watch party,sync,watch together,movie night,group chat,video call,stream,friends,co-watch,party
**Category:** Social Networking (alternatives: Entertainment, Utilities)
**Price:** Free
**Support URL:** https://github.com/luistodobom/OpenRobin/issues
**Marketing URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync
**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/watchsync/PRIVACY.md
**App Privacy:** Data Not Collected.
**Screenshots:** the four 1280×800 PNGs from `marketing/screenshots/` (accepted sizes include 1280×800 and 2880×1800).

**Description:** use the Firefox description above. In Safari the keyboard shortcut can't be changed, and Safari asks for the camera per site when you start a video call.

**Review notes:**
"WatchSync is a Safari Web Extension. The app itself only shows how to turn the extension on in Safari › Settings › Extensions. To test: enable WatchSync there, open https://commons.wikimedia.org/wiki/File:Caminandes-_Llama_Drama_-_Short_Movie.ogv?embedplayer=yes, click the WatchSync toolbar button and choose Start a watch party (allow the site when asked). The invite link is copied. Open the link in a second Safari window or on a second Mac, click the toolbar button and choose Join the watch party: playing, pausing or seeking in one window does the same in the other, and the sidebar shows the chat. No account is needed and no data is collected; the browsers connect directly to each other over WebRTC, after an encrypted handshake through public Nostr relays."
