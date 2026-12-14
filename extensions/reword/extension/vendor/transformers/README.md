# Vendored: transformers.js + ONNX Runtime Web (Firefox build only)

ReWord's Firefox engine (`lib/engines/gemma.js`) runs Gemma 4 E2B with these files. They are
copied **unmodified** from the npm registry, so nothing is loaded from a CDN at run time
(`env.backends.onnx.wasm.wasmPaths` points at this folder and `env.allowRemoteModels` is off).
`scripts/build.mjs` ships this folder only in the Firefox build.

| File | Package (npm) | Version | License |
|---|---|---|---|
| `transformers.min.js` (`dist/transformers.min.js`; bundles onnxruntime-web/webgpu JS) | `@huggingface/transformers` | 4.3.2 | Apache-2.0 (`LICENSE-transformers.txt`) |
| `ort-wasm-simd-threaded.asyncify.mjs`, `ort-wasm-simd-threaded.asyncify.wasm` (`dist/`) | `onnxruntime-web` | 1.31.0-dev.20260914-8d85527a0 (the version transformers.js 4.3.2 depends on; commit 8d85527a) | MIT (`LICENSE-onnxruntime.txt`) |

SHA-256 (to compare with the npm tarballs):

```
8b5a3171f8876bab2b1820a7d65eb87628e3d30bb5ea85b9dd398e76eb34decb  transformers.min.js
0966b6105cd936744498aa60df7a22cbd47af3374dbc64a9ab561c08a71e3611  ort-wasm-simd-threaded.asyncify.mjs
49871f5a4409519797e127440868a6d1923339d9185907f301a5b2a1d90af082  ort-wasm-simd-threaded.asyncify.wasm
```

To update:

```bash
npm pack @huggingface/transformers@<version>
npm pack onnxruntime-web@<the exact version in its package.json dependencies>
# copy the files above from each package's dist/, then update this table and the hashes
```

The model weights are not here: the user downloads them from Hugging Face
(`onnx-community/gemma-4-E2B-it-ONNX`, pinned commit, Gemma 4 is Apache-2.0) when they click
Download, and they are kept in the extension's IndexedDB.
