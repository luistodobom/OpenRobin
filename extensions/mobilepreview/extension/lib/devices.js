// The device catalogue.
//
// Sizes are CSS pixels in portrait (what `screen.width/height` report on the device) and the
// device pixel ratio. `frame` picks the generic vector frame drawn by lib/frames.js. `os` picks
// the user agent, the status bar and the browser bars:
//   ios     iPhone (Safari)          ipados  iPad (Safari, desktop-class UA like the real one)
//   android Android phone (Chrome)   androidtab  Android tablet (Chrome, no "Mobile" in the UA)
//   desktop laptop/monitor (the browser's own UA is kept)   watch  smartwatch
// Frames are generic shapes, not copies of any manufacturer's artwork.

const CHROME_V = '143.0.0.0';
export const UA = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  ios17: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.7 Mobile/15E148 Safari/604.1',
  ipados: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15',
  android: `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_V} Mobile Safari/537.36`,
  androidtab: `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${CHROME_V} Safari/537.36`,
  watch: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
};

// Per-OS values reported to page scripts (navigator.platform / vendor) and as client hints.
export const OS_INFO = {
  ios: { platform: 'iPhone', vendor: 'Apple Computer, Inc.', mobile: true, chPlatform: null },
  ipados: { platform: 'MacIntel', vendor: 'Apple Computer, Inc.', mobile: false, chPlatform: null },
  watch: { platform: 'iPhone', vendor: 'Apple Computer, Inc.', mobile: true, chPlatform: null },
  android: { platform: 'Linux armv81', vendor: 'Google Inc.', mobile: true, chPlatform: 'Android' },
  androidtab: { platform: 'Linux armv81', vendor: 'Google Inc.', mobile: false, chPlatform: 'Android' },
  desktop: null,
};

const d = (id, name, type, os, frame, w, h, dpr, extra = {}) => ({ id, name, type, os, frame, w, h, dpr, ...extra });

