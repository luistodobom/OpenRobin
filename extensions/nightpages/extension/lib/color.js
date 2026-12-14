// Colour parsing and the dark/light colour transforms used by the Dynamic engine.
//
// Classic script (not a module) so it can be listed in manifest content_scripts. It attaches to
// globalThis.NP; extension pages and the background load it with a side-effect import.
(function (g) {
  'use strict';
  const NP = g.NP || (g.NP = {});

  // ---------------------------------------------------------------- parsing
  const NAMED = {
    black: 0x000000, white: 0xffffff, red: 0xff0000, green: 0x008000, blue: 0x0000ff, yellow: 0xffff00,
    gray: 0x808080, grey: 0x808080, silver: 0xc0c0c0, maroon: 0x800000, purple: 0x800080, fuchsia: 0xff00ff,
    lime: 0x00ff00, olive: 0x808000, navy: 0x000080, teal: 0x008080, aqua: 0x00ffff, orange: 0xffa500,
    aliceblue: 0xf0f8ff, antiquewhite: 0xfaebd7, aquamarine: 0x7fffd4, azure: 0xf0ffff, beige: 0xf5f5dc,
    bisque: 0xffe4c4, blanchedalmond: 0xffebcd, blueviolet: 0x8a2be2, brown: 0xa52a2a, burlywood: 0xdeb887,
    cadetblue: 0x5f9ea0, chartreuse: 0x7fff00, chocolate: 0xd2691e, coral: 0xff7f50, cornflowerblue: 0x6495ed,
    cornsilk: 0xfff8dc, crimson: 0xdc143c, cyan: 0x00ffff, darkblue: 0x00008b, darkcyan: 0x008b8b,
    darkgoldenrod: 0xb8860b, darkgray: 0xa9a9a9, darkgrey: 0xa9a9a9, darkgreen: 0x006400, darkkhaki: 0xbdb76b,
    darkmagenta: 0x8b008b, darkolivegreen: 0x556b2f, darkorange: 0xff8c00, darkorchid: 0x9932cc, darkred: 0x8b0000,
    darksalmon: 0xe9967a, darkseagreen: 0x8fbc8f, darkslateblue: 0x483d8b, darkslategray: 0x2f4f4f,
    darkslategrey: 0x2f4f4f, darkturquoise: 0x00ced1, darkviolet: 0x9400d3, deeppink: 0xff1493, deepskyblue: 0x00bfff,
    dimgray: 0x696969, dimgrey: 0x696969, dodgerblue: 0x1e90ff, firebrick: 0xb22222, floralwhite: 0xfffaf0,
    forestgreen: 0x228b22, gainsboro: 0xdcdcdc, ghostwhite: 0xf8f8ff, gold: 0xffd700, goldenrod: 0xdaa520,
    greenyellow: 0xadff2f, honeydew: 0xf0fff0, hotpink: 0xff69b4, indianred: 0xcd5c5c, indigo: 0x4b0082,
    ivory: 0xfffff0, khaki: 0xf0e68c, lavender: 0xe6e6fa, lavenderblush: 0xfff0f5, lawngreen: 0x7cfc00,
    lemonchiffon: 0xfffacd, lightblue: 0xadd8e6, lightcoral: 0xf08080, lightcyan: 0xe0ffff,
    lightgoldenrodyellow: 0xfafad2, lightgray: 0xd3d3d3, lightgrey: 0xd3d3d3, lightgreen: 0x90ee90,
    lightpink: 0xffb6c1, lightsalmon: 0xffa07a, lightseagreen: 0x20b2aa, lightskyblue: 0x87cefa,
    lightslategray: 0x778899, lightslategrey: 0x778899, lightsteelblue: 0xb0c4de, lightyellow: 0xffffe0,
    limegreen: 0x32cd32, linen: 0xfaf0e6, magenta: 0xff00ff, mediumaquamarine: 0x66cdaa, mediumblue: 0x0000cd,
    mediumorchid: 0xba55d3, mediumpurple: 0x9370db, mediumseagreen: 0x3cb371, mediumslateblue: 0x7b68ee,
    mediumspringgreen: 0x00fa9a, mediumturquoise: 0x48d1cc, mediumvioletred: 0xc71585, midnightblue: 0x191970,
    mintcream: 0xf5fffa, mistyrose: 0xffe4e1, moccasin: 0xffe4b5, navajowhite: 0xffdead, oldlace: 0xfdf5e6,
    olivedrab: 0x6b8e23, orangered: 0xff4500, orchid: 0xda70d6, palegoldenrod: 0xeee8aa, palegreen: 0x98fb98,
    paleturquoise: 0xafeeee, palevioletred: 0xdb7093, papayawhip: 0xffefd5, peachpuff: 0xffdab9, peru: 0xcd853f,
    pink: 0xffc0cb, plum: 0xdda0dd, powderblue: 0xb0e0e6, rebeccapurple: 0x663399, rosybrown: 0xbc8f8f,
    royalblue: 0x4169e1, saddlebrown: 0x8b4513, salmon: 0xfa8072, sandybrown: 0xf4a460, seagreen: 0x2e8b57,
    seashell: 0xfff5ee, sienna: 0xa0522d, skyblue: 0x87ceeb, slateblue: 0x6a5acd, slategray: 0x708090,
    slategrey: 0x708090, snow: 0xfffafa, springgreen: 0x00ff7f, steelblue: 0x4682b4, tan: 0xd2b48c,
    thistle: 0xd8bfd8, tomato: 0xff6347, turquoise: 0x40e0d0, violet: 0xee82ee, wheat: 0xf5deb3,
    whitesmoke: 0xf5f5f5, yellowgreen: 0x9acd32,
  };
  // CSS system colours, as they look on a light page.
  const SYSTEM = {
    canvas: 0xffffff, canvastext: 0x000000, linktext: 0x0000ee, visitedtext: 0x551a8b, activetext: 0xff0000,
    buttonface: 0xefefef, buttontext: 0x000000, buttonborder: 0x767676, field: 0xffffff, fieldtext: 0x000000,
    highlight: 0xb5d5ff, highlighttext: 0x000000, graytext: 0x6d6d6d, mark: 0xffff00, marktext: 0x000000,
    window: 0xffffff, windowtext: 0x000000,
  };
  const rgbaFromInt = (n, a = 1) => ({ r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a });

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  function num(s, max) {
    s = s.trim();
    if (s === 'none') return 0;
    if (s.endsWith('%')) return parseFloat(s) / 100 * max;
    return parseFloat(s);
  }
  function hue(s) {
    s = s.trim();
    const v = parseFloat(s);
    if (s.endsWith('turn')) return v * 360;
    if (s.endsWith('grad')) return v * 0.9;
    if (s.endsWith('rad') && !s.endsWith('grad')) return v * 180 / Math.PI;
    return v;
  }
  function splitArgs(inner) {
    // "255, 0, 0, .5" | "255 0 0 / 50%"
    const [main, alpha] = inner.includes('/') ? inner.split('/') : [inner, null];
    const parts = main.trim().split(/\s*,\s*|\s+/).filter(Boolean);
    if (alpha != null) parts.push(alpha.trim());
    return parts;
  }

  let probe = null; // 1×1 canvas for colour syntaxes we don't parse ourselves (lab, oklch, color()…)
  function viaCanvas(str) {
    try {
      if (!probe) {
        const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
        c.width = c.height = 1;
        probe = c.getContext('2d', { willReadFrequently: true });
      }
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = '#010203';
      probe.fillStyle = str;
      if (probe.fillStyle === '#010203' && !/^#010203$/i.test(str)) return null; // rejected
      probe.fillRect(0, 0, 1, 1);
      const d = probe.getImageData(0, 0, 1, 1).data;
      const a = d[3] / 255;
      if (!a) return { r: 0, g: 0, b: 0, a: 0 };
      return { r: Math.round(d[0]), g: Math.round(d[1]), b: Math.round(d[2]), a };
    } catch { return null; }
  }

  const parseCache = new Map();
  // Returns {r,g,b,a} (0–255, alpha 0–1) or null when `str` isn't a plain colour.
  function parse(str) {
    if (!str) return null;
    let c = parseCache.get(str);
    if (c !== undefined) return c;
    c = parseUncached(str.trim().toLowerCase());
    if (parseCache.size > 5000) parseCache.clear();
    parseCache.set(str, c);
    return c;
  }
  function parseUncached(s) {
    if (s[0] === '#') {
      const h = s.slice(1);
      if (!/^[0-9a-f]+$/.test(h)) return null;
      if (h.length === 3 || h.length === 4) {
        const v = [...h].map(x => parseInt(x + x, 16));
        return { r: v[0], g: v[1], b: v[2], a: h.length === 4 ? v[3] / 255 : 1 };
      }
      if (h.length === 6 || h.length === 8) {
        const v = [0, 2, 4, 6].map(i => parseInt(h.slice(i, i + 2), 16));
        return { r: v[0], g: v[1], b: v[2], a: h.length === 8 ? v[3] / 255 : 1 };
      }
      return null;
    }
    if (s === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    if (s in NAMED) return rgbaFromInt(NAMED[s]);
    if (s in SYSTEM) return rgbaFromInt(SYSTEM[s]);
    const m = /^(rgba?|hsla?)\((.*)\)$/.exec(s);
    if (m) {
      if (s.includes('var(') || s.includes('calc(') || s.includes('from ')) return null;
      const p = splitArgs(m[2]);
      if (p.length < 3) return null;
      const a = p[3] != null ? clamp(num(p[3], 1), 0, 1) : 1;
      if (m[1].startsWith('rgb')) return { r: clamp(Math.round(num(p[0], 255)), 0, 255), g: clamp(Math.round(num(p[1], 255)), 0, 255), b: clamp(Math.round(num(p[2], 255)), 0, 255), a };
      const { r, g, b } = hslToRgb({ h: hue(p[0]), s: clamp(num(p[1], 1) / (p[1].endsWith('%') ? 1 : 100), 0, 1), l: clamp(num(p[2], 1) / (p[2].endsWith('%') ? 1 : 100), 0, 1) });
      return { r, g, b, a };
    }
    if (/^(hwb|lab|lch|oklab|oklch|color)\(/.test(s) && !s.includes('var(')) return viaCanvas(s);
    return null;
  }

  // ---------------------------------------------------------------- spaces
  function rgbToHsl({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return { h: 0, s: 0, l };
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: h * 60, s, l };
  }
  function hslToRgb({ h, s, l }) {
    h = ((h % 360) + 360) % 360 / 360;
    if (!s) { const v = Math.round(l * 255); return { r: v, g: v, b: v }; }
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = t => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
    return { r: Math.round(f(h + 1 / 3) * 255), g: Math.round(f(h) * 255), b: Math.round(f(h - 1 / 3) * 255) };
  }
  function luminance({ r, g, b }) {
    const ch = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
  }
  function contrast(a, b) {
    const la = luminance(a), lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  }
  function toString({ r, g, b, a }) {
    r = clamp(Math.round(r), 0, 255); g = clamp(Math.round(g), 0, 255); b = clamp(Math.round(b), 0, 255);
    if (a == null || a >= 1) return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
  }

  // ---------------------------------------------------------------- adjustments
  // 3×3 colour matrices with the same maths as CSS filter functions, so brightness/contrast/
  // sepia/grayscale look identical in every engine.
  const mul = (a, b) => [0, 1, 2].flatMap(i => [0, 1, 2].map(j => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]));
  function sepiaM(v) {
    return [0.393 + 0.607 * (1 - v), 0.769 - 0.769 * (1 - v), 0.189 - 0.189 * (1 - v),
      0.349 - 0.349 * (1 - v), 0.686 + 0.314 * (1 - v), 0.168 - 0.168 * (1 - v),
      0.272 - 0.272 * (1 - v), 0.534 - 0.534 * (1 - v), 0.131 + 0.869 * (1 - v)];
  }
  function grayM(v) {
    return [0.2126 + 0.7874 * (1 - v), 0.7152 - 0.7152 * (1 - v), 0.0722 - 0.0722 * (1 - v),
      0.2126 - 0.2126 * (1 - v), 0.7152 + 0.2848 * (1 - v), 0.0722 - 0.0722 * (1 - v),
      0.2126 - 0.2126 * (1 - v), 0.7152 - 0.7152 * (1 - v), 0.0722 + 0.9278 * (1 - v)];
  }
  // Returns f(rgb) applying brightness → contrast → sepia → grayscale (CSS filter order).
  function adjuster(t) {
    const br = (t.brightness ?? 100) / 100, ct = (t.contrast ?? 100) / 100, se = (t.sepia ?? 0) / 100, gr = (t.grayscale ?? 0) / 100;
    if (br === 1 && ct === 1 && !se && !gr) return null;
    const M = mul(grayM(gr), sepiaM(se)); // grayscale(sepia(x))
    return ({ r, g, b, a }) => {
      let v = [r / 255, g / 255, b / 255].map(x => x * br).map(x => (x - 0.5) * ct + 0.5).map(x => clamp(x, 0, 1));
      v = [0, 1, 2].map(i => M[i * 3] * v[0] + M[i * 3 + 1] * v[1] + M[i * 3 + 2] * v[2]);
      return { r: v[0] * 255, g: v[1] * 255, b: v[2] * 255, a };
    };
  }
  // CSS filter string for the same adjustments (Filter engine, images).
  function filterString(t) {
    const f = [];
    if ((t.brightness ?? 100) !== 100) f.push(`brightness(${t.brightness}%)`);
    if ((t.contrast ?? 100) !== 100) f.push(`contrast(${t.contrast}%)`);
    if (t.sepia) f.push(`sepia(${t.sepia}%)`);
    if (t.grayscale) f.push(`grayscale(${t.grayscale}%)`);
    return f.join(' ');
  }
  // Full 4×5 matrix (for <feColorMatrix>) of invert + hue-rotate(180) followed by the adjustments.
  function svgMatrix(t, invert) {
    // invert then hue-rotate(180°) keeps hues but flips lightness.
    const hr = (deg) => {
      const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
      return [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,
        0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,
        0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072];
    };
    // Work in affine 3×4 form: v' = A v + o
    let A = [1, 0, 0, 0, 1, 0, 0, 0, 1], o = [0, 0, 0];
    const apply = (B, bo = [0, 0, 0]) => {
      const nA = mul(B, A);
      const no = [0, 1, 2].map(i => B[i * 3] * o[0] + B[i * 3 + 1] * o[1] + B[i * 3 + 2] * o[2] + bo[i]);
      A = nA; o = no;
    };
    if (invert) { apply([-1, 0, 0, 0, -1, 0, 0, 0, -1], [1, 1, 1]); apply(hr(180)); }
    const br = (t.brightness ?? 100) / 100, ct = (t.contrast ?? 100) / 100;
    apply([br, 0, 0, 0, br, 0, 0, 0, br]);
    apply([ct, 0, 0, 0, ct, 0, 0, 0, ct], [0.5 - 0.5 * ct, 0.5 - 0.5 * ct, 0.5 - 0.5 * ct]);
    if (t.sepia) apply(sepiaM(t.sepia / 100));
    if (t.grayscale) apply(grayM(t.grayscale / 100));
    const r = v => Math.round(v * 10000) / 10000;
    return [0, 1, 2].map(i => `${r(A[i * 3])} ${r(A[i * 3 + 1])} ${r(A[i * 3 + 2])} 0 ${r(o[i])}`).join(' ') + ' 0 0 0 1 0';
  }

  // ---------------------------------------------------------------- the transform
  // Roles: 'bg' backgrounds (and gradient stops), 'shadow' shadows, 'text' foreground (text, icons),
  // 'border' lines. A theme gives target colours for the page background and body text; every
  // page colour is mapped by flipping its lightness into a range anchored at those targets.
  // Neutral greys take on the target colour's tint; coloured hues keep their hue.
  NP.THEME_COLORS = {
    dark: { bg: '#181a1b', text: '#e8e6e3', link: '#6ea8fe' },
    light: { bg: '#f8f7f4', text: '#1f1f1f', link: '#0b57d0' },
  };

  function makeMapper(theme) {
    const scheme = theme.scheme === 'light' ? 'light' : 'dark';
    const D = NP.THEME_COLORS[scheme];
    const bgC = parse(scheme === 'dark' ? theme.darkBg || D.bg : theme.lightBg || D.bg) || parse(D.bg);
    const txC = parse(scheme === 'dark' ? theme.darkText || D.text : theme.lightText || D.text) || parse(D.text);
    const bgH = rgbToHsl(bgC), txH = rgbToHsl(txC);
    const adj = adjuster(theme);
    const light = scheme === 'light';
    // Everything below is written for the dark scheme; the light scheme mirrors lightness.
    const Lb = light ? 1 - bgH.l : bgH.l;   // "darkest" background lightness
    const Lt = light ? 1 - txH.l : txH.l;   // text lightness
    // Backgrounds: white becomes the theme background, and greys climb away from it quickly, so
    // the small steps pages are built from (#fff / #f5f5f5 / #eee / #ddd) keep about the same
    // contrast between them as on the light page. Areas that were already dark keep their order
    // but step around the theme background, so a dark footer doesn't melt into the page.
    const TOP = Math.max(Lb + 0.22, 0.3), GAP = 0.06;
    const bgL = L => {
      if (L >= 0.4) return Lb + (TOP - Lb) * Math.pow((1 - L) / 0.6, 0.6);
      if (light) return L;
      if (L < Lb) return L / Lb * Math.max(0, Lb - GAP);
      return Lb + GAP + (L - Lb) / Math.max(0.05, 0.4 - Lb) * (TOP - Lb - GAP);
    };
    const mapL = {
      bg: bgL,
      text: L => L < 0.6 ? Lt - L / 0.6 * Math.max(0, Lt - 0.7) : Math.max(0.7, Math.min(1, 0.7 + (L - 0.6) / 0.4 * 0.3)),
      // White lines stay invisible on the page, pale grey ones stay visible on cards too.
      border: L => Lb + 0.38 * Math.sqrt(Math.max(0, 1 - L)),
      shadow: L => L * 0.1,
    };
    const tint = { bg: bgH, text: txH, border: bgH, shadow: { h: 0, s: 0 } };
    const cache = new Map();
    // Generated text must be readable on the page and on its pale grey cards, so it is checked
    // against what #e0e0e0 (dark scheme) becomes, not only against the page background.
    const guardL = light ? 1 - Lb : bgL(0.88);
    const guard = hslToRgb({ h: bgH.h, s: bgH.s, l: guardL });
    const guardBg = adj ? adj(guard) : guard;

    return function map(c, role) {
      // Shadows stay shadows: in the light scheme, and for dark ones, nothing needs to change.
      if (role === 'shadow' && light) return c;
      // A faint dark wash (rgba(0,0,0,.05) for hovers, stripes, cards) darkens a light page. On a
      // dark page it has to lighten instead: find the solid colour it made and the wash that
      // makes that colour's counterpart.
      if (role === 'bg' && c.a > 0 && c.a <= 0.2) {
        const base = light ? 0 : 255, mix = v => base + (v - base) * c.a;
        const own = rgbToHsl(c).l;
        if ((light ? 1 - own : own) < 0.4) {
          const h = rgbToHsl({ r: mix(c.r), g: mix(c.g), b: mix(c.b) });
          const target = bgL(light ? 1 - h.l : h.l);
          const t = adj ? adj(txC) : txC;
          return { r: t.r, g: t.g, b: t.b, a: clamp((target - Lb) / Math.max(0.1, Lt - Lb), 0, 1) };
        }
      }
      const key = role + c.r + ',' + c.g + ',' + c.b;
      let out = cache.get(key);
      if (!out) {
        const h = rgbToHsl(c);
        let L = light ? 1 - h.l : h.l;
        L = mapL[role](L);
        // Keep the colour's chroma (how far it is from grey), not its HSL saturation, which
        // exaggerates near-whites: #f6f6ef must become a neutral dark, not olive.
        const chroma = (Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b)) / 255;
        const outL = light ? 1 - L : L;
        const room = 2 * Math.min(outL, 1 - outL) || 1e-6;
        let hh = h.h, ss;
        if (chroma < 0.06) { hh = tint[role].h; ss = tint[role].s * (role === 'border' ? 0.5 : 1); }
        else ss = Math.min(1, chroma * (role === 'bg' ? 0.9 : 1) / room);
        let res = hslToRgb({ h: hh, s: ss, l: outL });
        // Yellows and greens look much brighter than a grey of the same lightness; keep tinted
        // areas about as dark as that grey so the text on them stays readable.
        if (role === 'bg' && !light && L > Lb) {
          const cap = luminance(hslToRgb({ h: 0, s: 0, l: L })) * 1.25;
          for (let l = outL; luminance(res) > cap && l > 0.02;) { l -= 0.01; res = hslToRgb({ h: hh, s: ss, l }); }
        }
        if (adj) res = adj(res);
        // Readable text guarantee: text colours reach 4.5:1.
        if (role === 'text') {
          let l = light ? 1 - L : L, i = 0;
          while (contrast(res, guardBg) < 4.5 && i++ < 20) {
            l = light ? Math.max(0, l - 0.03) : Math.min(1, l + 0.03);
            res = hslToRgb({ h: hh, s: ss, l });
            if (adj) res = adj(res);
          }
        }
        out = res;
        if (cache.size > 4000) cache.clear();
        cache.set(key, out);
      }
      return { r: out.r, g: out.g, b: out.b, a: c.a };
    };
  }

  NP.color = { parse, rgbToHsl, hslToRgb, luminance, contrast, toString, adjuster, filterString, svgMatrix, makeMapper, clamp };
})(globalThis);
