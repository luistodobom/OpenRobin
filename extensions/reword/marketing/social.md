# ReWord: launch posts

Replace `[STORE LINK]` with the Chrome Web Store URL (and the AMO URL once it's live). Attach `demo-video.mp4` or 2–4 images from `screenshots/`.

## X

> Your browser already has an AI model in it. So I built a Grammarly + translator that uses it 🎉
>
> ReWord checks your writing as you type, rewrites, and translates pages, PDFs and Word files, all on your own computer. Offline, no account, no limits.
>
> Free and open source.
>
> [STORE LINK]

Optional reply:

> How: Chrome ships Gemini Nano, macOS 26 ships Apple's on-device model, and on Firefox it downloads Gemma 4 (open weights) once and runs it on WebGPU.
>
> Grammar fixes come from diffing the model's corrected text against yours, so every suggestion maps to exact words.
>
> Code: github.com/luistodobom/OpenRobin

## Reddit

**Title:** ReWord: a free, open-source Grammarly + page/PDF translator that runs on the AI model already in your browser

> Grammarly and translation extensions send everything you type or read to their servers, and the useful parts are behind a subscription. But Chrome now ships an on-device model (Gemini Nano), and so does macOS 26. So I built an extension that uses it to do both jobs locally. It works in Chrome, Firefox and Safari.
>
> **Writing (Grammarly's free and Pro features)**
>
> - Spelling, grammar and punctuation underlined as you type, in any text box or rich editor, with **Accept all**
> - Style rules (clarity, fluency, passive voice, inclusive language…), each one can be turned off
> - Rewrites: shorter, longer, formal, casual, friendlier, more confident, simpler, more human, as a list
> - Write with AI in the field, tone detection, definitions on double-click, cite this page (APA/MLA/Chicago)
> - Personal dictionary, English dialects, and it also checks Spanish, French, German and Japanese
>
> **Translation (AnyDoc's free and Pro features)**
>
> - Whole page, side by side or replacing the text, and back exactly with one click
> - Selections, with an explanation of idioms
> - Documents keeping their layout: PDF, Word, PowerPoint, Excel, EPUB, subtitles… with no page limit
> - Bilingual YouTube subtitles, right-to-left languages
>
> **Privacy:** nothing you write or read leaves your computer. No account, no analytics. MIT licensed.
>
> **Honest limitations**
>
> - The on-device models are smaller than cloud ones. They catch most mistakes, not all.
> - Chrome downloads Nano once (about 4 GB) and needs a decent GPU or 16 GB of RAM. Firefox downloads Gemma (3.1 GB) and is slower. Safari needs macOS 26 with Apple Intelligence.
> - No plagiarism checker or AI detector: those can't work offline.
> - Google Docs draws text on a canvas, so it can't be underlined there.
>
> [STORE LINK] · Source: https://github.com/luistodobom/OpenRobin/tree/main/extensions/reword
>
> Feedback welcome, especially editors where the underlines or fixes misbehave.

**Suggested subreddits:** r/chrome_extensions, r/privacy, r/opensource, r/firefox, r/macapps (Safari version), r/languagelearning (translation angle).

## Hacker News

**Title:** Show HN: ReWord – Grammarly and page/PDF translation on the browser's built-in AI

> Chrome 138+ exposes Gemini Nano to extensions (LanguageModel, Translator, LanguageDetector), and macOS 26 exposes Apple's on-device model through Foundation Models. ReWord uses them for grammar checking as you type, rewrites, and translating pages and documents, with nothing leaving the machine. On Firefox it downloads Gemma 4 E2B (q4f16 ONNX, 3.1 GB) and runs it with transformers.js on WebGPU.
>
> Some details that took the most work:
>
> - Small models are bad at returning character offsets, so the model only returns corrected text and a word-level LCS diff produces the suggestions.
> - Rich editors (Slate, Lexical, CKEditor) ignore `execCommand` because it doesn't fire `beforeinput`; fixes go in as a synthetic `beforeinput` first, then `execCommand`, so undo works and the editor's model stays in sync.
> - Office files are translated in place (text runs inside the XML), so formatting survives; PDFs are re-set line by line with pdf.js and a small PDF writer.
>
> Source (MIT): https://github.com/luistodobom/OpenRobin/tree/main/extensions/reword

## LinkedIn

> I built ReWord, a free and open-source writing assistant and translator that runs entirely on your own computer.
>
> It checks grammar and style as you type, rewrites text in any tone, and translates web pages and documents (PDF, Word, PowerPoint, Excel) while keeping their layout. It uses the AI model that's now built into Chrome and macOS, so nothing you write is sent to a server. That makes it usable for confidential work, with no subscription.
>
> Chrome, Firefox and Safari: [STORE LINK]
