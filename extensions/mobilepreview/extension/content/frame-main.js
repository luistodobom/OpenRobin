// Device script, page world. Runs before the page's own scripts in a page shown as a device
// inside MobilePreview (see frame.js for how that frame is recognised) and makes the page's
// JavaScript see the device: user agent, platform, pixel ratio, screen size, touch support
// and touch-only media queries. Nothing here runs in pages outside the preview.
(() => {
  if (window.top === window || window.parent !== window.top) return;
  const NAME = 'mobilepreview:';
  if (!window.name.startsWith(NAME)) return;
  const ao = location.ancestorOrigins;
  if (ao?.length && !/^(chrome|moz|safari-web)-extension:/.test(ao[0])) return;
  let c;
  try { c = JSON.parse(window.name.slice(NAME.length)); } catch { return; }

  const getter = (obj, key, value) => {
    try { Object.defineProperty(obj, key, { get: () => value, configurable: true, enumerable: true }); } catch {}
  };
  const N = Navigator.prototype;

  if (c.ua) {
    getter(N, 'userAgent', c.ua);
    getter(N, 'appVersion', c.ua.replace(/^Mozilla\//, ''));
    if (c.platform) getter(N, 'platform', c.platform);
    if (c.vendor) getter(N, 'vendor', c.vendor);
    if ('userAgentData' in N) {
      if (!c.chPlatform) getter(N, 'userAgentData', undefined); // Safari has none
      else {
        const brands = navigator.userAgentData?.brands || [];
        const data = {
          brands, mobile: !!c.mobile, platform: c.chPlatform,
          getHighEntropyValues: async hints => ({ brands, mobile: !!c.mobile, platform: c.chPlatform, platformVersion: '15.0.0', model: c.model || '', architecture: '', bitness: '', fullVersionList: brands, ...Object.fromEntries((hints || []).filter(h => !['brands', 'mobile', 'platform', 'platformVersion', 'model', 'fullVersionList'].includes(h)).map(h => [h, ''])) }),
          toJSON() { return { brands, mobile: !!c.mobile, platform: c.chPlatform }; },
        };
        getter(N, 'userAgentData', data);
      }
    }
  }

  if (c.dpr) getter(window, 'devicePixelRatio', c.dpr);
  if (c.sw && c.sh) {
    const S = Screen.prototype;
    getter(S, 'width', c.sw); getter(S, 'height', c.sh);
    getter(S, 'availWidth', c.sw); getter(S, 'availHeight', c.sh);
  }

  if (c.touch) {
    getter(N, 'maxTouchPoints', 5);
    // 'ontouchstart' in window / document / elements, as feature tests expect.
    const handlerProp = (proto, type) => {
      if (`on${type}` in proto) return;
      const handlers = new WeakMap();
      Object.defineProperty(proto, `on${type}`, {
        configurable: true, enumerable: true,
        get() { return handlers.get(this) || null; },
        set(fn) {
          const old = handlers.get(this);
          if (old) this.removeEventListener(type, old);
          if (typeof fn === 'function') { handlers.set(this, fn); this.addEventListener(type, fn); }
          else handlers.delete(this);
        },
      });
    };
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      handlerProp(window, type); handlerProp(Document.prototype, type); handlerProp(HTMLElement.prototype, type);
    }
    // (pointer: coarse), (hover: none) and friends.
    const T = '(min-width: 0px)', F = '(max-width: 0.001px)';
    const MQ = /\(\s*(any-)?(hover|pointer)\s*(?::\s*([a-z-]+)\s*)?\)/gi;
    const rewrite = q => String(q).replace(MQ, (m, any, f, v) => {
      v = (v || '').toLowerCase(); f = f.toLowerCase();
      if (f === 'hover') return v === 'none' ? T : F;
      return v === 'coarse' || v === '' ? T : F;
    });
    const mm = window.matchMedia;
    const wrapped = { matchMedia(q) { return mm.call(this, rewrite(q)); } }.matchMedia;
    Object.defineProperty(wrapped, 'toString', { value: () => 'function matchMedia() { [native code] }' });
    window.matchMedia = wrapped;
  }
})();
