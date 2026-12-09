# ReWord privacy policy

_Last updated: 8 December 2026_

ReWord is a free, open-source browser extension for Chrome, Firefox and Safari that checks your writing, rewrites text and translates text, web pages and documents. Every one of those tasks is done by a language model that runs **on your device**. Your text never leaves your computer.

## What ReWord does not do

- It does not collect, store or transmit what you write, the pages you visit, the documents you translate, your browsing history or any usage statistics.
- It does not send your text to any server, including ours (there is none). There are no analytics, ads or trackers.
- It does not sell or share data with anyone.

## Where the AI runs

- **Chrome:** Gemini Nano and Chrome's translation and language-detection models, built into Chrome. Chrome downloads and updates these models itself; ReWord only uses them. Google's terms for Chrome's built-in AI apply to the model download, not to your text, which is processed locally.
- **Safari:** Apple Intelligence's on-device model and Apple's on-device translation, built into macOS 26 and later. ReWord's app passes your text to them on your Mac only.
- **Firefox:** Gemma, an open-weights model. When you click **Download** in ReWord, the model files (about 3 GB) are downloaded once from Hugging Face (`huggingface.co`) and kept in Firefox's storage for ReWord. That download is the only network request ReWord makes. It sends no information about you or your text; Hugging Face sees an ordinary file download from your IP address. After that, ReWord works offline. You can remove the model in ReWord's settings.

## What stays on your device

- **Settings, your personal dictionary and the sites where you turned checking off** are kept in your browser's extension storage. If you use your browser's sync (Chrome Sync, Firefox Sync, iCloud for Safari), the browser may sync them between your own devices. ReWord never receives them.
- **Translated documents** are created in the browser tab and saved to your computer through a normal download. They are not kept by ReWord.
- **Temporary results** (recent suggestions and translations) are kept in memory only while the browser is running, to avoid checking the same paragraph twice.

ReWord stores nothing from incognito or private windows.

## Permissions

ReWord asks to read and change data on all websites because it has to see the text you type in text fields on any site to underline mistakes, and to show translations on the page you are reading. This access is used only on your device, for those features. You can turn checking off for any site, or everywhere, in ReWord's settings.

## Contact

Questions or concerns: https://github.com/luistodobom/OpenRobin/issues
