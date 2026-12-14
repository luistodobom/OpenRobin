// Device frames: generic vector shapes (not copies of any manufacturer's artwork).
//
// frameGeometry(dev, landscape, frameOn) describes one device as SVG path strings in CSS
// pixels, always computed in portrait and turned for landscape with one transform, so the
// same numbers draw the frame (SVG in the page) and mask screenshots (Path2D on a canvas):
//   { W, H }              size of the whole drawing (rotated)
//   screen {x,y,w,h,r}    where the screen goes (rotated), w/h = the device's CSS size
//   under [{d, fill}]     body, bezel, buttons, stand: drawn below the screen
//   over  [{d, fill}]     camera cutouts: drawn above the screen
//   silhouette [d]        outline used to cut transparent mockups
//   transform             SVG/canvas transform from portrait to the drawn orientation

/** Rounded rectangle path; r is a number or [tl, tr, br, bl]. */
export function rr(x, y, w, h, r = 0) {
  let [a, b, c, e] = Array.isArray(r) ? r : [r, r, r, r];
  const m = Math.min(w, h) / 2;
  [a, b, c, e] = [a, b, c, e].map(v => Math.max(0, Math.min(v, m)));
  return `M${x + a} ${y}H${x + w - b}${b ? `A${b} ${b} 0 0 1 ${x + w} ${y + b}` : ''}V${y + h - c}${c ? `A${c} ${c} 0 0 1 ${x + w - c} ${y + h}` : ''}H${x + e}${e ? `A${e} ${e} 0 0 1 ${x} ${y + h - e}` : ''}V${y + a}${a ? `A${a} ${a} 0 0 1 ${x + a} ${y}` : ''}Z`;
}
const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

const EDGE = '#3b3c3f', BEZEL = '#0c0c0d', BTN = '#46474a', CAM = '#16171a';
const BASE = '#55575b', BASE_DARK = '#35363a', STAND = '#6b6d72';

/** Screen corner radius for a device in portrait (also used when the frame is off). */
export function screenRadius(dev) {
  const m = Math.min(dev.w, dev.h);
  switch (dev.frame) {
    case 'island': return Math.round(m * 0.14);
    case 'notch': return Math.round(m * 0.12);
    case 'punch': case 'teardrop': return Math.round(m * 0.085);
    case 'punch-square': return Math.round(m * 0.035);
    case 'fold': return 16;
    case 'tablet': return 18;
    case 'watch': return Math.round(m * 0.22);
    default: return 0;
  }
}

