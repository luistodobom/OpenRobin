// Real screenshots of the extension for the demo video (step 1 of 2).
// Usage: node scripts/demo-video/assets.mjs  →  dist/demo-video/assets/*.png + meta.json
// Then:  node scripts/demo-video/render.mjs  →  marketing/demo-video.mp4
// Captures at 1280×800 @2× with Chrome + Gemini Nano (see scripts/capture.mjs).
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { captureAll } from '../capture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const work = path.join(root, 'dist', 'demo-video');
const out = path.join(work, 'assets');
fs.rmSync(work, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
await captureAll({ out, dpr: 2 });
fs.cpSync(path.join(root, 'extension', 'icons', 'icon.svg'), path.join(out, 'icon.svg'));
fs.cpSync(path.join(root, 'extension', 'icons', 'toolbar-light-32.png'), path.join(out, 'toolbar.png'));
console.log('wrote', fs.readdirSync(out).length, 'files to', out);
