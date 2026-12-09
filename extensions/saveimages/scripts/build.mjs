// Builds the extension for each browser from the single source in extension/.
//
//   node scripts/build.mjs [chrome|firefox|safari ...] [--zip]
//
// Writes dist/<browser>/ (an unpacked extension) and, with --zip, dist/saveimages-<browser>.zip
// for the Chrome Web Store / addons.mozilla.org. extension/manifest.json is the Chrome
// manifest, so extension/ itself can still be loaded unpacked in Chrome during development.
// The Safari folder is what the Xcode project in safari/ packages (see README).
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'extension');
const args = process.argv.slice(2);
const zip = args.includes('--zip');
const targets = args.filter(a => !a.startsWith('--'));
const ALL = ['chrome', 'firefox', 'safari'];
for (const t of targets) if (!ALL.includes(t)) throw new Error(`Unknown target ${t} (expected ${ALL.join(', ')})`);

export const GECKO_ID = 'saveimages@luistodobom';

// Chrome-only pieces (see lib/platform.js for how the code copes without them).
const CHROME_ONLY_PERMISSIONS = ['offscreen', 'sidePanel'];
const CHROME_ONLY_FILES = ['pages/offscreen.html', 'pages/offscreen.js'];

export function manifestFor(target) {
  const m = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'));
  if (target === 'chrome') return m;

  delete m.minimum_chrome_version;
  m.permissions = m.permissions.filter(p => !CHROME_ONLY_PERMISSIONS.includes(p));
  // options_page is Chrome's; options_ui works everywhere.
  m.options_ui = { page: m.options_page, open_in_tab: true };
  delete m.options_page;
  // Firefox and Safari don't support "split" incognito (SaveImages keeps no per-window data).
  m.incognito = 'spanning';
  delete m.side_panel; // Chrome's side panel; Firefox gets a sidebar_action below, Safari has none

  if (target === 'firefox') {
    // Firefox runs MV3 backgrounds as event pages, not service workers.
    m.background = { scripts: [m.background.service_worker], type: 'module' };
    m.browser_specific_settings = {
      gecko: {
        id: GECKO_ID,
        strict_min_version: '140.0',
        // Required for new add-ons on addons.mozilla.org: nothing leaves the browser.
        data_collection_permissions: { required: ['none'] },
      },
    };
    // Firefox's sidebar plays the role of Chrome's side panel.
    m.sidebar_action = {
      default_title: 'SaveImages',
      default_panel: 'pages/images.html?panel=1',
      default_icon: m.action.default_icon,
      open_at_install: false,
    };
  }
  if (target === 'safari') {
    m.permissions = m.permissions.filter(p => p !== 'downloads'); // Safari has no downloads API
    delete m.incognito; // Safari only knows spanning, its default
  }
  return m;
}

export function build(target) {
  const out = join(root, 'dist', target);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(src, out, {
    recursive: true,
    filter: f => {
      const rel = relative(src, f);
      if (rel.endsWith('.DS_Store') || /^icons\/.*\.svg$/.test(rel)) return false;
      if (target !== 'chrome' && CHROME_ONLY_FILES.includes(rel)) return false;
      return true;
    },
  });
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifestFor(target), null, 2) + '\n');
  if (zip && target !== 'safari') {
    const file = join(root, 'dist', `saveimages-${target}.zip`);
    rmSync(file, { force: true });
    execFileSync('zip', ['-qr', file, '.'], { cwd: out });
    console.log(`dist/saveimages-${target}.zip`);
  }
  console.log(`dist/${target}/`);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  for (const t of targets.length ? targets : ALL) build(t);
  if (!existsSync(join(root, 'dist'))) process.exit(1);
}
