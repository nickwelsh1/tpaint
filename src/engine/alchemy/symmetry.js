// Kaleidoscope / mirror symmetry transforms. Pure math, unit-tested.
// Given a canvas-space pivot and config, expand a point into its symmetric
// copies. Brushes and generative shapes both use transformPoint().

/**
 * @param {object} sym { enabled, axes (1..16), mirrorH, mirrorV, pivotX, pivotY (canvas fractions) }
 * @param {object} canvasSize { width, height }
 * @param {number} x @param {number} y canvas px
 * @returns {Array<{x, y, flip}>} copies (always includes the original first)
 */
export function symmetricCopies(sym, canvasSize, x, y) {
  if (!sym || !sym.enabled) return identityCopy(x, y);
  const px = sym.pivotX * canvasSize.width;
  const py = sym.pivotY * canvasSize.height;
  const axes = Math.max(1, Math.min(16, sym.axes | 0));

  const copies = [];
  const pushPoint = (pxx, pyy, flip) => {
    copies.push({ x: pxx, y: pyy, flip });
  };

  // Base mirror planes first (canvas axis-aligned mirrors through pivot).
  const variants = [{ x, y, flip: 1 }];
  if (sym.mirrorH) {
    variants.push({ x: 2 * px - x, y, flip: -1 });
  }
  if (sym.mirrorV) {
    variants.push({ x, y: 2 * py - y, flip: 1 });
  }
  if (sym.mirrorH && sym.mirrorV) {
    variants.push({ x: 2 * px - x, y: 2 * py - y, flip: -1 });
  }

  for (const v of variants) {
    if (axes === 1) {
      pushPoint(v.x, v.y, v.flip);
      continue;
    }
    // Radial kaleidoscope: rotate each variant around pivot.
    const dx = v.x - px;
    const dy = v.y - py;
    const r = Math.hypot(dx, dy);
    const baseAng = Math.atan2(dy, dx);
    for (let i = 0; i < axes; i++) {
      const ang = baseAng + (i / axes) * Math.PI * 2;
      pushPoint(px + Math.cos(ang) * r, py + Math.sin(ang) * r, v.flip);
    }
  }
  return copies;
}

function identityCopy(x, y) {
  return [{ x, y, flip: 1 }];
}

/** Total number of copies for UI badges. */
export function copyCount(sym) {
  if (!sym || !sym.enabled) return 1;
  const mirrors = (sym.mirrorH ? 2 : 1) * (sym.mirrorV ? 2 : 1);
  return Math.max(1, Math.min(16, sym.axes | 0)) * mirrors;
}
