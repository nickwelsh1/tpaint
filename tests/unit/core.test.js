import { describe, it, expect } from 'vitest';
import { computeTabletTransform, mapNormalized, unmapNormalized, activeAreaRect, aspectError, screenMmFromDiagonal } from '../../src/input/tabletMapper.js';
import { emptyRect, expandToInclude, clampRect, unionRect, isEmpty } from '../../src/engine/dirtyRect.js';
import { hexToHsv, hsvToHex, rgbToHsv, hsvToRgb, hexToRgb, createRng, jitteredColor } from '../../src/engine/brushes/colorMath.js';
import { symmetricCopies, copyCount } from '../../src/engine/alchemy/symmetry.js';
import { snapToGrid, snapIso } from '../../src/engine/grid/gridSnap.js';
import { floodFill, alphaToMask, invertMask } from '../../src/engine/selection/magicWand.js';
import { validateLayout, getBuiltinLayout } from '../../src/state/layoutSchema.js';

describe('tabletMapper', () => {
  const base = {
    widthMm: 152, heightMm: 95,
    screenW: 390, screenH: 844, // portrait phone
    mode: 'fit-inside', alignX: 0.5, alignY: 0.5,
  };

  it('fit-inside produces aspect error of 1.0 (circles stay circular)', () => {
    const t = computeTabletTransform(base);
    const err = aspectError(t, base.screenW, base.screenH, base.widthMm, base.heightMm);
    expect(Math.abs(err - 1)).toBeLessThan(0.001);
  });

  it('fit-inside letterboxes vertically when tablet is wider than screen', () => {
    const t = computeTabletTransform(base);
    // tablet 1.6 aspect vs phone 0.46 aspect -> sx = 1, sy < 1
    expect(t.sx).toBeCloseTo(1, 5);
    expect(t.sy).toBeLessThan(1);
  });

  it('fit-inside pillarboxes horizontally on ultrawide screens', () => {
    const cfg = { ...base, screenW: 3440, screenH: 1440 };
    const t = computeTabletTransform(cfg);
    expect(t.sy).toBeCloseTo(1, 5);
    expect(t.sx).toBeLessThan(1);
    const err = aspectError(t, cfg.screenW, cfg.screenH, base.widthMm, base.heightMm);
    expect(Math.abs(err - 1)).toBeLessThan(0.001);
  });

  it('fit-width always spans full width', () => {
    const t = computeTabletTransform({ ...base, mode: 'fit-width' });
    expect(t.sx).toBeCloseTo(1, 6);
  });

  it('map/unmap round-trips', () => {
    const t = computeTabletTransform(base);
    const mapped = mapNormalized(t, 0.3, 0.7);
    const back = unmapNormalized(t, mapped.x, mapped.y);
    expect(back.x).toBeCloseTo(0.3, 6);
    expect(back.y).toBeCloseTo(0.7, 6);
  });

  it('active area rect fits inside screen for fit-inside', () => {
    const t = computeTabletTransform(base);
    const rect = activeAreaRect(t, base.screenW, base.screenH);
    expect(rect.x).toBeGreaterThanOrEqual(-0.01);
    expect(rect.y).toBeGreaterThanOrEqual(-0.01);
    expect(rect.x + rect.w).toBeLessThanOrEqual(base.screenW + 0.01);
    expect(rect.y + rect.h).toBeLessThanOrEqual(base.screenH + 0.01);
  });

  it('exact-1to1 uses physical mm scaling', () => {
    const mm = screenMmFromDiagonal(15.6, 1920, 1080);
    expect(mm.widthMm).toBeGreaterThan(300);
    expect(mm.heightMm).toBeGreaterThan(150);
    const t = computeTabletTransform({
      ...base, mode: 'exact-1to1', screenW: 1920, screenH: 1080,
      screenWidthMm: mm.widthMm, screenHeightMm: mm.heightMm,
    });
    const err = aspectError(t, 1920, 1080, base.widthMm, base.heightMm);
    expect(Math.abs(err - 1)).toBeLessThan(0.01);
  });

  it('invalid input falls back to identity', () => {
    const t = computeTabletTransform({ ...base, widthMm: 0 });
    expect(t.sx).toBe(1);
    expect(t.sy).toBe(1);
  });
});

describe('dirtyRect', () => {
  it('expands and clamps', () => {
    const r = emptyRect();
    expandToInclude(r, 100, 100, 10);
    expandToInclude(r, 200, 50, 10);
    expect(r.x).toBeCloseTo(90);
    expect(r.y).toBeCloseTo(40);
    const clamped = clampRect(r, 150, 150);
    expect(clamped.x).toBe(90);
    expect(clamped.w).toBe(60); // clamped at x=150
    expect(isEmpty(clamped)).toBe(false);
  });

  it('clamps fully out-of-range rects to empty', () => {
    const r = { x: 500, y: 500, w: 100, h: 100 };
    const clamped = clampRect(r, 150, 150);
    expect(isEmpty(clamped)).toBe(true);
  });

  it('unions rects', () => {
    const u = unionRect({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 20, w: 10, h: 10 });
    expect(u.w).toBe(30);
    expect(u.h).toBe(30);
  });
});