export const DEVICES = [
  // ------------------------------------------------------------ Apple phones
  d('iphone-17-pro-max', 'iPhone 17 Pro Max', 'phone', 'ios', 'island', 440, 956, 3),
  d('iphone-17-pro', 'iPhone 17 Pro', 'phone', 'ios', 'island', 402, 874, 3),
  d('iphone-17', 'iPhone 17', 'phone', 'ios', 'island', 402, 874, 3),
  d('iphone-air', 'iPhone Air', 'phone', 'ios', 'island', 420, 912, 3),
  d('iphone-16e', 'iPhone 16e', 'phone', 'ios', 'notch', 390, 844, 3),
  d('iphone-16-pro-max', 'iPhone 16 Pro Max', 'phone', 'ios', 'island', 440, 956, 3),
  d('iphone-16-pro', 'iPhone 16 Pro', 'phone', 'ios', 'island', 402, 874, 3),
  d('iphone-16-plus', 'iPhone 16 Plus', 'phone', 'ios', 'island', 430, 932, 3),
  d('iphone-16', 'iPhone 16', 'phone', 'ios', 'island', 393, 852, 3),
  d('iphone-15-pro-max', 'iPhone 15 Pro Max', 'phone', 'ios', 'island', 430, 932, 3),
  d('iphone-15-pro', 'iPhone 15 Pro', 'phone', 'ios', 'island', 393, 852, 3),
  d('iphone-15', 'iPhone 15', 'phone', 'ios', 'island', 393, 852, 3),
  d('iphone-14-pro', 'iPhone 14 Pro', 'phone', 'ios', 'island', 393, 852, 3, { ua: UA.ios17 }),
  d('iphone-14-plus', 'iPhone 14 Plus', 'phone', 'ios', 'notch', 428, 926, 3, { ua: UA.ios17 }),
  d('iphone-14', 'iPhone 14', 'phone', 'ios', 'notch', 390, 844, 3, { ua: UA.ios17 }),
  d('iphone-13-mini', 'iPhone 13 mini', 'phone', 'ios', 'notch', 375, 812, 3, { ua: UA.ios17 }),
  d('iphone-13', 'iPhone 13', 'phone', 'ios', 'notch', 390, 844, 3, { ua: UA.ios17 }),
  d('iphone-12-pro-max', 'iPhone 12 Pro Max', 'phone', 'ios', 'notch', 428, 926, 3, { ua: UA.ios17 }),
  d('iphone-11', 'iPhone 11', 'phone', 'ios', 'notch', 414, 896, 2, { ua: UA.ios17 }),
  d('iphone-x', 'iPhone X / XS', 'phone', 'ios', 'notch', 375, 812, 3, { ua: UA.ios17 }),
  d('iphone-se', 'iPhone SE', 'phone', 'ios', 'home', 375, 667, 2),
  d('iphone-8-plus', 'iPhone 8 Plus', 'phone', 'ios', 'home', 414, 736, 3, { ua: UA.ios17 }),

  // ------------------------------------------------------------ Android phones
  d('pixel-10-pro-xl', 'Pixel 10 Pro XL', 'phone', 'android', 'punch', 412, 920, 3.5),
  d('pixel-10-pro', 'Pixel 10 Pro', 'phone', 'android', 'punch', 410, 914, 3.125),
  d('pixel-10', 'Pixel 10', 'phone', 'android', 'punch', 412, 923, 2.625),
  d('pixel-9-pro-xl', 'Pixel 9 Pro XL', 'phone', 'android', 'punch', 412, 920, 3.5),
  d('pixel-9-pro', 'Pixel 9 Pro', 'phone', 'android', 'punch', 410, 914, 3.125),
  d('pixel-9', 'Pixel 9', 'phone', 'android', 'punch', 412, 923, 2.625),
  d('pixel-9a', 'Pixel 9a', 'phone', 'android', 'punch', 412, 915, 2.625),
  d('pixel-8-pro', 'Pixel 8 Pro', 'phone', 'android', 'punch', 448, 998, 3),
  d('pixel-8', 'Pixel 8', 'phone', 'android', 'punch', 412, 915, 2.625),
  d('pixel-7', 'Pixel 7', 'phone', 'android', 'punch', 412, 915, 2.625),
  d('pixel-6a', 'Pixel 6a', 'phone', 'android', 'punch', 412, 915, 2.625),
  d('galaxy-s25-ultra', 'Galaxy S25 Ultra', 'phone', 'android', 'punch-square', 412, 891, 3.5),
  d('galaxy-s25-plus', 'Galaxy S25+', 'phone', 'android', 'punch', 384, 832, 3.75),
  d('galaxy-s25', 'Galaxy S25', 'phone', 'android', 'punch', 360, 780, 3),
  d('galaxy-s24-ultra', 'Galaxy S24 Ultra', 'phone', 'android', 'punch-square', 384, 824, 3.75),
  d('galaxy-s24', 'Galaxy S24', 'phone', 'android', 'punch', 360, 780, 3),
  d('galaxy-s23', 'Galaxy S23', 'phone', 'android', 'punch', 360, 780, 3),
  d('galaxy-s21', 'Galaxy S21', 'phone', 'android', 'punch', 360, 800, 3),
  d('galaxy-a56', 'Galaxy A56', 'phone', 'android', 'punch', 412, 915, 2.625),
  d('galaxy-a55', 'Galaxy A55', 'phone', 'android', 'punch', 384, 854, 2.8125),
  d('galaxy-a15', 'Galaxy A15', 'phone', 'android', 'teardrop', 412, 915, 2.625),
  d('galaxy-z-fold-7', 'Galaxy Z Fold7 (folded)', 'phone', 'android', 'punch', 352, 882, 3),
  d('galaxy-z-fold-7-open', 'Galaxy Z Fold7 (open)', 'tablet', 'androidtab', 'fold', 704, 792, 2.5),
  d('galaxy-z-flip-7', 'Galaxy Z Flip7', 'phone', 'android', 'punch', 360, 880, 3),
  d('oneplus-13', 'OnePlus 13', 'phone', 'android', 'punch', 412, 915, 3.5),
  d('xiaomi-15', 'Xiaomi 15', 'phone', 'android', 'punch', 393, 873, 3),
  d('redmi-note-14', 'Redmi Note 14', 'phone', 'android', 'teardrop', 393, 873, 2.75),
  d('moto-g-power', 'Moto G Power', 'phone', 'android', 'punch', 412, 915, 2.625),
  d('galaxy-s8', 'Galaxy S8', 'phone', 'android', 'punch', 360, 740, 4),
  d('small-android', 'Small Android', 'phone', 'android', 'punch', 360, 640, 2),

  // ------------------------------------------------------------ Tablets
  d('ipad-mini', 'iPad mini', 'tablet', 'ipados', 'tablet', 744, 1133, 2),
  d('ipad', 'iPad (11th gen)', 'tablet', 'ipados', 'tablet', 820, 1180, 2),
  d('ipad-air-11', 'iPad Air 11″', 'tablet', 'ipados', 'tablet', 820, 1180, 2),
  d('ipad-air-13', 'iPad Air 13″', 'tablet', 'ipados', 'tablet', 1024, 1366, 2),
  d('ipad-pro-11', 'iPad Pro 11″', 'tablet', 'ipados', 'tablet', 834, 1210, 2),
  d('ipad-pro-13', 'iPad Pro 13″', 'tablet', 'ipados', 'tablet', 1032, 1376, 2),
  d('galaxy-tab-s10', 'Galaxy Tab S10+', 'tablet', 'androidtab', 'tablet', 800, 1280, 2.25),
  d('galaxy-tab-a9', 'Galaxy Tab A9+', 'tablet', 'androidtab', 'tablet', 800, 1334, 1.5),
  d('pixel-tablet', 'Pixel Tablet', 'tablet', 'androidtab', 'tablet', 800, 1280, 2),
  d('surface-pro', 'Surface Pro', 'tablet', 'desktop', 'tablet', 960, 1440, 2),
  d('kindle-fire-hd', 'Fire HD 10', 'tablet', 'androidtab', 'tablet', 800, 1280, 1.5),

  // ------------------------------------------------------------ Laptops and desktop screens
  d('macbook-air-13', 'MacBook Air 13″', 'desktop', 'desktop', 'laptop', 1470, 956, 2),
  d('macbook-air-15', 'MacBook Air 15″', 'desktop', 'desktop', 'laptop', 1710, 1112, 2),
  d('macbook-pro-14', 'MacBook Pro 14″', 'desktop', 'desktop', 'laptop', 1512, 982, 2),
  d('macbook-pro-16', 'MacBook Pro 16″', 'desktop', 'desktop', 'laptop', 1728, 1117, 2),
  d('laptop-1280', 'Laptop 1280 × 800', 'desktop', 'desktop', 'laptop', 1280, 800, 1),
  d('laptop-1366', 'Laptop 1366 × 768', 'desktop', 'desktop', 'laptop', 1366, 768, 1),
  d('laptop-1440', 'Laptop 1440 × 900', 'desktop', 'desktop', 'laptop', 1440, 900, 2),
  d('laptop-1536', 'Laptop 1536 × 864 (Windows, 125%)', 'desktop', 'desktop', 'laptop', 1536, 864, 1.25),
  d('chromebook', 'Chromebook 1366 × 768', 'desktop', 'desktop', 'laptop', 1366, 768, 1),
  d('desktop-1920', 'Desktop 1920 × 1080', 'desktop', 'desktop', 'monitor', 1920, 1080, 1),
  d('desktop-2560', 'Desktop 2560 × 1440', 'desktop', 'desktop', 'monitor', 2560, 1440, 1),
  d('imac-24', 'iMac 24″', 'desktop', 'desktop', 'monitor', 2240, 1260, 2),
  d('desktop-4k', 'Desktop 4K (150%)', 'desktop', 'desktop', 'monitor', 2560, 1440, 1.5),

  // ------------------------------------------------------------ Other
  d('watch', 'Smartwatch 46 mm', 'watch', 'watch', 'watch', 208, 248, 2),
];

