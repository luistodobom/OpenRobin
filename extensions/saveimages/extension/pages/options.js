import { hydrateIcons, initPageChrome, toast } from './icons.js';
import { getSettings, setSettings, SEARCH_ENGINES } from '../lib/settings.js';
import { BROWSER, BROWSER_NAME, IS_CHROME, CAN_DOWNLOAD } from '../lib/platform.js';
import { canEncodeWebp } from '../lib/save.js';

hydrateIcons();
initPageChrome();
let s = await getSettings();

const PLACEHOLDERS = '<code>{domain}</code> <code>{title}</code> <code>{date}</code>';
const SECTIONS = [
  { title: 'Saving', desc: 'What happens when you click Download.', rows: [
    { key: 'convertTo', type: 'select', label: 'Save images as', help: 'Converting re-encodes the image (animated GIFs keep only their first frame). You can also pick this in the image list.', options: { original: 'Original format', jpg: 'JPG', png: 'PNG', webp: 'WebP' } },
    { key: 'quality', type: 'select', label: 'JPG and WebP quality', options: { 0.7: 'Medium (70%)', 0.85: 'High (85%)', 0.92: 'Very high (92%)', 1: 'Maximum' }, num: true },
    { key: 'zip', type: 'bool', label: 'Save several images as one ZIP file', help: 'The ZIP is named after the page. Converting and ZIP files need permission to read images from their sites; SaveImages asks the first time.' },
    { key: 'folder', type: 'text', label: 'Downloads sub-folder', help: `Relative to your downloads folder, for example <code>images/{domain}</code>. Leave blank for the downloads folder itself. Placeholders: ${PLACEHOLDERS}` },
    { key: 'naming', type: 'select', label: 'File names', options: { original: 'Keep the original names', pattern: 'Use a pattern' } },
    { key: 'pattern', type: 'text', label: 'File name pattern', help: `Placeholders: <code>{name}</code> (original name) <code>{n}</code> (01, 02…) <code>{width}</code> <code>{height}</code> <code>{alt}</code> ${PLACEHOLDERS}`, showIf: () => s.naming === 'pattern' },
    { key: 'saveAs', type: 'bool', label: 'Ask where to save', help: 'Shows a “Save as” dialog when saving a single image or a ZIP file.' },
  ]},
  { title: 'Image list', desc: 'Filters you set in the list are remembered; these are the ones that stay on.', rows: [
    { key: 'hideTiny', type: 'bool', label: 'Hide tiny images', help: 'Images 16 px or smaller: tracking pixels, spacers and bullets.' },
    { key: 'hideDuplicates', type: 'bool', label: 'Hide smaller copies', help: 'When a page shows the same picture at several sizes (thumbnails, responsive images), list it once, at its largest.' },
    { key: 'sort', type: 'select', label: 'Sort', options: { position: 'Page order', size: 'Largest first', type: 'File type', name: 'Name' } },
    { key: 'layout', type: 'select', label: 'Layout', options: { s: 'Small thumbnails', m: 'Medium thumbnails', l: 'Large thumbnails', list: 'List with details' } },
  ]},
  { title: 'Search', rows: [
    { key: 'searchEngine', type: 'select', label: 'Reverse image search', help: 'Used by “Search image”. The image’s address is sent to this site only when you choose to search.', options: Object.fromEntries(Object.entries(SEARCH_ENGINES).map(([k, v]) => [k, v.label])) },
  ]},
  { title: 'Toolbar button', rows: [
    { key: 'toolbarIcon', type: 'select', label: 'Toolbar icon', help: `${BROWSER_NAME} doesn’t let extensions see your toolbar’s colour (custom themes can make it light even in dark mode), so pick whichever stands out on your toolbar.`, options: { black: 'Black — for light toolbars', white: 'White — for dark toolbars' } },
  ]},
];