function portrait(dev, frameOn) {
  const w = dev.w, h = dev.h;
  const under = [], over = [], sil = [];
  let W, H, sx, sy;
  const r = screenRadius(dev);
  if (!frameOn || dev.frame === 'none') {
    W = w; H = h; sx = 0; sy = 0;
    sil.push(rr(0, 0, w, h, frameOn ? 0 : r));
    return { W, H, screen: { x: 0, y: 0, w, h, r: frameOn ? 0 : r }, under, over, silhouette: sil };
  }
  const body = (x, y, bw, bh, R, ring = 3) => {
    under.push({ d: rr(x, y, bw, bh, R), fill: EDGE });
    under.push({ d: rr(x + ring, y + ring, bw - 2 * ring, bh - 2 * ring, Array.isArray(R) ? R.map(v => Math.max(0, v - ring)) : Math.max(0, R - ring)), fill: BEZEL });
    sil.push(rr(x, y, bw, bh, R));
  };
  const button = (x, y, bw, bh) => { const d = rr(x, y, bw, bh, Math.min(bw, bh) / 2); under.unshift({ d, fill: BTN }); sil.push(d); };

  switch (dev.frame) {
    case 'island': case 'notch': case 'punch': case 'punch-square': case 'teardrop': case 'fold': {
      const b = dev.frame === 'island' || dev.frame === 'notch' ? 12 : 10;
      const p = 4; // room for the side buttons
      W = w + 2 * b + 2 * p; H = h + 2 * b; sx = p + b; sy = b;
      body(p, 0, w + 2 * b, H, r + b);
      if (dev.os === 'ios') {
        button(0, H * 0.14, p + 1, H * 0.035);
        button(0, H * 0.205, p + 1, H * 0.07);
        button(0, H * 0.29, p + 1, H * 0.07);
        button(W - p - 1, H * 0.235, p + 1, H * 0.105);
      } else {
        button(W - p - 1, H * 0.2, p + 1, H * 0.12);
        button(W - p - 1, H * 0.36, p + 1, H * 0.07);
      }
      const cx = sx + w / 2;
      if (dev.frame === 'island') over.push({ d: rr(cx - w * 0.155, sy + 11, w * 0.31, 35, 17.5), fill: '#000' });
      else if (dev.frame === 'notch') {
        const nw = w * 0.42, nh = 31, x0 = cx - nw / 2, y0 = sy;
        over.push({ d: `M${x0 - 6} ${y0}H${x0 + nw + 6}A6 6 0 0 0 ${x0 + nw} ${y0 + 6}V${y0 + nh - 20}A20 20 0 0 1 ${x0 + nw - 20} ${y0 + nh}H${x0 + 20}A20 20 0 0 1 ${x0} ${y0 + nh - 20}V${y0 + 6}A6 6 0 0 0 ${x0 - 6} ${y0}Z`, fill: '#000' });
      } else if (dev.frame === 'fold') over.push({ d: circle(sx + w * 0.75, sy + 16, 5.5), fill: CAM });
      else if (dev.frame === 'teardrop') over.push({ d: `M${cx - 22} ${sy}H${cx + 22}C${cx + 12} ${sy} ${cx + 13} ${sy + 22} ${cx} ${sy + 22}C${cx - 13} ${sy + 22} ${cx - 12} ${sy} ${cx - 22} ${sy}Z`, fill: '#000' });
      else over.push({ d: circle(cx, sy + 16, 6), fill: CAM });
      break;
    }
    case 'home': {
      const side = 16, top = Math.round(h * 0.15), p = 4;
      W = w + 2 * side + 2 * p; H = h + 2 * top; sx = p + side; sy = top;
      body(p, 0, w + 2 * side, H, 62);
      button(0, H * 0.13, p + 1, H * 0.04);
      button(0, H * 0.21, p + 1, H * 0.065);
      button(0, H * 0.29, p + 1, H * 0.065);
      button(W - p - 1, H * 0.21, p + 1, H * 0.075);
      const cx = sx + w / 2;
      under.push({ d: rr(cx - 26, top / 2 - 3, 52, 6, 3), fill: '#202124' });
      under.push({ d: circle(cx - 44, top / 2, 5), fill: '#202124' });
      under.push({ d: circle(cx, sy + h + top / 2, 27), fill: '#2a2b2e' });
      under.push({ d: circle(cx, sy + h + top / 2, 24), fill: BEZEL });
      break;
    }
    case 'tablet': {
      const b = Math.round(Math.min(w, h) * 0.024) + 2, p = 3;
      W = w + 2 * b + 2 * p; H = h + 2 * b + p; sx = p + b; sy = p + b;
      body(p, p, w + 2 * b, h + 2 * b, r + b);
      button(W - p - 1 - 30 - 46, 0, 46, p + 1);
      button(W - p - 1, H * 0.1, p + 1, 44);
      button(W - p - 1, H * 0.1 + 52, p + 1, 44);
      under.push({ d: circle(sx + w / 2, p + b / 2, 3), fill: CAM });
      break;
    }
    case 'laptop': {
      const side = 14, top = 24, bottom = 26;
      const lidW = w + 2 * side, lidH = h + top + bottom;
      const baseW = Math.round(lidW * 1.12), baseH = Math.max(14, Math.round(lidW * 0.012));
      W = baseW; H = lidH + baseH;
      const lx = (W - lidW) / 2;
      sx = lx + side; sy = top;
      body(lx, 0, lidW, lidH, [20, 20, 4, 4]);
      under.push({ d: circle(sx + w / 2, top / 2, 3.5), fill: CAM });
      const base = rr(0, lidH, baseW, baseH, [3, 3, baseH * 0.9, baseH * 0.9]);
      under.push({ d: base, fill: BASE });
      under.push({ d: rr(W / 2 - lidW * 0.08, lidH, lidW * 0.16, baseH * 0.42, [0, 0, 6, 6]), fill: BASE_DARK });
      sil.push(base);
      break;
    }
    case 'monitor': {
      const b = 16, chin = 30;
      const mw = w + 2 * b, mh = h + b + chin;
      const neckW = Math.round(mw * 0.12), neckH = Math.round(mh * 0.16), footW = Math.round(mw * 0.3), footH = 14;
      W = mw; H = mh + neckH + footH; sx = b; sy = b;
      body(0, 0, mw, mh, 14);
      const neck = `M${W / 2 - neckW / 2} ${mh}H${W / 2 + neckW / 2}L${W / 2 + neckW * 0.62} ${mh + neckH}H${W / 2 - neckW * 0.62}Z`;
      const foot = rr(W / 2 - footW / 2, mh + neckH - 1, footW, footH, [4, 4, 7, 7]);
      under.unshift({ d: neck, fill: STAND }); under.push({ d: foot, fill: STAND });
      sil.push(neck, foot);
      break;
    }
    case 'watch': {
      const b = 22, p = 9;
      W = w + 2 * b + p; H = h + 2 * b; sx = b; sy = b;
      body(0, 0, w + 2 * b, H, r + b, 4);
      button(W - p - 2, H * 0.24, p + 2, H * 0.2);
      button(W - p - 2, H * 0.55, p - 2, H * 0.2);
      break;
    }
    default: {
      W = w; H = h; sx = 0; sy = 0; sil.push(rr(0, 0, w, h, 0));
    }
  }
  return { W, H, screen: { x: sx, y: sy, w, h, r }, under, over, silhouette: sil };
}

