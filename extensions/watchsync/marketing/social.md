# WatchSync: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/` (`2-chat.png` and `3-call.png` first).

## X

> Spent the last few weeks building a browser extension and it's finally out 🎉
>
> WatchSync is a watch party for any site with a video: synced playback, chat, reactions and video calls, with no account and no server in the middle.
>
> Free, open source, browser to browser.
>
> [STORE LINK]

Optional reply:

> Fun part: there's no backend at all. The invite link carries a secret in its #fragment, browsers find each other through encrypted notes on public Nostr relays, then everything goes peer-to-peer over WebRTC.
>
> Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** WatchSync: a free, open-source alternative to Teleparty that works on any site and needs no account

> I wanted to watch things with friends without making everyone sign up for something. Teleparty only works on a fixed list of services, video chat is behind its Premium plan, and everything goes through its servers. Watch2Gether is nice too, but GIFs and persistent rooms are paid there. So I built an open-source alternative with no server at all: your browsers connect to each other directly. It works in Chrome, Firefox and Safari.
>
> **Free here, Premium on Teleparty or Watch2Gether**
>
> - **Video and voice calls** in the sidebar (peer-to-peer).
> - **Any site with an HTML5 video**, not a list of supported services.
> - **Images and GIFs in chat.** Paste or drop them; they go straight to your friends, not through a GIF service.
> - **Persistent rooms.** A room is just its link, so it works forever, and the popup lists recent rooms.
> - **A shared "Up next" queue**, plus right-click any link to add it.
>
> **Not in Teleparty or Watch2Gether at all**
>
> - **No account and no company in the middle.** Chat, video and sync go browser to browser, encrypted.
> - **Wait for everyone.** If someone's video is buffering, the party pauses and resumes together.
> - **Clickable timestamps.** Type 12:34 in chat and it jumps everyone there.
>
> **The basics you'd expect**
>
> - Synced play, pause, seek and speed.
> - Chat sidebar with *bold*, _italic_ and ~strike~.
> - Emoji reactions over the video, even in fullscreen.
> - Follow the host to the next episode.
> - "Only I control playback" for the host.
> - Your own name, emoji avatar and colour.
>
> **Privacy:** no account, no ads, no tracking, and I don't collect anything. The invite link carries a secret key in the part after `#`, which browsers never send to websites. To find each other, browsers post short encrypted notes to public Nostr relays (they only see ciphertext) and ask a public STUN server for their address, as any video call does. After that it's direct. You can change the relays and add your own TURN server in Settings. It's MIT licensed.
>
> **Known limitations**
>
> - Videos inside cross-origin iframes (a player embedded from another site) aren't synced yet; open the player's own page instead.
> - Netflix, Disney+ and the like need everyone to have their own subscription, same as Teleparty.
> - Some corporate networks and mobile carriers block direct connections. Adding a TURN server fixes that.
> - Everyone connects to everyone, so it's meant for friend-sized groups (about 6 with video on).
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync
>
> If you try it on a site where sync doesn't work, please tell me which one. Those reports are the most useful thing right now.
>
> *Not affiliated with Teleparty or Watch2Gether.*

## Hacker News

**Title:** Show HN: WatchSync – Serverless, open-source watch parties for any web video
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/watchsync

**First comment** (post it immediately after submitting):

> Hi HN. WatchSync is a browser extension (Chrome, Firefox, Safari) that syncs an HTML5 video between friends and adds a sidebar with chat, reactions and video calls. It's a free alternative to Teleparty and Watch2Gether, with one constraint I set myself: no server of my own.
>
> **Connecting.** The invite is the page URL plus `#watchsync=<32 random bytes>`. The fragment never reaches the website. From that key each browser derives a topic and an AES-GCM key. Newcomers post encrypted `hello`, then SDP offer and answer, as ephemeral Nostr events (kind 21059) signed with a throwaway key, to a few public relays. Relays see a random topic and ciphertext. Public STUN (Google, Cloudflare) handles NAT discovery; you can add a TURN server for strict NATs. After that it's a full WebRTC mesh: one data channel for chat and sync, plus camera/mic tracks, with renegotiation over the data channel. The Nostr client and BIP-340 signatures are written from scratch, with no dependencies.
>
> **Sync.** It's leaderless. The shared state is "time T at moment M, change N by person P". The newest change wins, each peer re-anchors it with the measured round-trip time, and drift above 1.5 s is corrected. Buffering pauses the room until everyone catches up.
>
> **Finding the video.** The agent looks for the main `<video>`, including in shadow roots and same-origin frames. Netflix errors out and YouTube snaps back when you set `currentTime` directly, so on those two sites a tiny main-world script calls the player's own seek function.
>
> **Permissions.** At install it asks only for `activeTab`, `scripting`, `storage` and `contextMenus`. Nothing runs until you start or join a party from the toolbar. At that point it asks for access to that one site, so the party survives reloads and next-episode navigation. The sidebar is an iframe of an extension page, so the site can't read the chat. It doesn't read history or cookies, and the only page data it shares with your party is the video state and the page's URL and title.
>
> Known gaps: cross-origin iframe players aren't synced, and a mesh tops out around 6 people with video on. MIT licensed. I'd love to hear about sites where sync breaks.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code, the MIT licence and "no server" |
| r/coolgithubprojects | Link straight to the repo |
| r/LongDistance | Movie nights across cities, no account to set up (check the rules first) |
| r/webrtc | Technical angle: Nostr relays as serverless signalling |
| r/nostr | A non-social use of ephemeral events |
| r/webdev | Showoff Saturday thread only |
| r/firefox, r/chrome | Check the rules first |

**Skip:** r/Netflix, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