// Features some browsers don't offer (see lib/platform.js): drop or adjust their rows.
const rowsOf = t => SECTIONS.find(x => x.title === t).rows;
if (!canEncodeWebp()) { const r = rowsOf('Saving').find(r => r.key === 'convertTo'); delete r.options.webp; rowsOf('Saving').find(r => r.key === 'quality').label = 'JPG quality'; }
if (!CAN_DOWNLOAD) {
  // Safari saves through the page (one file, or one ZIP) into its own downloads folder.
  SECTIONS[0].rows = rowsOf('Saving').filter(r => !['zip', 'folder', 'saveAs'].includes(r.key));
  SECTIONS[0].desc = 'Safari saves one image as a file and several images as one ZIP file, in your downloads folder.';
}

function rowHTML(r) {
  const help = r.help ? `<small>${r.help}</small>` : '';
  let ctl = '';
  if (r.type === 'bool') ctl = `<span class="switch"><input type="checkbox" data-k="${r.key}"><span></span></span>`;
  else if (r.type === 'select') ctl = `<select class="input" data-k="${r.key}">${Object.entries(r.options).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>`;
  else ctl = `<input class="input" type="text" data-k="${r.key}" spellcheck="false" placeholder="${r.key === 'folder' ? 'None' : ''}">`;
  return `<label class="row" data-row="${r.key}"><span class="lbl"><b>${r.label}</b>${help}</span><span class="ctl">${ctl}</span></label>`;
}

const root = document.getElementById('sections');
const slug = t => t.toLowerCase().replace(/[^a-z]+/g, '-').replace(/^-|-$/g, '');
for (const sec of SECTIONS) {
  const el = document.createElement('section');
  el.className = 'settings';
  el.id = slug(sec.title);
  el.innerHTML = `<div class="sec-head"><h2 class="sec-title">${sec.title}</h2>${sec.desc ? `<p>${sec.desc}</p>` : ''}</div>
    <div class="card">${sec.rows.map(rowHTML).join('')}</div>`;
  root.appendChild(el);
}

const cmd = (await chrome.commands.getAll()).find(c => c.name === '_execute_action');
const canChangeShortcut = IS_CHROME || !!chrome.commands.openShortcutSettings;
const SHORTCUT_HELP = {
  chrome: 'Change it on Chrome’s keyboard shortcuts page.',
  firefox: 'Change it in Firefox’s add-ons manager (Manage Extension Shortcuts).',
  safari: 'Safari doesn’t let you change extension shortcuts.',
}[BROWSER];
const incognitoAllowed = await chrome.extension.isAllowedIncognitoAccess().catch(() => false);
const PRIVATE = {
  chrome: {
    title: 'Incognito windows',
    allowed: 'Allowed. Images saved from incognito windows appear only in incognito’s downloads list.',
    notAllowed: 'Not allowed. To save images in incognito, turn on “Allow in Incognito” on the extension’s details page.',
  },
  firefox: {
    title: 'Private windows',
    allowed: 'Allowed. Images saved from private windows are saved as private downloads.',
    notAllowed: 'Not allowed. To save images in private windows, open Firefox’s add-ons manager (about:addons), choose SaveImages and set “Run in Private Windows” to Allow.',
  },
  safari: {
    title: 'Private windows',
    allowed: 'Allowed.',
    notAllowed: 'To save images in private windows, turn on “Allow in Private Browsing” for SaveImages in Safari Settings → Extensions.',
  },
}[BROWSER];
const extra = document.createElement('section');
extra.className = 'settings';
extra.id = 'shortcut';
extra.innerHTML = `<div class="sec-head"><h2 class="sec-title">Keyboard shortcut, access &amp; reset</h2></div>
  <div class="card">
    <div class="row"><span class="lbl"><b>Show images on this page</b><small>${SHORTCUT_HELP}</small></span>
      <span class="ctl"><span class="kbd">${cmd?.shortcut || 'Not set'}</span>${canChangeShortcut ? '<button class="btn" id="sc">Change</button>' : ''}</span></div>
    <div class="row" id="incognitoRow"><span class="lbl"><b>${PRIVATE.title}</b><small>${incognitoAllowed ? PRIVATE.allowed : PRIVATE.notAllowed}</small></span>
      <span class="ctl">${incognitoAllowed || !IS_CHROME ? '' : '<button class="btn" id="incog">Details</button>'}</span></div>
    <div class="row" id="accessRow"><span class="lbl"><b>Site access</b><small id="accessText"></small></span>
      <span class="ctl"><button class="btn" id="accessBtn"></button></span></div>
    <div class="row"><span class="lbl"><b>Reset settings</b><small>Restore all settings and filters to their original defaults.</small></span>
      <span class="ctl"><button class="btn" id="reset">Reset</button></span></div>
  </div>`;
