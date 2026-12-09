# WatchSync privacy policy

WatchSync is a browser extension for Chrome, Firefox and Safari that lets you watch videos in sync with friends. It has no server, no account and no analytics.

## What WatchSync does not do

- It does not collect, sell or share any personal data with its developers or anyone else. There is no WatchSync server to send it to.
- It does not track the pages you visit. It only runs on a tab after you start or join a party there.
- It does not load remote code or show ads.

## What leaves your browser, and where it goes

When you are in a party:

- **To the other people in your party, directly (peer-to-peer, encrypted with WebRTC's DTLS):** your chosen name, avatar and colour; chat messages and images you send; reactions; play, pause, seek and speed changes; the address and title of the page you are watching (so others can follow you to the next episode); your camera and microphone, only while you have video chat on.
- **To public Nostr relays (only to find each other):** short notes needed to set up the direct connection (a "hello" and the WebRTC connection offer and answer, which include network addresses your browser can be reached at). The notes are encrypted with your room's key, which the relays never see, and signed with a random key made for that session. They are ephemeral: relays pass them on to party members and don't store them. The relays can see your IP address, as any website you connect to can. The default relays are `nos.lol`, `nostr.mom`, `relay.snort.social` and `relay.nostr.net`; you can change them in Settings.
- **To public STUN servers** (Google's and Cloudflare's by default, changeable in Settings): a standard WebRTC request that tells your browser its public network address. No party content is sent.
- **To a TURN server**, only if you configure one in Settings.

As with any peer-to-peer connection, people in your party can see your IP address.

## What is stored on your device

- **Settings** (name, avatar, colour, preferences, relay list) in your browser's extension storage, synced with your browser profile if you use browser sync.
- **Recent rooms** (room link, page address and title, last used) in local extension storage, so you can rejoin. Rooms joined from private windows are not stored. You can delete them in Settings.
- **The current party's chat and playback state**, in memory-only session storage, deleted when you close the tab or the browser.

## Private and incognito windows

Chrome runs a separate WatchSync instance for incognito windows. In Firefox and Safari, rooms joined from private windows are never added to the recent-rooms list, and party state is memory-only.

## Permissions

- *activeTab* and *scripting*: to add the party sidebar and sync to the tab where you clicked the button.
- *Site access* (asked per site when you start or join): so the party continues after the page reloads or moves to the next episode.
- *storage*: settings, recent rooms, current party state.
- *contextMenus*: "Add to WatchSync queue" on links.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
