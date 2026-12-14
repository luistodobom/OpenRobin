# NightPages: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4`, or 2–4 images from `screenshots/` (`2-before-after.png` works best on its own).

## X

> Spent the last few weeks building a dark mode extension and it's finally out 🎉
>
> NightPages makes every website dark, and it checks that every text colour it creates stays readable. If a site already has its own dark theme, it uses that.
>
> Free, open source, nothing leaves your browser.
>
> [STORE LINK]

Optional reply:

> The fun part: it doesn't just invert the page. It rewrites each site's CSS colour by colour, by role (background, text, border), and pushes text up to WCAG 4.5:1 against the background it actually sits on.
>
> Code's here: github.com/luistodobom/OpenRobin

## Reddit

**Title:** NightPages: a free, open-source alternative to Dark Reader that uses a site's own dark mode when it has one

> I've used Dark Reader for years, but the in-extension "activate / pay" prompts started to bug me, and some sites came out with grey-on-grey text I could barely read. So I built an open-source alternative that does everything I used, with no prompts, and fixes the things that annoyed me. It works in Chrome, Firefox and Safari.
>
> **Free here, nagging to pay in Dark Reader**
>
> - **Nothing to activate.** No email, no code, no banners. Every feature is in the free build.
>
> **Not in Dark Reader at all**
>
> - **Readable text guarantee.** Every text colour it generates is checked against the background behind it and lightened until it reaches WCAG 4.5:1 contrast. On Hacker News, for example, the grey text goes from 19% of text being readable to 100%.
> - **Uses the site's own dark theme.** If a page ships `prefers-color-scheme: dark` styles (GitHub, MDN, Reddit…), NightPages switches those on instead of generating colours, so it looks the way the designers intended.
> - **Dim images** slider for night reading.
>
> **The basics you'd expect**
>
> - Four engines: one that recolours the page properly, two that invert it, and a simple dark style.
> - Dark or light theme, brightness, contrast, sepia, grayscale, custom colours, fonts and text stroke.
> - Per-site on/off, per-site themes, site lists with wildcards, paths and regexes.
> - Schedule: at night for your time zone (no location needed), set times, or system dark mode.
> - Already-dark sites left alone, per-site CSS fixes, dark PDFs (Chrome), shortcuts, sync, import/export.
>
> **Privacy:** no account, no ads, no tracking. It's MIT licensed. To recolour cross-origin style sheets it re-downloads them without cookies; that's the only network request it makes, and the privacy policy explains it.
>
> **Known limitations**
>
> - Canvas-drawn apps (Google Docs, Figma, maps) can't be recoloured with CSS; use an Invert colours engine or turn it off for those sites.
> - Browser pages and extension stores can't be themed by any extension.
> - Closed shadow roots in some web components keep their original colours.
>
> Chrome Web Store: [STORE LINK]
> Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages
>
> If you switch from Dark Reader, I'd really like to hear about any site where mine does worse.
>
> *Not affiliated with Dark Reader.*

## Hacker News

**Title:** Show HN: NightPages – open-source dark mode for every website
**URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/nightpages

**First comment** (post it immediately after submitting):

> Hi HN. NightPages is a browser extension (Chrome, Firefox, Safari) that gives every site a dark theme. I built it as a free, open-source alternative to Dark Reader, without the activation prompts.
>
> **How it recolours.** The default engine reads every style sheet (including adopted sheets, shadow roots, `@layer`/`@container`/nesting and CSS-in-JS added later) and writes an override sheet after each one. Colours are mapped by role: backgrounds get dark, text gets light, borders get mid-tone. This happens in HSL, keeping the original chroma, so brand colours survive. CSS variables are hard because one variable can be used as a background in one place and as text in another. So each colour variable gets one copy per role, and every `var()` is rewritten to point at the right one.
>
> **Readable text.** Each mapped text colour is pushed until it reaches 4.5:1 contrast against the theme background. The test suite measures the share of visible text at ≥4.5:1 on real sites; transformed pages score 98–100%.
>
> **Native dark themes.** If a site has `prefers-color-scheme: dark` rules, NightPages makes those unconditional and sets `color-scheme: dark` instead of generating colours, then checks the page is actually dark.
>
> **Permissions.** It needs host access to all sites, because a dark theme has to be applied at `document_start` before the page paints, and `activeTab` would need a click on every page. Browsers don't let content scripts read cross-origin style sheets, so the background script re-fetches them with `credentials: 'omit'` (no cookies). It does the same for small images, to tell whether a black logo on a transparent background would vanish. Nothing else leaves the browser. There's no analytics and no remote code.
>
> No build step, no framework: the code in the repo is the code that ships, and it's MIT licensed. Sites where it breaks are especially welcome.

Post Tuesday to Thursday, 7–9am PT. Stay for 2–3 hours to reply, and never ask anyone for upvotes.

## Where to post

**Main:** r/chrome_extensions. Post here first and answer every comment for the first couple of hours.

**Then**, spread over about a week, with a different opening each time:

| Subreddit | Angle |
|---|---|
| r/SideProject | "I built this" |
| r/opensource | Lead with the code and the MIT licence |
| r/coolgithubprojects | Link straight to the repo |
| r/darkmode | Before/after screenshots; the native-dark-theme feature |
| r/accessibility | The 4.5:1 readable-text guarantee (check the rules; frame it as a question for feedback) |
| r/firefox, r/chrome, r/Safari | Check the rules first |

**Skip:** r/productivity, r/privacy and r/InternetIsBeautiful. They usually remove self-promotion.
