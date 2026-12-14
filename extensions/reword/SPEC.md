# ReWord: spec

An open-source writing assistant and translator that runs **entirely on the device**: grammar and spelling as you type, rewrites, tone, AI writing, and translation of selections, whole pages and documents. It uses the language model that ships with the browser or the operating system, so it works offline, has no quota and sends nothing anywhere.

## 1. The incumbents

| | Grammarly: AI Writing Assistant and Grammar Checker | AnyDoc Translator – Translate Web and PDF |
|---|---|---|
| Store | [kbfnbcaeplbcioakkpcpgfkobkghlhen](https://chromewebstore.google.com/detail/grammarly-ai-writing-assi/kbfnbcaeplbcioakkpcpgfkobkghlhen) | [aopddeflghjljihihabdclejbojaomaf](https://chromewebstore.google.com/detail/anydoc-translator-transla/aopddeflghjljihihabdclejbojaomaf) |
| Users | ~40M, 3.8★ | ~6M, 4.7★ |
| Price | Free (100 AI prompts/month) · Pro $12/member · Enterprise | Free (10 PDF pages/month) · Pro $7.99/month or $71.88/year |
| How it works | Cloud: every keystroke's text is sent to Grammarly's servers | Cloud: Google/Microsoft/LLM engines; documents uploaded |

### Grammarly features
- **Free:** spelling, grammar and punctuation as you type; basic clarity; overall tone detection; 100 AI prompts a month (draft, rewrite, reply, brainstorm); auto-citations (APA/MLA/Chicago); definitions and synonyms on double-click; personal dictionary; English dialect (US/UK/CA/AU/IN); turn off per site, per field or everywhere.
- **Pro (paid):** full-sentence rewrites; tone and formality changes; fluency for non-native writers; inclusive language; turn individual rules off (Oxford comma, passive voice…); AI detector; plagiarism checker; 2,000 prompts; academic/technical feedback; agents (Proofreader, Reader reactions, Paraphraser, Humanizer, AI grader, Citation finder).
- **UI:** underlines in any editable field → hover card with the fix → click accepts; floating button in the field's corner with the suggestion count; a lightbulb that opens an AI prompt box ("Improve it", "Shorten it", "Sound more formal"); toolbar popup with site toggle and dialect.

### AnyDoc Translator features
- **Free:** whole-page translation shown side by side (bilingual); translate a selection with an explanation of idioms; Google/Microsoft engines; layout-faithful PDF translation (10 pages/month); file translation (10 pages/month); click an image to translate it; bilingual video subtitles; Gmail translation; right-to-left languages; academic mode for formulas; export the translated page.
- **Pro (paid):** LLM engines; 1,000 PDF pages and 2,000 file pages a month; no watermark; priority.
- **Formats:** PDF, Word (DOCX), PowerPoint (PPTX), Excel (XLSX), CSV, EPUB, TXT, images. 100+ languages.

## 2. ReWord features

Legend: **M** = must-have for 1.0, **L** = later. "Paid→free" = a paid feature of an incumbent, free here.

### Writing (Grammarly parity)
| Feature | Status | Notes |
|---|---|---|
| Spelling, grammar, punctuation underlines as you type in `<textarea>`, text `<input>` and `contenteditable` (Gmail, Outlook, LinkedIn, Reddit, GitHub, WordPress…) | M | Debounced; checks only paragraphs that changed |
| Hover/click card with the fix, explanation, Accept, Dismiss, Add to dictionary | M | Accept uses the editor's own insert so Undo works and React/ProseMirror stay in sync |
| Floating corner button with the suggestion count; click opens the ReWord panel | M | Hidden on fields smaller than 2 lines of text or when the site is off |
| Accept all | M | Grammarly has no "accept all" in the extension |
| Tone detection (overall tone with an emoji-free label) | M | |
| Rewrite selection / whole text: Improve, Fix grammar only, Shorten, Expand, More formal, More casual, Friendlier, More confident, Simplify, Make it fluent, Sound more human | M | Paid→free |
| AI writing prompt box at the field ("Write a reply declining politely…"), with context from the field | M | Paid→free (no prompt quota) |
| Definitions and synonyms on double-click of a word | M | |
| Personal dictionary | M | Stored in `storage.sync` |
| English dialect US/UK/CA/AU/IN | M | |
| Turn off per site, per field (field menu) and everywhere | M | |
| Rule toggles (Oxford comma, passive voice, informal language, inclusive language, wordiness) | M | Paid→free |
| Fluency suggestions for non-native writers; inclusive language | M | Paid→free, part of the check prompt |
| **Multilingual checking** (any language the model supports, auto-detected) | M | Improvement: Grammarly is English-only |
| Cite this page (APA, MLA, Chicago) from the page's metadata | M | Offline: built from `<meta>`/JSON-LD |
| Plagiarism checker | ✗ | Impossible offline (needs a web index); not offered, said plainly in README |
| AI-text detector | ✗ | Unreliable even in the cloud; not offered |
| Reader reactions / Paraphraser / Humanizer agents | M | As rewrite styles + a "How will this read?" feedback action |

### Translation (AnyDoc parity)
| Feature | Status | Notes |
|---|---|---|
| Translate the page, bilingual (translation under each paragraph) or replace | M | Restores the page exactly; follows content added later (infinite feeds) |
| Translate a selection (bubble), with "Explain" for idioms and terms | M | |
| Right-to-left targets (Arabic, Hebrew, Persian, Urdu) | M | `dir=rtl` on translated blocks |
| Translate documents keeping the layout: DOCX, PPTX, XLSX, ODT, TXT, SRT/VTT, CSV, EPUB, HTML, Markdown | M | Paid→free, unlimited pages. Office files are edited in place (text runs replaced), so layout, images and styles are kept |
| Translate PDF keeping the layout | M | Each page rendered, each text line painted over and re-set in the target language, saved as a new PDF with searchable text |
| Bilingual video subtitles (YouTube and any `<video>` with text tracks) | M | |
| Translate text in images | L | Needs OCR; Chrome's model takes images on some devices. Hidden where unsupported |
| Export translated page | M | It's the page itself: the browser's Print/Save as PDF works |

### Improvements over both
1. **On-device and offline.** No text, page or document leaves the computer. No account, no quota, no upsell.
2. **One extension for both jobs:** write and translate, with the same model.
3. **Grammar in many languages**, not just English, and accept-all.

## 3. Engines per browser

| | Chrome / Edge | Safari (macOS 26+) | Firefox |
|---|---|---|---|
| Model | Gemini Nano via Chrome's built-in AI (`LanguageModel`, `Proofreader`/`Rewriter`/`Writer` when exposed) | Apple Intelligence on-device model (Foundation Models framework) through the app extension's native handler | Gemma (open weights, E2B instruction-tuned, ONNX q4) run with ONNX Runtime Web (WebGPU, WASM fallback) |
| Translation | `Translator` + `LanguageDetector` (per-language packs, downloaded by Chrome) | `LanguageModel` / Apple Translation framework where available | Same Gemma model |
| Download | Chrome downloads Gemini Nano itself (~2–4 GB, shared with other sites) | None: part of macOS | First run downloads the model from Hugging Face (~1.5–3 GB) into the extension's storage, after the user clicks **Download** |
| Requirements | Chrome 138+, 22 GB free disk, GPU with 4 GB+ VRAM or 16 GB RAM | macOS 26+, Apple silicon, Apple Intelligence turned on | ~8 GB RAM; WebGPU makes it fast |

The engine is picked by feature detection (`lib/platform.js`), never by user agent. Every feature calls one interface (`lib/ai.js`), so the UI is the same everywhere; anything an engine can't do is hidden.

## 4. Main action and defaults
- **Main action:** just type. Fields get underlines and the corner button automatically (on by default, like Grammarly).
- **Toolbar popup:** status of the model, "Check writing on this site" toggle, **Translate this page**, **Translate a document**, target language, dialect.
- **Right-click:** "Translate selection", "Rewrite selection ›", "Translate this page".
- **Shortcuts:** Alt+Shift+T translate page; Alt+Shift+R rewrite selection (opens the bubble).
- **Defaults:** checking on everywhere; dialect from the browser locale; target language from the browser locale (falls back to English); bilingual page translation; rules: all on except Oxford comma (off = no opinion).

## 5. Permissions
| Permission | Why |
|---|---|
| `content_scripts` on `<all_urls>` (host permission) | To underline mistakes in text fields as you type on every site, and to show the selection bubble. Same reason as the incumbent; text is processed on the device only |
| `storage` (+ `unlimitedStorage` on Firefox) | Settings and personal dictionary; on Firefox the downloaded model (3.1 GB) |
| `contextMenus` | Right-click actions |

| `nativeMessaging` (Safari only) | Talk to the on-device Apple model through ReWord's own app extension. No other native app |
| Firefox: none extra | Model download from `huggingface.co` is a `fetch` from the extension page (host permission for `https://huggingface.co/*` and its CDN) |

## 6. Real sites to test on
1. Wikipedia article (translate page, selection) – long article
2. GitHub new-issue form (textarea)
3. Reddit / old.reddit comment box (textarea / contenteditable)
4. Hacker News reply box (textarea)
5. MDN docs (translate page; code blocks must stay untranslated)
6. A news site with sticky header and cookie banner (BBC)
7. Lexical/ProseMirror/Quill editors on their public playgrounds (contenteditable used by many web apps)
8. YouTube watch page (subtitles)
9. Le Monde / El País (translate into English; RTL target on a long article)
10. A dark site (GitHub dark docs)

## 7. Decisions taken (tell the user)
- Plagiarism and AI-detector are **not** offered: they can't work offline and the detector is unreliable anywhere. The README says so.
- Firefox needs a one-time model download; it is not automatic on install: the popup and settings show "Download the model (x GB)" because a multi-GB download should be the user's choice.
- Google Docs draws its text on a canvas, so it can't be checked by any extension without Google's private hooks (Grammarly has a partnership). ReWord's selection rewrite and translation still work there through copy/paste. Listed as a limitation.
