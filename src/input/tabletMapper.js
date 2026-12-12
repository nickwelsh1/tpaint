// Graphics-tablet 1:1 physical mapping math. Pure functions, unit-tested.
//
// Tablets report input across the full screen; OS drivers stretch the
// tablet's active area, turning physical circles into ovals. Force
// Proportions computes scale (Sx, Sy) + offset (Ox, Oy) so 1mm of physical
// stylus travel equals the same on-screen distance in both axes.

/** Normalize any degree value to the supported quarter-turn orientations. */
export function normalizeRotationDeg(deg = 0) {
  const quarter = Math.round((Number(deg) || 0) / 90) * 90;
  return ((quarter % 360) + 360) % 360;
}

/** Logical tablet dimensions after physically rotating the tablet. */
export function rotatedTabletSize(widthMm, heightMm, rotationDeg = 0) {
  const rotation = normalizeRotationDeg(rotationDeg);
  return rotation === 90 || rotation === 270
    ? { widthMm: heightMm, heightMm: widthMm, rotationDeg: rotation }
    : { widthMm, heightMm, rotationDeg: rotation };
}

/**
 * Rotate normalized raw tablet coordinates into logical screen-oriented
 * tablet coordinates. Tablet hardware axes remain fixed when the user
 * physically rotates the device; this normalizes that quarter-turn before
 * fit scaling. Positive rotation means the tablet was rotated clockwise.
 */
export function rotateInputNormalized(rotationDeg, x, y, out = { x: 0, y: 0 }) {
  switch (normalizeRotationDeg(rotationDeg)) {
    case 90:
      out.x = 1 - y;
      out.y = x;
      break;
    case 180:
      out.x = 1 - x;
      out.y = 1 - y;
      break;
    case 270:
      out.x = y;
      out.y = 1 - x;
      break;
    default:
      out.x = x;
      out.y = y;
      break;
  }
  return out;
}

/** Inverse of rotateInputNormalized. */
export function unrotateInputNormalized(rotationDeg, x, y, out = { x: 0, y: 0 }) {
  switch (normalizeRotationDeg(rotationDeg)) {
    case 90:
      out.x = y;
      out.y = 1 - x;
      break;
    case 180:
      out.x = 1 - x;
      out.y = 1 - y;
      break;
    case 270:
      out.x = 1 - y;
      out.y = x;
      break;
    default:
      out.x = x;
      out.y = y;
      break;
  }
  return out;
}

/**
 * @param {object} cfg {
 *   widthMm, heightMm,           tablet physical active area
 *   screenW, screenH,            viewport CSS px
 *   screenWidthMm, screenHeightMm (optional, for exact-1to1)
 *   mode: 'fit-inside'|'fit-width'|'fit-height'|'exact-1to1',
 *   alignX, alignY  (0..1), rotationDeg (0/90/180/270 clockwise)
 * }
 */
export function computeTabletTransform(cfg) {
  const { widthMm, heightMm, screenW, screenH } = cfg;
  if (!(widthMm > 0) || !(heightMm > 0) || !(screenW > 0) || !(screenH > 0)) {
    return identityTransform();
  }
  const logicalSize = rotatedTabletSize(widthMm, heightMm, cfg.rotationDeg);
  const rTab = logicalSize.widthMm / logicalSize.heightMm;
  const rScreen = screenW / screenH;

  let sx = 1;
  let sy = 1;
  // Source rectangle in logical tablet millimetres: the physical tablet
  // region that feeds the screen. Diagrams draw this as the phone's
  // footprint on the tablet; leftover tablet edges become shortcut bands.
  let sourceRect = { x: 0, y: 0, w: logicalSize.widthMm, h: logicalSize.heightMm };
  const alignX = cfg.alignX ?? 0.5;
  const alignY = cfg.alignY ?? 0.5;
  switch (cfg.mode) {
    case 'subarea-fit': {
      // XP-Pen driver style: the largest screen-aspect rectangle that fits
      // inside the tablet maps to the whole screen. Zero distortion by
      // construction; pen outside the rectangle leaves the screen.
      let subW;
      let subH;
      if (rTab > rScreen) {
        subH = logicalSize.heightMm;
        subW = subH * rScreen;
      } else {
        subW = logicalSize.widthMm;
        subH = subW / rScreen;
      }
      const x0 = alignX * (logicalSize.widthMm - subW);
      const y0 = alignY * (logicalSize.heightMm - subH);
      sourceRect = { x: x0, y: y0, w: subW, h: subH };
      sx = logicalSize.widthMm / subW;
      sy = logicalSize.heightMm / subH;
      break;
    }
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
      sx = logicalSize.widthMm / wmm;
      sy = logicalSize.heightMm / hmm;
      // Physical paper-under-glass: the screen corresponds to a rectangle of
      // exactly the screen's physical size on the tablet.
      sourceRect = {
        x: alignX * (logicalSize.widthMm - wmm),
        y: alignY * (logicalSize.heightMm - hmm),
        w: Math.min(wmm, logicalSize.widthMm),
        h: Math.min(hmm, logicalSize.heightMm),
      };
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
  const t = buildTransform(sx, sy, alignX, alignY);
  t.rotationDeg = logicalSize.rotationDeg;
  t.logicalWidthMm = logicalSize.widthMm;
  t.logicalHeightMm = logicalSize.heightMm;
  t.sourceWidthMm = widthMm;
  t.sourceHeightMm = heightMm;
  t.sourceRectMm = sourceRect;
  return t;
}

function identityTransform() {
  const t = buildTransform(1, 1, 0.5, 0.5);
  t.rotationDeg = 0;
  t.logicalWidthMm = 1;
  t.logicalHeightMm = 1;
  t.sourceWidthMm = 1;
  t.sourceHeightMm = 1;
  t.sourceRectMm = { x: 0, y: 0, w: 1, h: 1 };
  return t;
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

/** Map normalized raw tablet coords [0..1] through rotation + transform. */
export function mapNormalized(t, xn, yn, out = { x: 0, y: 0 }) {
  const logical = rotateInputNormalized(t.rotationDeg, xn, yn, mapNormalized._logical || (mapNormalized._logical = { x: 0, y: 0 }));
  out.x = logical.x * t.sx + t.ox;
  out.y = logical.y * t.sy + t.oy;
  return out;
}

/** Inverse of mapNormalized (for visual overlay math / tests). */
export function unmapNormalized(t, x, y, out = { x: 0, y: 0 }) {
  const lx = (x - t.ox) / t.sx;
  const ly = (y - t.oy) / t.sy;
  return unrotateInputNormalized(t.rotationDeg, lx, ly, out);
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
