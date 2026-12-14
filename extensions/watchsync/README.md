# WatchSync

Watch videos in sync with friends on any website, with group chat, reactions, a shared "Up next" queue and video calls. There is no account and no server: browsers connect directly to each other, encrypted. WatchSync is an open-source alternative to Teleparty (formerly Netflix Party) and the Watch2Gether extension, and is not affiliated with either.

Start a party from the toolbar button. WatchSync copies an invite link; friends open it and click their WatchSync button to join. From then on, when anyone plays, pauses, seeks or changes the speed, everyone's video does the same.

## Compared with the incumbents

| | Teleparty free | Teleparty Premium | Watch2Gether (+ PLUS/PRO) | **WatchSync** |
|---|---|---|---|---|
| Synced play / pause / seek | ✓ | ✓ | ✓ | ✓ |
| Sites | 9 services | 30+ services | Embeddable sites, others via W2gSync | **Any site with an HTML5 video** |
| Chat, reactions, nicknames | ✓ | ✓ + custom | ✓ | ✓ |
| Host-only control | ✓ | ✓ | Owner/moderator roles | ✓ |
| Video and voice chat | – | ✓ | ✓ (up to 10) | ✓ (peer-to-peer) |
| GIFs / images in chat | – | – | PLUS | ✓ (sent directly, no GIF service) |
| Shared queue / playlist | – | – | ✓ | ✓ (+ right-click *Add to queue*) |
| Persistent rooms | – | – | PLUS/PRO | ✓ (a room is its link) |
| Follow the host to the next episode | ✓ | ✓ | – | ✓ |
| Pause for everyone while someone buffers | – | – | – | ✓ |
| Clickable timestamps in chat | – | – | – | ✓ |
| Account needed | No | Yes | For saved rooms | **No** |
| Who relays your chat | Teleparty's servers | Teleparty's servers | w2g.tv | **Nobody: browser to browser, encrypted** |
| Price | Free | Subscription | Free with ads / subscription | **Free, open source** |

## Install

**Chrome** (and Edge, Brave, Arc):
1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose `extensions/watchsync/extension`.

**Firefox** (140 or later):
1. `npm run build` (or `node scripts/build.mjs firefox`).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and choose `dist/firefox/manifest.json`.

**Safari** (macOS 14 or later):
1. `npm run safari` builds the wrapper app (ad-hoc signed) and opens it.
2. In Safari: Settings → Advanced → turn on *Show features for web developers*; then Develop → Developer Settings → turn on *Allow unsigned extensions* (Safari turns this off every time it quits).
3. Settings → Extensions → turn on WatchSync, and allow it on the video sites you use.

## How to use

1. Open the video page (Netflix episode, YouTube video, anything with a video).
2. Click the WatchSync toolbar button → **Start a watch party**. The invite link is copied.
3. Send the link. Each friend opens it, clicks their WatchSync button and chooses **Join the watch party** (or pastes the link into **Join with a link** from any page).
4. Watch. Chat, react, open **Up next** to queue the next video, or click the camera to start a video call.

Everyone watches on their own account for sites that need one (Netflix, Disney+, …), exactly as with Teleparty.

## Browser differences

| | Chrome | Firefox | Safari |
|---|---|---|---|
| Party, sync, chat, queue | ✓ | ✓ | ✓ |
| Video chat | ✓ | ✓ | ✓ (Safari asks for the camera per site) |
| Right-click *Add to WatchSync queue* | ✓ | ✓ | ✓ |
| Keyboard shortcut (Alt+Shift+W opens the popup) | change at `chrome://extensions/shortcuts` | change in the add-ons manager | fixed |
| Private windows | separate instance ("split") | shared instance; private rooms aren't remembered | same as Firefox |

## Private windows

Rooms you join from a private or incognito window are never written to the recent-rooms list. The party state for a tab lives in memory-only session storage and is deleted when the tab closes. Chrome runs a separate WatchSync instance for incognito.

## How it works

- **No server.** Every party member connects to every other member over WebRTC. To find each other the first time, they post short encrypted notes (hello, offer, answer) to a few public Nostr relays under a topic derived from the room key. The notes are ephemeral (relays forward them and don't store them), encrypted with AES-GCM using the room key, and signed with a throwaway key. Public STUN servers help the browsers find a direct path through home routers. After that, relays are no longer involved. You can change relays and add a TURN server in Settings.
- **The room key is in the link's `#fragment`**, which browsers never send to websites, so neither the video site nor the relays learn it.
- `extension/agent.js`: injected into the video tab when you start or join. Adds the sidebar (an iframe of an extension page, so the site can't read the chat), narrows the page to make room, finds the main `<video>` (including in shadow roots and same-origin frames), reports what you do with it and applies what the party decides, and draws reactions and chat bubbles over the video.
- `extension/pages/party.js`: the party itself, in the sidebar. Playback sync is leaderless: the shared state is "time T at moment M, change number N by person P"; the newest change wins, each member re-anchors it using the measured round-trip time, and corrects drift above 1.5 s.
- `extension/lib/mesh.js`: signalling and the WebRTC mesh (data channel for chat and sync, camera/mic tracks, renegotiation over the data channel).
- `extension/lib/nostr.js`, `extension/lib/schnorr.js`: a minimal Nostr client and BIP-340 signatures (no dependencies).
- `extension/site-main.js`: on Netflix and YouTube only, seeks through the site's own player API, because those players reject direct `currentTime` changes.
- `extension/background.js`: remembers which tab is in which party, re-injects the agent after reloads and next-episode navigation, context menu, toolbar badge.

## Development

```bash
npm install
npm test                 # BIP-340 vectors + two-browser end-to-end party test (real relays)
node test/web.mjs        # real public sites (YouTube, TED, Dailymotion, …), two browsers each
node test/ui.mjs         # screenshots of every surface, light and dark, incl. a video call
npm run test:firefox     # the same party flow in headless Firefox
npm run build            # dist/chrome, dist/firefox, dist/safari
npm run package          # store zips
npm run icons            # re-render PNG icons from the SVGs
npm run screenshots      # marketing/screenshots
npm run video            # marketing/demo-video.mp4
```

## Limitations

- **Connections:** most home networks connect directly. Some corporate networks and mobile carriers block direct connections; add a TURN server in Settings for those.
- **Party size:** everyone connects to everyone. Text-only parties work well up to about 15 people; with video chat, about 6.
- **Relays:** if all configured relays are unreachable, new people can't join (people already connected stay connected). Settings → Connection → *Test relays*.
- **Videos inside cross-origin iframes** (a player embedded from another site) aren't synced yet; open the player's own page instead.
- **Fullscreen:** in a video's own fullscreen the sidebar is hidden, but new messages and reactions appear over the video. Use ⋮ → *Fullscreen with chat* to keep the sidebar.
- Netflix, Disney+, Prime Video, Max and Hulu need each person's own subscription. Their players were not tested by us (they need accounts); generic sync applies to them, plus a Netflix seek adapter.

## License

MIT. See [LICENSE](../../LICENSE).
