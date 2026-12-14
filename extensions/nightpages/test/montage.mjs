// Contact sheet of screenshots, two per row, for looking at many test results at once.
//   node test/montage.mjs test/out/sheet.png test/out/a.png test/out/b.png ...
import { chromium } from 'playwright';
import fs from 'fs';
const [outFile, ...files] = process.argv.slice(2);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1280, height: 100 } });
await p.setContent(`<body style="margin:0;background:#888;display:grid;grid-template-columns:1fr 1fr;gap:4px;font:14px system-ui">${files.map(f => `<figure style="margin:0"><img style="width:100%;display:block" src="data:image/png;base64,${fs.readFileSync(f).toString('base64')}"><figcaption style="background:#000;color:#fff;padding:2px 6px">${f.split('/').pop()}</figcaption></figure>`).join('')}</body>`);
await p.screenshot({ path: outFile, fullPage: true });
await b.close();
