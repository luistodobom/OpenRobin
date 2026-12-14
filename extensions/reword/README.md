# ReWord

_Part of [OpenRobin](../../README.md)._

A free, open-source browser extension for **Chrome, Firefox and Safari** that checks your writing as you type and translates text, whole pages and documents, using an AI model that runs **on your own computer**. It works offline, has no account and no limits, and nothing you write or read is sent anywhere.

It's an open replacement for **Grammarly** and **AnyDoc Translator**, with what both charge for included free, plus a few new features:

| | Grammarly (free / Pro $12 a month) | AnyDoc (free / Pro $7.99 a month) | **ReWord** |
|---|:-:|:-:|:-:|
| Spelling, grammar and punctuation underlined as you type, card with the fix, Accept / Dismiss | ✓ / ✓ | – | ✓ |
| Corner button with the suggestion count, panel listing every suggestion | ✓ / ✓ | – | ✓ plus **Accept all** |
| Personal dictionary, English dialect (US/UK/CA/AU/IN), turn off per site or per field | ✓ / ✓ | – | ✓ |
| Clarity, fluency, passive voice, inclusive language, informal language, Oxford comma | basic / ✓ | – | ✓ each rule can be turned off |
| Full-sentence rewrites: improve, shorten, expand, formal, casual, friendly, confident, simpler, fluent, more human, as a list | 100 prompts a month / 2,000 | – | ✓ unlimited |
| AI writing at the field ("write a polite reply…"), using the field's text as context | 100 prompts a month / 2,000 | – | ✓ unlimited |
| Tone detection and "How will this read?" feedback | basic / ✓ | – | ✓ |
| Definitions and synonyms on double-click | ✓ / ✓ | – | ✓ in your language |
| Cite this page (APA, MLA, Chicago) | ✓ / ✓ | – | ✓ from the page's metadata |
| Checks writing in languages other than English | – | – | ✓ any language the model knows |
| Translate a selection, with an explanation of idioms and terms | – | ✓ / ✓ | ✓ |
| Translate the whole page, side by side (bilingual) or replacing the text | – | ✓ / ✓ | ✓ follows content added later, restores exactly |
| Translate documents keeping the layout: PDF, Word, PowerPoint, Excel, OpenDocument, EPUB, HTML, Markdown, TXT, CSV, subtitles | – | 10 pages a month / 1,000 | ✓ unlimited |
| Bilingual video subtitles (YouTube and any `<video>` with captions) | – | ✓ / ✓ | ✓ |
| Right-to-left languages (Arabic, Hebrew, Persian, Urdu) | – | ✓ / ✓ | ✓ |
| Works offline, private by design, no account | – | – | ✓ |
| Plagiarism checker, AI-text detector | – / ✓ | – | – (see [Limitations](#limitations)) |

## Which AI it uses

ReWord uses the model your browser or operating system already provides. Where there isn't one, it uses an open-weights model it downloads once.

| | Chrome / Edge | Safari | Firefox |
|---|---|---|---|
| Model | **Gemini Nano**, built into Chrome | **Apple Intelligence** on-device model (Foundation Models) | **Gemma 4 E2B** (open weights, 4-bit), run with ONNX Runtime on WebGPU |
| Translation | Chrome's built-in translator, with a language pack per language pair | Apple Translation, falling back to the model | The same Gemma model |
| Download | Chrome downloads Nano itself (about 4 GB, once, shared with other sites). ReWord asks before starting it | None: part of macOS | About 3.1 GB from Hugging Face, once, only after you click **Download**. Resumes if interrupted |
| Needs | Chrome 138 or later; 22 GB free disk; a GPU with more than 4 GB of memory, or 16 GB of RAM | macOS 26 or later on Apple silicon, Apple Intelligence turned on | Firefox 140 or later with WebGPU, about 8 GB of RAM |
| Speed (M-series Mac) | Fast: underlines in about 1 s once loaded | Fast | Slower: about 5 words a second, a grammar check takes about 4 s |

The popup and **Settings → On-device AI** show the model's status, download progress and what your computer is missing if it can't run.

## Install (developer mode)

Clone this repository, then:

- **Chrome**: open `chrome://extensions`, enable **Developer mode**, click **Load unpacked** and select the `extension/` folder. Click ReWord's toolbar button and **Download** to fetch Gemini Nano the first time.
- **Firefox** (140 or later): run `npm run build firefox`, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…** and pick `dist/firefox/manifest.json`. Then click ReWord's toolbar button and **Download** (3.1 GB). It stays installed until Firefox quits.
- **Safari** (macOS 26 or later, needs Xcode 26): turn on Apple Intelligence in System Settings, then run `npm run safari`. This builds `dist/safari/`, compiles the wrapper app in `safari/` and opens it. The app's window shows whether Apple Intelligence is ready. Then in Safari:
  1. Settings → Advanced → turn on **Show features for web developers**.
  2. Develop → Developer Settings → turn on **Allow unsigned extensions**. Safari turns this off again every time it quits.
  3. Settings → Extensions → turn on **ReWord**, and allow it on all websites when Safari asks.

Then just type in any text field. You can also use the right-click menu, **Alt+Shift+T** (translate the page; again to show the original) and **Alt+Shift+R** (rewrite or translate the selection).

### Browser differences

All three browsers share one code base and the same interface. `scripts/build.mjs` writes a manifest for each one and links the right engine into `lib/engine.js`:

| | Chrome | Firefox | Safari |
|---|:-:|:-:|:-:|
| Writing checks, rewrites, AI writing, tone, definitions, cite | ✓ | ✓ (slower) | ✓ |
| Page, selection, subtitle and document translation | ✓ | ✓ (slower) | ✓ |
| Languages for checking and writing | English, Spanish, Japanese, German, French (what Nano supports) | Most major languages | The languages Apple Intelligence supports |
| Remove the model from Settings | – (Chrome manages Nano) | ✓ | – (part of macOS) |
| Change the keyboard shortcuts | ✓ | ✓ | – |

### Incognito and private windows

ReWord does nothing in incognito windows until you allow it (`chrome://extensions` → ReWord → **Details** → **Allow in Incognito**; Firefox: **Run in Private Windows**; Safari: **Allow in Private Browsing**). It keeps nothing from private windows: no text is stored anywhere, and the model runs the same way.

## How it works

- **`extension/lib/ai.js`** is the one interface every feature calls. It queues requests (what you're typing first, then visible page text, then the rest), drops ones that a newer edit has replaced, caches results per paragraph, and splits long text into chunks. The engines live in `lib/engines/`: `nano.js` (Chrome's `LanguageModel`, `Translator` and `LanguageDetector`), `apple.js` (native messaging to `safari/ReWord/ReWord Extension/ReWordModel.swift`, which uses Foundation Models with guided generation, `NLLanguageRecognizer` and the Translation framework) and `gemma.js` (transformers.js with ONNX Runtime Web, model files stored in IndexedDB).
- **Grammar checking** asks the model for the corrected text, then a word-level diff (`lib/diff.js`) turns the differences into precise suggestions, each labelled as spelling, grammar, punctuation, capitalisation or word choice. A second, separate pass asks for style suggestions (clarity, fluency, tone…) as JSON, so the quick fixes appear first.
- **`extension/content/fields.js`** watches text areas and editable elements. It keeps a map from the field's text to its DOM nodes, so underlines are drawn in an overlay without touching the page, and fixes go in through the editor's own input events (`beforeinput`, then `execCommand`). Undo works, and editors such as ProseMirror, Lexical, Slate, Quill, Tiptap and CKEditor stay in sync. It skips code editors and fields whose site opts out (`data-gramm="false"`, as for Grammarly).
- **`extension/content/page.js`** translates the page: it collects the blocks of text, translates the visible ones first, and either adds the translation under each block or replaces the text while keeping links and formatting. Everything it changes is recorded, so **Show original** restores the page exactly.
- **`extension/lib/docs/`** translates documents inside the files themselves: Office and OpenDocument files are zip archives whose text runs are replaced in place, so styles, images and tables are kept. A PDF is rendered with pdf.js and rebuilt with the translation set over each line, with selectable text.
- **`extension/lib/cite.js`** builds APA, MLA and Chicago citations from the page's citation, Open Graph and JSON-LD metadata.

All in-page UI lives in its own shadow root, so pages can't restyle it, and follows Chrome's own design in light and dark.

## Development

```bash
npm install
npx playwright install chromium
node test/setup-nano.mjs        # once: makes a Chrome test profile with Gemini Nano and language packs
node test/run.mjs               # fixtures in real Chrome + Nano: textarea, contenteditable, rewrite, page translation, selection
node test/web.mjs --set=editors # live editors: ProseMirror, Lexical, Quill, Slate, Tiptap, CKEditor, a plain textarea
node test/web.mjs --set=translate # live pages: Wikipedia, MDN, BBC Mundo, HN, Python docs, Le Monde, GitHub, Arabic target
node test/ui.mjs                # popup, settings and documents pages in light and dark → test/out/ui/
node test/docs.mjs              # document translation unit tests (153)
node test/docs-e2e.mjs          # documents translated for real with Nano → test/out/docs/
node test/cite.mjs              # citation formats
node test/subtitles.mjs         # bilingual subtitles on a <video> with a French WebVTT track
node test/firefox.mjs           # Firefox + Gemma: download, check, rewrite, translate, streaming, idle (opens a window: headless has no WebGPU)
test/safari/run.sh              # Safari's Swift model code against Apple Intelligence, outside Safari
npm run package                 # dist/reword-chrome.zip (Chrome Web Store) and dist/reword-firefox.zip (addons.mozilla.org)
npm run safari                  # build and open the Safari app (for the App Store, archive safari/ReWord in Xcode with your team)
npm run screenshots             # store screenshots (1280×800) → marketing/screenshots/
npm run video                   # demo video → marketing/demo-video.mp4
```

Third-party code is vendored with its license: pdf.js (`extension/vendor/pdfjs/`, Apache-2.0) and transformers.js with ONNX Runtime Web (`extension/vendor/transformers/`, Apache-2.0 and MIT; Firefox build only).

Everything for store listings and launch posts lives in [`marketing/`](marketing).

## Limitations

- **No plagiarism checker or AI-text detector.** A plagiarism check needs a search index of the whole web, which can't be on your computer, and AI-text detectors are unreliable even in the cloud.
- **Google Docs** draws its text on a canvas, so no extension can underline it without Google's private integration. Selecting text there and using the right-click menu still works.
- Sites can opt out of writing assistants (`data-gramm="false"`, as Wikipedia's visual editor does), and code editors are skipped.
- The on-device models are smaller than cloud ones: they catch most mistakes but can miss some, or suggest a change you don't want. You always choose what to accept.
- PDF translation keeps each line's position, size and colour, but replaces the original font with a standard one, and scanned PDFs (images of text) aren't translated.
- Firefox needs WebGPU for Gemma; without it the model is shown as unavailable.

## License

MIT. The models are not part of ReWord: Gemini Nano is provided by Chrome under Google's terms, Apple's model by macOS, and Gemma under the [Gemma terms of use](https://ai.google.dev/gemma/terms).