describe('colorMath', () => {
  it('hex/hsv round-trips', () => {
    const hsv = hexToHsv('#e63946');
    const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
    expect(hex).toBe('#e63946');
  });

  it('rgb/hsv round-trips within tolerance', () => {
    const { r, g, b } = hexToRgb('#3fa2c8');
    const hsv = rgbToHsv(r, g, b);
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    expect(Math.abs(rgb.r - r)).toBeLessThan(1);
    expect(Math.abs(rgb.g - g)).toBeLessThan(1);
    expect(Math.abs(rgb.b - b)).toBeLessThan(1);
  });

  it('jittered color premultiplies alpha', () => {
    const rng = createRng(42);
    const out = {};
    jitteredColor({ h: 0, s: 1, v: 1 }, 0, 0, 0, rng, 0.5, out);
    expect(out.r).toBeCloseTo(0.5, 5);
    expect(out.a).toBeCloseTo(0.5, 5);
  });

  it('jitter stays in gamut', () => {
    const rng = createRng(7);
    const out = {};
    for (let i = 0; i < 100; i++) {
      jitteredColor({ h: 0.5, s: 0.5, v: 0.5 }, 0.3, 0.4, 0.4, rng, 1, out);
      expect(out.r).toBeGreaterThanOrEqual(0);
      expect(out.r).toBeLessThanOrEqual(1);
    }
  });
});

describe('symmetry', () => {
  const size = { width: 1000, height: 1000 };

  it('disabled = identity copy', () => {
    const copies = symmetricCopies({ enabled: false }, size, 100, 200);
    expect(copies.length).toBe(1);
    expect(copies[0].x).toBe(100);
  });

  it('mirror horizontal reflects across pivot', () => {
    const copies = symmetricCopies({ enabled: true, axes: 1, mirrorH: true, mirrorV: false, pivotX: 0.5, pivotY: 0.5 }, size, 400, 500);
    expect(copies.length).toBe(2);
    expect(copies[1].x).toBeCloseTo(600);
    expect(copies[1].y).toBeCloseTo(500);
  });

  it('kaleidoscope 4 axes produce 4 copies arranged radially', () => {
    const copies = symmetricCopies({ enabled: true, axes: 4, mirrorH: false, mirrorV: false, pivotX: 0.5, pivotY: 0.5 }, size, 600, 500);
    expect(copies.length).toBe(4);
    // all copies equidistant from pivot
    for (const c of copies) {
      expect(Math.hypot(c.x - 500, c.y - 500)).toBeCloseTo(100, 3);
    }
  });

  it('copyCount multiplies mirrors and axes', () => {
    expect(copyCount({ enabled: true, axes: 4, mirrorH: true, mirrorV: true })).toBe(16);
    expect(copyCount({ enabled: false, axes: 4 })).toBe(1);
  });
});

describe('gridSnap', () => {
  it('square snap rounds to intersections', () => {
    const out = snapToGrid({ type: 'square', snap: true, spacing: 64 }, 100, 130, { width: 512, height: 512 });
    expect(out.x).toBe(128);
    expect(out.x % 64).toBe(0);
    expect(out.y % 64).toBe(0);
  });

  it('iso snap returns finite coords on lattice', () => {
    const out = snapIso(77, 120, 64);
    expect(Number.isFinite(out.x)).toBe(true);
    expect(Number.isFinite(out.y)).toBe(true);
  });

  it('snap disabled passes through', () => {
    const out = snapToGrid({ type: 'square', snap: false, spacing: 64 }, 33, 55, { width: 100, height: 100 });
    expect(out.x).toBe(33);
    expect(out.y).toBe(55);
  });
});

describe('magicWand', () => {
  function makePixels(w, h, fill) {
    const px = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      px[i * 4] = fill[0];
      px[i * 4 + 1] = fill[1];
      px[i * 4 + 2] = fill[2];
      px[i * 4 + 3] = fill[3];
    }
    return px;
  }

  it('flood fill covers a uniform region', () => {
    const px = makePixels(8, 8, [255, 0, 0, 255]);
    const mask = floodFill(px, 8, 8, 3, 3, 32);
    let count = 0;
    for (const m of mask) count += m;
    expect(count).toBe(64);
  });

  it('flood fill stops at boundaries', () => {
    const px = makePixels(8, 8, [255, 0, 0, 255]);
    // right half blue
    for (let y = 0; y < 8; y++) {
      for (let x = 4; x < 8; x++) {
        const i = (y * 8 + x) * 4;
        px[i] = 0; px[i + 1] = 0; px[i + 2] = 255; px[i + 3] = 255;
      }
    }
    const mask = floodFill(px, 8, 8, 1, 1, 32);
    let count = 0;
    for (const m of mask) count += m;
    expect(count).toBe(32); // only red half
  });

  it('alphaToMask selects painted pixels', () => {
    const px = makePixels(4, 4, [0, 0, 0, 0]);
    px[(1 * 4 + 1) * 4 + 3] = 200;
    const mask = alphaToMask(px, 4, 4);
    expect(mask[1 * 4 + 1]).toBe(1);
    expect(mask[0]).toBe(0);
  });

  it('invert flips the mask', () => {
    const mask = new Uint8Array([1, 0, 1, 0]);
    invertMask(mask);
    expect([...mask]).toEqual([0, 1, 0, 1]);
  });
});

describe('layoutSchema', () => {
  it('valid layouts pass through normalized', () => {
    const layout = validateLayout(getBuiltinLayout('phone-thumb'));
    expect(layout.dockPosition).toBe('bottom-center');
    expect(layout.scaleFactor).toBe(1);
    expect(Array.isArray(layout.pinnedBrushes)).toBe(true);
  });

  it('invalid values fall back to defaults', () => {
    const layout = validateLayout({ dockPosition: 'nowhere', scaleFactor: 99, handedness: 'both' });
    expect(layout.dockPosition).toBe('bottom-center');
    expect(layout.scaleFactor).toBeLessThanOrEqual(1.6);
    expect(layout.handedness).toBe('right');
  });

  it('null input returns null', () => {
    expect(validateLayout(null)).toBeNull();
  });
});