root.appendChild(extra);
document.getElementById('sc')?.addEventListener('click', e => {
  e.preventDefault();
  if (IS_CHROME) chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  else chrome.commands.openShortcutSettings();
});
document.getElementById('incog')?.addEventListener('click', () => chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` }));

// Site access. Clicking the toolbar button lets SaveImages read that one tab. Reading image
// bytes from other sites (convert, ZIP, edit), the side panel and "all tabs" need more.
async function paintAccess() {
  const { origins = [] } = await chrome.permissions.getAll();
  const all = origins.some(o => o === '<all_urls>' || o === '*://*/*');
  const sites = origins.filter(o => o !== '<all_urls>' && o !== '*://*/*').map(o => o.replace(/^\w+:\/\/|\/\*$/g, ''));
  document.getElementById('accessText').textContent = all
    ? 'Allowed on all sites: SaveImages can read any tab and convert or zip images from any site without asking.'
    : `Only the tab you open SaveImages on${sites.length ? `, plus images from ${sites.slice(0, 6).join(', ')}${sites.length > 6 ? ` and ${sites.length - 6} more` : ''}` : ''}. Converting, ZIP files, the side panel and “all tabs” ask for access when needed.`;
  const btn = document.getElementById('accessBtn');
  btn.textContent = all || sites.length ? 'Remove access' : 'Allow on all sites';
  btn.onclick = async () => {
    if (all || sites.length) await chrome.permissions.remove({ origins }).catch(() => false);
    else await chrome.permissions.request({ origins: ['<all_urls>'] }).catch(() => false);
    paintAccess();
  };
}
paintAccess();
chrome.permissions.onAdded?.addListener(paintAccess);
chrome.permissions.onRemoved?.addListener(paintAccess);

// "Search settings": filter rows by their label/help text, like chrome://settings.
document.getElementById('q').addEventListener('input', e => {
  const q = e.target.value.trim().toLowerCase();
  let any = false;
  for (const sec of root.querySelectorAll('section.settings')) {
    let n = 0;
    for (const row of sec.querySelectorAll('.row')) {
      const hidden = row.dataset.cond === 'off';
      const hit = !hidden && (!q || row.textContent.toLowerCase().includes(q) || sec.querySelector('.sec-title').textContent.toLowerCase().includes(q));
      row.hidden = !hit; if (hit) n++;
    }
    sec.hidden = !n; any ||= n > 0;
    sec.querySelectorAll('.row').forEach(r => r.style.borderTop = '');
    const first = [...sec.querySelectorAll('.row')].find(r => !r.hidden);
    if (first) first.style.borderTop = '0';
  }
  document.getElementById('noMatch').hidden = any;
});

const rows = SECTIONS.flatMap(x => x.rows);
function paint() {
  for (const r of rows) {
    const input = root.querySelector(`[data-k="${r.key}"]`);
    if (r.type === 'bool') input.checked = !!s[r.key]; else input.value = String(s[r.key]);
    if (r.showIf) {
      const row = root.querySelector(`[data-row="${r.key}"]`);
      row.dataset.cond = r.showIf() ? 'on' : 'off';
      row.hidden = !r.showIf();
    }
  }
}
paint();

root.addEventListener('change', async e => {
  const k = e.target.dataset.k; if (!k) return;
  const r = rows.find(x => x.key === k);
  const v = r.type === 'bool' ? e.target.checked : r.num ? Number(e.target.value) : e.target.value;
  s[k] = v;
  await setSettings({ [k]: v });
  paint();
});

document.getElementById('reset').onclick = async () => {
  if (!confirm('Restore all settings and filters to their defaults?')) return;
  await chrome.storage.sync.clear();
  s = await getSettings(); paint(); toast('Defaults restored');
};
chrome.storage.onChanged.addListener(async (c, area) => { if (area === 'sync') { s = await getSettings(); paint(); } });