export function frameGeometry(dev, landscape = false, frameOn = true) {
  const g = portrait(dev, frameOn);
  if (!landscape) return { ...g, transform: null, matrix: [1, 0, 0, 1, 0, 0] };
  // Rotate 90° counter-clockwise: (x, y) → (y, W − x). The top of the phone goes to the left.
  const s = g.screen;
  return {
    ...g,
    W: g.H, H: g.W,
    screen: { x: s.y, y: g.W - s.x - s.w, w: s.h, h: s.w, r: s.r },
    transform: `translate(0 ${g.W}) rotate(-90)`,
    matrix: [0, -1, 1, 0, 0, g.W],
  };
}

/** SVG markup for the parts below or above the screen. */
export function frameSVG(g, layer) {
  const parts = layer === 'over' ? g.over : g.under;
  if (!parts.length) return '';
  const body = parts.map(p => `<path d="${p.d}" fill="${p.fill}"/>`).join('');
  return `<svg class="frame-${layer}" width="${g.W}" height="${g.H}" viewBox="0 0 ${g.W} ${g.H}" aria-hidden="true">${g.transform ? `<g transform="${g.transform}">${body}</g>` : body}</svg>`;
}

/** Fills the device outline on a canvas context (for masking screenshots). */
export function fillSilhouette(ctx, g, scale, ox = 0, oy = 0) {
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(scale, scale);
  if (g.transform) ctx.transform(...g.matrix);
  // One path for all parts: with 'destination-in', each separate fill would erase the others.
  const all = new Path2D();
  for (const d of g.silhouette) all.addPath(new Path2D(d));
  ctx.fill(all);
  ctx.restore();
}

/**
 * What the screen shows around the page: status bar, browser bars, insets (CSS px).
 * `browserBars` false = app mode (installed PWA): no address bar.
 */
export function screenChrome(dev, landscape, { statusBar = true, browserBars = true } = {}) {
  const c = { kind: dev.os, status: 0, top: 0, bottom: 0, insetL: 0, insetR: 0, home: false, nav: 0 };
  const cut = ['island', 'notch'].includes(dev.frame);
  if (dev.type === 'responsive' || dev.frame === 'none') return { ...c, kind: 'none' };
  switch (dev.os) {
    case 'ios':
      if (!landscape) {
        c.status = statusBar ? (dev.frame === 'island' ? 54 : cut ? 47 : 20) : 0;
        c.bottom = browserBars ? (cut ? 80 : 50) : 0;
        c.home = cut;
      } else {
        c.top = browserBars ? 44 : 0;
        c.insetL = c.insetR = cut ? 50 : 0;
        c.home = cut;
      }
      break;
    case 'android':
      c.status = statusBar ? (landscape ? 24 : 32) : 0;
      c.top = browserBars ? 56 : 0;
      c.nav = landscape ? 0 : 16;
      // In landscape the camera cut-out sits in a band beside the page.
      if (landscape && /punch|teardrop/.test(dev.frame)) c.insetL = 32;
      break;
    case 'ipados':
      c.status = statusBar ? 24 : 0;
      c.top = browserBars ? 50 : 0;
      c.home = true;
      break;
    case 'androidtab':
      c.status = statusBar ? 28 : 0;
      c.top = browserBars ? 56 : 0;
      c.nav = 20;
      break;
    case 'desktop':
      c.top = browserBars ? 40 : 0;
      break;
    case 'watch':
      break;
  }
  c.viewportW = Math.round((landscape ? dev.h : dev.w) - c.insetL - c.insetR);
  c.viewportH = Math.round((landscape ? dev.w : dev.h) - c.status - c.top - c.bottom - c.nav);
  return c;
}