export const RESPONSIVE = { id: 'responsive', name: 'Responsive', type: 'responsive', os: 'android', frame: 'none', w: 400, h: 800, dpr: 2 };

export const GROUPS = [
  { type: 'phone', label: 'Phones' },
  { type: 'tablet', label: 'Tablets' },
  { type: 'desktop', label: 'Laptops & desktops' },
  { type: 'watch', label: 'Watches' },
];

export const DEFAULT_DEVICE = 'iphone-16-pro';

/** Turns a saved custom device into a catalogue entry. */
export function customToDevice(c) {
  const type = ['phone', 'tablet', 'desktop'].includes(c.type) ? c.type : 'phone';
  const os = c.os || (type === 'desktop' ? 'desktop' : type === 'tablet' ? 'androidtab' : 'android');
  const frame = type === 'desktop' ? 'laptop' : type === 'tablet' ? 'tablet' : 'punch';
  return { id: c.id, name: c.name || 'Custom device', type, os, frame: c.frame === 'none' ? 'none' : frame, w: +c.w, h: +c.h, dpr: +c.dpr || 1, ua: c.ua || undefined, custom: true };
}

export function findDevice(id, custom = []) {
  if (id === 'responsive') return RESPONSIVE;
  const c = custom.find(x => x.id === id);
  if (c) return customToDevice(c);
  return DEVICES.find(x => x.id === id);
}

/** The user agent a device presents (null = keep the browser's own). */
export function uaFor(dev) {
  if (dev.ua) return dev.ua;
  return UA[dev.os] || null;
}

export const canRotate = dev => dev.type === 'phone' || dev.type === 'tablet' || dev.type === 'responsive';
