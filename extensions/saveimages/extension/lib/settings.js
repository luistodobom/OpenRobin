// Central definition of user settings and their defaults (synced with the browser profile).
export const FORMATS = ['jpg', 'png', 'gif', 'webp', 'avif', 'svg', 'ico', 'bmp', 'other'];
export const FORMAT_LABELS = { jpg: 'JPG', png: 'PNG', gif: 'GIF', webp: 'WebP', avif: 'AVIF', svg: 'SVG', ico: 'ICO', bmp: 'BMP', other: 'Other' };
export const KINDS = { photo: 'Photos', graphic: 'Graphics', icon: 'Icons & logos' };
export const SOURCES = { img: 'Images', background: 'Backgrounds', link: 'Linked images', svg: 'Inline SVG', other: 'Video posters & page icons' };

export const SEARCH_ENGINES = {
  google: { label: 'Google Lens', url: u => `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(u)}` },
  bing: { label: 'Bing Visual Search', url: u => `https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:${encodeURIComponent(u)}` },
  tineye: { label: 'TinEye', url: u => `https://tineye.com/search?url=${encodeURIComponent(u)}` },
  yandex: { label: 'Yandex Images', url: u => `https://yandex.com/images/search?rpt=imageview&url=${encodeURIComponent(u)}` },
};

export const DEFAULTS = {
  // Filters (remembered between uses)
  minWidth: 0,
  minHeight: 0,
  maxWidth: 0,              // 0 = no limit
  maxHeight: 0,
  hideTiny: true,           // hide images 16 px or smaller (tracking pixels, spacers)
  hideDuplicates: true,     // the same image at another size (srcset, thumbnails) is listed once
  formats: [],              // [] = all formats
  kinds: [],                // [] = all kinds (photo, graphic, icon)
  sources: ['img', 'background', 'link', 'svg', 'other'],
  sort: 'position',         // position | size | type | name
  layout: 'm',              // s | m | l | list

  // Saving
  convertTo: 'original',    // original | jpg | png | webp
  quality: 0.92,            // JPG / WebP quality
  zip: false,               // several images go into one ZIP file
  folder: '',               // sub-folder of the downloads folder (placeholders allowed)
  naming: 'original',       // original | pattern
  pattern: '{domain}-{n}',
  saveAs: false,

  // Other
  searchEngine: 'google',
  toolbarIcon: 'black',     // black | white
};

export async function getSettings() {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  return { ...DEFAULTS, ...stored };
}

export async function setSettings(patch) {
  await chrome.storage.sync.set(patch);
}
