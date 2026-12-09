# pdf.js (vendored)

Mozilla's PDF.js, used by the "Translate documents" page to read PDFs (text positions and page
rendering). It runs entirely inside the extension; nothing is fetched from the network.

- Package: `pdfjs-dist` **5.7.284** (npm), unmodified files.
- License: Apache-2.0 (see `LICENSE`; the WebAssembly decoders in `wasm/` carry their own
  licences, `wasm/LICENSE_*`).
- Files kept: `legacy/build/pdf.mjs` → `pdf.mjs`, `legacy/build/pdf.worker.mjs` → `pdf.worker.mjs`
  (the "legacy" build: it polyfills the newest JavaScript features, e.g. `Math.sumPrecise`, so it
  also runs in Safari and Firefox ESR),
  `cmaps/` (CJK and other predefined CMaps), `standard_fonts/` (the 14 standard PDF fonts),
  `iccs/`, and `wasm/{openjpeg,jbig2,qcms_bg}.wasm` (JPEG 2000, JBIG2 and colour-profile decoders).

To update: `npm pack pdfjs-dist@<version>` in a scratch folder, unpack, and copy the same files.
