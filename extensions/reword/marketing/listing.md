# Store submission text

## Chrome Web Store: Store listing tab

**Category:** Productivity › Tools (or Communication)
**Language:** English

**Name:** ReWord — Private AI Writing & Translation

**Summary (from the manifest, 132 characters max):**
Grammar, rewrites and translation of text, pages and documents, with the AI on your device. Offline, unlimited, free and open source.

**Detailed description:**

ReWord checks your writing as you type and translates text, whole pages and documents, using Gemini Nano, the AI model built into Chrome, so everything runs on your own computer. Nothing you write or read is sent anywhere. It works offline, with no account, no monthly limits and no upsell.

Writing
• Spelling, grammar and punctuation underlined as you type, in any text box or editor (Gmail, Outlook, LinkedIn, Reddit, GitHub, WordPress, Notion-style editors…)
• Click an underline to see the fix and why; accept, dismiss, or add the word to your dictionary. Or accept every fix at once
• Style suggestions for clarity, fluency, passive voice, inclusive and informal language; turn any rule off
• Rewrite a sentence or the whole text: improve, shorten, expand, more formal, more casual, friendlier, more confident, simpler, more fluent, more human, or as a list
• Write with AI right in the field: "write a polite reply declining the meeting"
• Tone detection and "How will this read?" feedback
• Definitions and synonyms when you double-click a word
• Cite this page in APA, MLA or Chicago style
• English dialects (US, UK, Canada, Australia, India) and checking in Spanish, French, German and Japanese too
• Turn checking off for a site or a single field

Translation
• Translate the whole page, side by side with the original or replacing it, and back with one click. New content (infinite feeds) is translated as it appears
• Translate any selection, with an explanation of idioms and terms
• Translate documents and keep their layout: PDF, Word, PowerPoint, Excel, OpenDocument, EPUB, HTML, Markdown, TXT, CSV and subtitle files. No page limit
• Bilingual subtitles on YouTube and other videos
• Right-to-left languages such as Arabic and Hebrew

The first time, Chrome downloads Gemini Nano (about 4 GB, once). ReWord asks before starting it. It needs Chrome 138 or later, 22 GB of free disk space and a GPU with more than 4 GB of memory or 16 GB of RAM.

Free and open source (MIT): https://github.com/luistodobom/OpenRobin/tree/main/extensions/reword

**Homepage URL:** https://github.com/luistodobom/OpenRobin/tree/main/extensions/reword
**Support URL:** https://github.com/luistodobom/OpenRobin/issues

**Screenshots:** `marketing/screenshots/1-check.png` … `4-documents.png` (1280×800).
**Video:** upload `marketing/demo-video.mp4` to YouTube (unlisted is fine) and paste the link.

## Chrome Web Store: Privacy practices tab

**Single purpose:**
ReWord helps the user write and read text on the web: it checks and rewrites what they type and translates text, pages and documents they choose, using the on-device AI model built into the browser.

**Host permission (`<all_urls>`, content scripts on all sites):**
The writing check has to work in whatever text box the user types in, on any site, like a spell checker. The content script finds editable fields, draws underlines over mistakes, shows the suggestion card, and inserts the fix the user accepts. On any page it also shows the selection bubble (translate, explain, define, rewrite) and translates the page when the user asks. The text is processed only by Chrome's built-in Gemini Nano model on the device; it is never sent to any server. The user can turn checking off for a site or everywhere.

**storage:**
Saves the user's settings (dialect, rules, target language, translation mode), their personal dictionary and the list of sites where checking is turned off.

**contextMenus:**
Adds right-click items: translate the selection, explain it, rewrite it in a chosen style, translate the page, and translate a document.

**Remote code:** No, I am not using remote code. All JavaScript is included in the package. The AI model is Chrome's own (Gemini Nano), managed by Chrome.

**Data usage:** Check none of the data types. ReWord doesn't collect or transmit any data: text is processed on the device. Certify all three disclosures:
- I do not sell or transfer user data to third parties, outside of the approved use cases
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- I do not use or transfer user data to determine creditworthiness or for lending purposes

**Privacy policy URL:** https://github.com/luistodobom/OpenRobin/blob/main/extensions/reword/PRIVACY.md
(Live once PRIVACY.md is pushed to main.)

## Chrome Web Store: Distribution tab

**Visibility:** Public (or Unlisted to test first)
**Regions:** All regions
**Pricing:** Free

## Firefox Add-ons (addons.mozilla.org)

Upload `dist/reword-firefox.zip`. Use the same name, summary and description, replacing the paragraph about Gemini Nano with:

> ReWord runs Gemma 4 E2B, an open-weights model from Google, inside Firefox with WebGPU. The first time, click Download in ReWord's toolbar popup to fetch the model from Hugging Face (about 3.1 GB, once). It stays in Firefox's storage for the extension, and you can remove it in ReWord's settings. Needs Firefox 140 or later with WebGPU and about 8 GB of RAM. On Firefox, answers are slower than in Chrome (a grammar check takes a few seconds).

**Categories:** Language Support, Privacy & Security
**License:** MIT
**Source code:** not needed: the package contains no minified or generated code of ours. It does include third-party minified libraries, unmodified: `vendor/transformers/transformers.min.js` 4.3.2 (from npm `@huggingface/transformers`), `vendor/transformers/ort-wasm-simd-threaded.asyncify.{mjs,wasm}` (onnxruntime-web 1.31.0-dev.20260914), and pdf.js 5.7.284 (`vendor/pdfjs/`). Their versions, download URLs and SHA-256 hashes are in `vendor/transformers/README.md`.

**Notes for reviewers:**
> ReWord is a writing assistant and translator that runs an AI model locally. On Firefox it downloads the Gemma 4 E2B model files (ONNX weights, data only, no code) from huggingface.co/onnx-community/gemma-4-E2B-it-ONNX, pinned to a fixed commit, only after the user clicks Download. The files are stored in the extension's IndexedDB and run with the bundled transformers.js / ONNX Runtime Web on WebGPU. No user text is sent anywhere; the only network requests the extension makes are these model downloads. To test: install, click the toolbar button, click Download (3.1 GB), then type "Their going too the store" in any text box.

**unlimitedStorage (Firefox only):** stores the downloaded model files (3.1 GB) in the extension's IndexedDB.

**Data collection:** the manifest declares `data_collection_permissions: none`.

## Safari (App Store, macOS)

Archive `safari/ReWord` in Xcode with your team and upload it to App Store Connect as a macOS app.

**Category:** Productivity
**Requirements:** macOS 26 or later, Apple silicon, Apple Intelligence turned on (the app shows its status).
**Description:** the same as Chrome's, replacing the Gemini Nano paragraph with:

> ReWord uses Apple Intelligence's on-device model, so nothing you write or read leaves your Mac, and there's nothing to download. Needs macOS 26 or later on a Mac with Apple silicon and Apple Intelligence turned on.

**App Privacy:** Data Not Collected.
