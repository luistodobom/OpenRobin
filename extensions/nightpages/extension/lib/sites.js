// Settings defaults, site patterns, automation and "what should this page look like" resolution.
//
// Classic script shared by the content script (manifest content_scripts), the background and
// extension pages (side-effect import). Attaches to globalThis.NP.
(function (g) {
  'use strict';
  const NP = g.NP || (g.NP = {});

  NP.THEME_DEFAULTS = {
    engine: 'dynamic',      // dynamic | filter | filterPlus | static
    scheme: 'dark',         // dark | light
    brightness: 100,
    contrast: 100,
    sepia: 0,
    grayscale: 0,
    dimImages: 0,           // % darker images (Dynamic and Static engines)
    darkBg: '#181a1b',
    darkText: '#e8e6e3',
    lightBg: '#f8f7f4',
    lightText: '#1f1f1f',
    selection: 'auto',      // auto | a colour
    scrollbar: 'auto',      // auto (follows the theme) | native | a colour
    useFont: false,
    font: '',
    textStroke: 0,          // px
  };

  NP.DEFAULTS = {
    enabled: true,
    automation: 'off',      // off | night (by the computer's time zone) | time | system | location
    timeStart: '19:00',
    timeEnd: '07:00',
    latitude: null,
    longitude: null,
    siteListMode: 'exclude', // exclude: dark everywhere except listed sites | include: only listed sites
    siteList: [],
    forceSites: [],         // "Darken anyway" on sites detected as already dark
    theme: NP.THEME_DEFAULTS,
    siteThemes: {},         // pattern → partial theme ("Customize for this site")
    fixes: [],              // [{ pattern, css, invert }]
    detectDarkSites: true,
    preferNativeDark: true,
    darkPdf: false,
    toolbarIcon: 'black',
  };
  // Keys kept in storage (sync or local, see loadSettings); `useSync` itself always lives in local.
  NP.SETTING_KEYS = Object.keys(NP.DEFAULTS);

  // Reads settings from storage.sync, or storage.local when the user turned sync off.
  NP.loadSettings = async function loadSettings() {
    const [local, sync] = await Promise.all([
      chrome.storage.local.get(null).catch(() => ({})),
      chrome.storage.sync ? chrome.storage.sync.get(null).catch(() => ({})) : {},
    ]);
    const useSync = local.useSync !== false && !!chrome.storage.sync;
    const src = useSync ? sync : local;
    const s = { ...NP.DEFAULTS };
    for (const k of NP.SETTING_KEYS) if (src[k] !== undefined) s[k] = src[k];
    s.theme = { ...NP.THEME_DEFAULTS, ...(s.theme || {}) };
    s.useSync = useSync;
    return s;
  };

  // ---------------------------------------------------------------- patterns
  // Pattern kinds:  example.com (and its subdomains) · google.* (any ending) ·
  //                 example.com/docs (path prefix) · /regular expression/ (host + path)
  const reCache = new Map();
  function patternRegex(p) {
    let re = reCache.get(p);
    if (re) return re;
    p = p.trim();
    try {
      if (p.length > 2 && p.startsWith('/') && p.lastIndexOf('/') > 0) {
        const last = p.lastIndexOf('/');
        re = new RegExp(p.slice(1, last), p.slice(last + 1).replace(/[^imsu]/g, '') || 'i');
      } else {
        let s = p.replace(/^[a-z]+:\/\//i, '').replace(/^\*\./, '').replace(/^www\./i, '');
        const slash = s.indexOf('/');
        const host = slash < 0 ? s : s.slice(0, slash);
        const path = slash < 0 ? '' : s.slice(slash).replace(/\/$/, '');
        const esc = x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
        const h = esc(host).replace(/\*/g, '[^/]*');
        const pa = esc(path).replace(/\*/g, '.*');
        re = new RegExp(`^(?:[^/]*\\.)?${h}(?::\\d+)?${pa}(?:[/?#].*)?$`, 'i');
      }
    } catch { re = /$^/; }
    reCache.set(p, re);
    return re;
  }
  const strip = url => String(url || '').replace(/^[a-z-]+:\/\//i, '').replace(/^www\./i, '');
  NP.matches = (pattern, url) => !!pattern && patternRegex(pattern).test(strip(url));
  NP.hostOf = url => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
  NP.findPattern = (list, url) => (list || []).find(p => NP.matches(p, url));

  // ---------------------------------------------------------------- automation
  const minutes = hhmm => { const [h, m] = String(hhmm || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  function inRange(now, start, end) {
    const t = now.getHours() * 60 + now.getMinutes();
    return start <= end ? t >= start && t < end : t >= start || t < end;
  }
  // Sunrise and sunset (local minutes after midnight) from the NOAA solar equations.
  NP.sunTimes = function sunTimes(date, lat, lon) {
    const rad = Math.PI / 180;
    const start = new Date(date.getFullYear(), 0, 0);
    const day = Math.floor((date - start) / 864e5);
    const gamma = 2 * Math.PI / 365 * (day - 1);
    const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) - 0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma));
    const decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) - 0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma) - 0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);
    const cosH = (Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl))) - Math.tan(lat * rad) * Math.tan(decl);
    if (cosH > 1) return { polar: 'night' };
    if (cosH < -1) return { polar: 'day' };
    const ha = Math.acos(cosH) / rad;
    const tz = -date.getTimezoneOffset();
    const norm = m => ((Math.round(m) % 1440) + 1440) % 1440;
    return { sunrise: norm(720 - 4 * (lon + ha) - eqtime + tz), sunset: norm(720 - 4 * (lon - ha) - eqtime + tz) };
  };
  // Tonight's hours where the computer's time zone is (lib/timezones.js): { zone, city, sunset,
  // sunrise } or { zone, city, polar }. Zones without a place (UTC) count 19:00–07:00 as night.
  NP.nightTimes = function nightTimes(now = new Date(), zone) {
    const z = NP.timeZonePlace(zone);
    const base = { zone: z.name, city: z.lat == null ? '' : z.name.split('/').pop().replace(/_/g, ' ') };
    if (z.lat == null) return { ...base, sunset: 19 * 60, sunrise: 7 * 60 };
    return { ...base, ...NP.sunTimes(now, z.lat, z.lon) };
  };
  // Is automation asking for the dark theme right now? (true when automation is off)
  NP.automationActive = function automationActive(s, now = new Date(), systemDark = false) {
    if (s.automation === 'time') return inRange(now, minutes(s.timeStart), minutes(s.timeEnd));
    if (s.automation === 'system') return !!systemDark;
    if (s.automation === 'night') {
      const t = NP.nightTimes(now);
      return t.polar ? t.polar === 'night' : inRange(now, t.sunset, t.sunrise);
    }
    if (s.automation === 'location') {
      if (s.latitude == null || s.longitude == null || s.latitude === '' || s.longitude === '') return true;
      const t = NP.sunTimes(now, Number(s.latitude), Number(s.longitude));
      if (t.polar) return t.polar === 'night';
      return inRange(now, t.sunset, t.sunrise);
    }
    return true;
  };
  // Milliseconds until automation may change its mind (for timers), or 0 if it never does.
  NP.automationNextCheck = function (s, now = new Date()) {
    if (!['night', 'time', 'location'].includes(s.automation)) return 0;
    return (60 - now.getSeconds()) * 1000 - now.getMilliseconds() + 50;
  };

  // ---------------------------------------------------------------- resolution
  // What should `url` look like? ctx: { systemDark, now, privateSites: {host: bool} }
  // Returns { active, reason, theme, host, forced, fixes }
  //   reason: 'off' | 'schedule' | 'site' | 'unsupported' | ''
  NP.resolve = function resolve(s, url, ctx = {}) {
    const host = NP.hostOf(url);
    const theme = { ...NP.THEME_DEFAULTS, ...(s.theme || {}) };
    const sitePat = Object.keys(s.siteThemes || {}).find(p => NP.matches(p, url));
    if (sitePat) Object.assign(theme, s.siteThemes[sitePat]);
    const fixes = (s.fixes || []).filter(f => f && f.pattern && NP.matches(f.pattern, url));
    const forced = (s.forceSites || []).some(p => NP.matches(p, url));
    const out = { active: false, reason: '', theme, host, forced, fixes, sitePattern: sitePat || null };
    if (!/^(https?|file|ftp):/i.test(url || '')) { out.reason = 'unsupported'; return out; }
    if (!s.enabled) { out.reason = 'off'; return out; }
    let siteOn;
    const priv = ctx.privateSites && host in ctx.privateSites ? ctx.privateSites[host] : undefined;
    if (priv !== undefined) siteOn = priv;
    else {
      const listed = !!NP.findPattern(s.siteList, url);
      siteOn = s.siteListMode === 'include' ? listed : !listed;
    }
    if (!siteOn) { out.reason = 'site'; return out; }
    if (!NP.automationActive(s, ctx.now || new Date(), ctx.systemDark)) { out.reason = 'schedule'; return out; }
    out.active = true;
    return out;
  };

  // New site list after toggling `url` on or off. Removes the patterns that make it listed, or
  // adds its host.
  NP.toggleSiteList = function toggleSiteList(list, url) {
    list = [...(list || [])];
    const matching = list.filter(p => NP.matches(p, url));
    if (matching.length) return list.filter(p => !matching.includes(p));
    const host = NP.hostOf(url);
    if (host) list.push(host);
    return list;
  };
})(globalThis);
