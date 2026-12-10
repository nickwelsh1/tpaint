// Graphics-tablet 1:1 physical mapping math. Pure functions, unit-tested.
//
// Tablets report input across the full screen; OS drivers stretch the
// tablet's active area, turning physical circles into ovals. Force
// Proportions computes scale (Sx, Sy) + offset (Ox, Oy) so 1mm of physical
// stylus travel equals the same on-screen distance in both axes.

/**
 * @param {object} cfg {
 *   widthMm, heightMm,           tablet physical active area
 *   screenW, screenH,            viewport CSS px
 *   screenWidthMm, screenHeightMm (optional, for exact-1to1)
 *   mode: 'fit-inside'|'fit-width'|'fit-height'|'exact-1to1',
 *   alignX, alignY  (0..1)
 * }
 */
export function computeTabletTransform(cfg) {
  const { widthMm, heightMm, screenW, screenH } = cfg;
  if (!(widthMm > 0) || !(heightMm > 0) || !(screenW > 0) || !(screenH > 0)) {
    return identityTransform();
  }
  const rTab = widthMm / heightMm;
  const rScreen = screenW / screenH;

  let sx = 1;
  let sy = 1;
  switch (cfg.mode) {
    case 'fit-width':
      sx = 1;
      sy = rScreen / rTab;
      break;
    case 'fit-height':
      sy = 1;
      sx = rTab / rScreen;
      break;
    case 'exact-1to1': {
      const wmm = cfg.screenWidthMm;
      const hmm = cfg.screenHeightMm;
      if (!(wmm > 0) || !(hmm > 0)) return identityTransform();
      sx = widthMm / wmm;
      sy = heightMm / hmm;
      break;
    }
    case 'fit-inside':
    default:
      if (rTab > rScreen) {
        sx = 1;
        sy = rScreen / rTab;
      } else {
        sy = 1;
        sx = rTab / rScreen;
      }
      break;
  }
  // Exact-1to1 or fit modes can produce scale > 1 (tablet smaller than the
  // screen area it must cover) — that's fine, it means only part of the
  // tablet's range is used.
  return buildTransform(sx, sy, cfg.alignX ?? 0.5, cfg.alignY ?? 0.5);
}

function identityTransform() {
  return buildTransform(1, 1, 0.5, 0.5);
}

function buildTransform(sx, sy, alignX, alignY) {
  // The active rectangle in normalized screen coords has size (sx, sy) and
  // is positioned by alignment. Map normalized input across full screen into
  // normalized output across the active rect.
  //
  // x_out = (x_in - ox) * sx  — wait, careful: input covers [0,1] of the
  // screen because the OS stretches the tablet across everything. We want to
  // compress that input into the active rect, i.e. tablet edge-to-edge maps
  // to active-rect edge-to-edge.
  //
  // x_active = x_in * sx + ox_norm  where ox_norm = alignX * (1 - sx)
  const ox = alignX * (1 - sx);
  const oy = alignY * (1 - sy);
  return { sx, sy, ox, oy };
}

/** Map normalized screen coords [0..1] through the transform. */
export function mapNormalized(t, xn, yn, out = { x: 0, y: 0 }) {
  out.x = xn * t.sx + t.ox;
  out.y = yn * t.sy + t.oy;
  return out;
}

/** Inverse of mapNormalized (for visual overlay math / tests). */
export function unmapNormalized(t, x, y, out = { x: 0, y: 0 }) {
  out.x = (x - t.ox) / t.sx;
  out.y = (y - t.oy) / t.sy;
  return out;
}

/** Active-area rectangle in CSS pixels for the overlay guide. */
export function activeAreaRect(t, screenW, screenH) {
  return {
    x: t.ox * screenW,
    y: t.oy * screenH,
    w: t.sx * screenW,
    h: t.sy * screenH,
  };
}

/**
 * Invariance check used by tests: a square drawn in normalized tablet space
 * (equal width/height in tablet-normalized units) must produce equal pixel
 * width/height on screen. Returns the aspect error ratio (1.0 = perfect).
 */
export function aspectError(t, screenW, screenH, widthMm, heightMm) {
  // A physical square of side L mm covers normalized tablet range
  // L/widthMm horizontally, L/heightMm vertically.
  const L = 1;
  const normW = L / widthMm;
  const normH = L / heightMm;
  const pxW = normW * t.sx * screenW;
  const pxH = normH * t.sy * screenH;
  if (pxH === 0) return Infinity;
  return pxW / pxH;
}

/** Estimate physical screen mm dimensions from diagonal inches + aspect. */
export function screenMmFromDiagonal(diagonalInches, screenW, screenH) {
  if (!(diagonalInches > 0) || !(screenW > 0) || !(screenH > 0)) {
    return { widthMm: 0, heightMm: 0 };
  }
  const diagMm = diagonalInches * 25.4;
  const aspect = screenW / screenH;
  const heightMm = diagMm / Math.sqrt(aspect * aspect + 1);
  const widthMm = heightMm * aspect;
  return { widthMm, heightMm };
}
