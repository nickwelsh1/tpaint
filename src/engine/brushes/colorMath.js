// Fast color math: hex <-> rgb, rgb <-> hsv, per-stamp HSV jitter.
// Pure functions, unit-tested. No allocations in hot paths.

export function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** rgb in 0..255 -> hsv in [0..1, 0..1, 0..1]. */
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
    if (h < 0) h += 1;
  }
  const s = max === 0 ? 0 : d / max;
  return { h, s, v: max };
}

/** hsv in 0..1 -> rgb 0..255 (floats). */
export function hsvToRgb(h, s, v) {
  h = ((h % 1) + 1) % 1;
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r, g, b;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    default: r = v; g = p; b = q; break;
  }
  return { r: r * 255, g: g * 255, b: b * 255 };
}

export function hexToHsv(hex) {
  const { r, g, b } = hexToRgb(hex);
  return rgbToHsv(r, g, b);
}

export function hsvToHex(h, s, v) {
  const { r, g, b } = hsvToRgb(h, s, v);
  return rgbToHex(r, g, b);
}

// Small deterministic RNG stream for jitter so strokes render identically
// during live preview and bake. mulberry32.
export function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Apply per-stamp HSV jitter to base color.
 * jitterH/S/V are amplitudes in 0..1. Writes {r,g,b} 0..1 floats into out
 * (out.r/out.g/out.b), premultiplied by `alpha`.
 */
export function jitteredColor(baseHsv, jitterH, jitterS, jitterV, rng, alpha, out) {
  const dh = jitterH ? (rng() - 0.5) * 2 * jitterH : 0;
  const ds = jitterS ? (rng() - 0.5) * 2 * jitterS : 0;
  const dv = jitterV ? (rng() - 0.5) * 2 * jitterV : 0;
  const h = baseHsv.h + dh;
  const s = clamp01(baseHsv.s + ds);
  const v = clamp01(baseHsv.v + dv);
  const { r, g, b } = hsvToRgb(h, s, v);
  out.r = (r / 255) * alpha;
  out.g = (g / 255) * alpha;
  out.b = (b / 255) * alpha;
  out.a = alpha;
  return out;
}

export function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
