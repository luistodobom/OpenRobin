# WatchSync: spec

An open-source, serverless replacement for two watch-party extensions, built clean-room from their public store pages, websites and help pages. Not affiliated with either.

## 1. The incumbents

| | Teleparty (formerly Netflix Party) | Watch2Gether |
|---|---|---|
| Store | [oocalimimngaihdkbihfgmpkcpnmlaoa](https://chromewebstore.google.com/detail/netflix-party-is-now-tele/oocalimimngaihdkbihfgmpkcpnmlaoa) | [cimpffimgeipdhnhjohpbehjkcdpjolg](https://chromewebstore.google.com/detail/watch2gether/cimpffimgeipdhnhjohpbehjkcdpjolg) |
| Developer | Teleparty (Delaware C Corp) | Watch2Gether GmbH |
| Users / rating | 10M / 4.0 (17.5K) | 900K / 3.5 (131) |
| Price | Free; Premium subscription (price not published on the store) | Free with ads; PLUS and PRO subscriptions |
| Servers | Its own servers relay chat and sync | Rooms live on w2g.tv |

### Teleparty
Free:
- Synchronised play / pause / seek on 9 services (Netflix, YouTube, Disney+, Max, Hulu, Prime Video, …).
- Group chat in a sidebar next to the video; nicknames and icons.
- Emoji reactions; the host can turn reactions off.
- Party link to invite friends; guests click the extension button to join.
- "Only I have control" (host-only playback control).

Premium:
- Video and HD audio chat.
- Custom reactions, chat profiles and badges.
- 23–28 more services (Crunchyroll, Paramount+, Peacock, Apple TV, Mubi, …).

### Watch2Gether
Extension:
- Quick access to your rooms; who is online.
- Send the page you are on into a room (shared playlist).
- "W2gSync": sync any HTML5 video on sites that cannot be embedded (Netflix, Disney+, Prime…).

Site (free): synced player, chat with `*bold*` `_italic_` `~strike~`, playlists (normal / shuffle / voting), webcams for up to 10, screen sharing, owner / moderator / member permissions, rooms by link.

PLUS / PRO (paid): no ads, chat colour, more reactions and confetti, animated GIFs in chat, persistent rooms, restrict access.

## 2. WatchSync feature list

The defining constraint: **no server of our own.** Browsers connect directly to each other (WebRTC). To find each other the first time, they post encrypted notes to public Nostr relays (see §4). Everything after that is peer-to-peer and end-to-end encrypted (DTLS).

Must-have (parity, paid made free):
- [x] Sync play / pause / seek / playback speed on **any site with an HTML5 video**, with site adapters where plain `<video>` control is not enough (Netflix seeking).
- [x] Invite link (the page URL + `#watchsync=<room key>`); guests open it and click the toolbar button (or paste the link into the popup).
- [x] Chat sidebar next to the video, resizing the page so nothing is covered; hide/show; unread badge.
- [x] Nicknames and avatars (emoji on a colour), "who's here" list, host crown.
- [x] Join / leave / "Ana paused at 12:34" notices.
- [x] Emoji reactions floating over the video, including in fullscreen; host can turn them off.
- [x] Host-only control ("Only I have control").
- [x] **Video and voice chat** (Teleparty Premium): camera and mic tiles in the sidebar, mute and camera toggles.
- [x] Chat formatting `*bold*` `_italic_` `~strike~`, links, typing indicator.
- [x] **Images and GIFs in chat** (W2G PLUS): paste or drop a file; sent peer-to-peer, never via a GIF service.
- [x] Shared **queue** ("Up next", W2G playlist): add this page or a link, play next, remove; right-click a link → *Add to WatchSync queue*.
- [x] **Persistent rooms** (W2G PLUS/PRO): a room is just its key, so a link works forever; the popup lists recent rooms to rejoin.
- [x] Follow the host to the next episode or video (auto, on by default).

Improvements (in neither incumbent):
1. **No accounts and no company in the middle.** Nothing to sign up for; chat and video go browser-to-browser, encrypted.
2. **Works on any site with a video**, not a fixed list of services, and across services (each person can watch on their own account).
3. **Wait for everyone:** when someone is buffering, the party pauses for them and resumes together (on by default).
4. **Clickable timestamps:** a time like `12:34` in chat jumps everyone there.
5. Clock-corrected sync: each peer measures its clock offset and round-trip time, so a seek lands at the same moment for everyone.

Later (not in v1):
- Screen sharing (DRM video shows black when shared, so it doesn't help for the main use case).
- Voting playlist mode.
- Moderator role (host-only control covers the main need).
- Sync of videos inside cross-origin iframes (embedded players on third-party sites). v1 controls videos in the page itself and in same-origin frames.

## 3. Main action and defaults

- Toolbar button → popup: **Start a watch party** (one click: starts, copies the invite link, opens the sidebar). If the page URL has an invite, the primary row is **Join the party** instead.
- Defaults: sidebar open, reactions on, follow host navigation on, wait-for-buffering on, sound off, video chat off until you click the camera.
- Settings page: your name and avatar, behaviour toggles, toolbar icon, advanced connection settings (relay list, STUN/TURN), recent rooms.

## 4. How peers connect (no server)

- Room key: 32 random bytes in the URL **fragment** (never sent to the website or to relays).
- Topic = SHA-256("watchsync/topic/v1" ‖ key); AES-GCM key = SHA-256("watchsync/aes/v1" ‖ key).
- A newcomer posts `hello`; for each pair, the smaller id posts an SDP offer and the other an answer. Ephemeral Nostr events (kind 21059), signed with a throwaway key, encrypted with the room key. Relays see random topics and ciphertext.
- ICE: public STUN (Google, Cloudflare) to traverse home routers. Optional TURN server in settings for networks where direct connections fail.
- Mesh topology: every member connects to every other. Good up to about 8 people with video chat, more for text only.

## 5. Permissions

| Permission | Why |
|---|---|
| `activeTab` | Start or join a party on the tab you clicked the button on. |
| `scripting` | Inject the sync agent and the sidebar into that tab. |
| `storage` | Settings (sync), recent rooms and chat history for open parties (local/session). |
| `contextMenus` | *Add to WatchSync queue* on links and pages. |
| optional host access, per site | Asked once per site when you start or join a party there, so the party survives reloads and next-episode navigation. Declining still works for the current page. |

No `tabs`, no `<all_urls>` at install, no `webRequest`.

Per browser:
- Chrome: service worker background; sidebar iframe hosts the connection.
- Firefox: event page; same code. `incognito: spanning`.
- Safari: same code; camera in the sidebar depends on Safari's per-site camera prompt.

## 6. Test sites (real, public)

1. YouTube video page (SPA navigation, ads, own player)
2. Vimeo video page
3. Dailymotion
4. Internet Archive (`archive.org/details/BigBuckBunny_124`), plain HTML5
5. Wikimedia Commons video file page
6. TED talk page
7. Twitch VOD / clip
8. Blender studio / peach.blender.org Big Buck Bunny (direct MP4)
9. Netflix, Disney+, Prime Video, Max, Hulu: need the user's accounts; adapters written from public behaviour, verified only if the user signs in.

## 7. Open questions (answered)

- Connection method: invite link via public Nostr relays + public STUN, P2P after that (user, 2026-12-08).
- Video chat: included (user, 2026-12-08).
