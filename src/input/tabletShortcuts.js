// Shortcut-band geometry in logical tablet space. Logical coordinates are
// post-rotation normalized tablet coordinates: x left->right and y top->bottom
// as the user physically holds the tablet relative to the screen.

export const SHORTCUT_BAND_MIN_MM = 10;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Region of the physical tablet whose remapped output lands inside the
 * visible screen. If a fit mode expands the tablet beyond the viewport
 * (sx/sy > 1), this region is smaller than the full tablet and the remaining
 * edges are candidates for shortcut bands.
 */
export function visibleTabletRegion(t) {
  const sx = t.sx || 1;
  const sy = t.sy || 1;
  return {
    u0: clamp01((0 - t.ox) / sx),
    u1: clamp01((1 - t.ox) / sx),
    v0: clamp01((0 - t.oy) / sy),
    v1: clamp01((1 - t.oy) / sy),
  };
}

function makeBand(side, u0, v0, u1, v1, widthMm, heightMm) {
  if (u1 - u0 <= 0 || v1 - v0 <= 0) return null;
  if (widthMm < SHORTCUT_BAND_MIN_MM || heightMm < SHORTCUT_BAND_MIN_MM) return null;
  return {
    side,
    u0, v0, u1, v1,
    widthMm,
    heightMm,
    areaMm2: widthMm * heightMm,
    longAxis: side === 'left' || side === 'right' ? 'v' : 'u',
  };
}

/** Measure all qualifying leftover physical edge bands for a transform. */
export function computeShortcutBands(t) {
  const r = visibleTabletRegion(t);
  const w = t.logicalWidthMm || 0;
  const h = t.logicalHeightMm || 0;
  return [
    makeBand('left', 0, 0, r.u0, 1, r.u0 * w, h),
    makeBand('right', r.u1, 0, 1, 1, (1 - r.u1) * w, h),
    makeBand('top', 0, 0, 1, r.v0, w, r.v0 * h),
    makeBand('bottom', 0, r.v1, 1, 1, w, (1 - r.v1) * h),
  ].filter(Boolean);
}

/**
 * Choose the configured band. `auto` picks the largest qualifying leftover
 * physical area, favouring right/bottom on exact ties because those are the
 * most common thumb/finger resting sides.
 */
export function chooseShortcutBand(cfg, t) {
  if (!cfg || !cfg.shortcutsEnabled) return null;
  const bands = computeShortcutBands(t);
  if (!bands.length) return null;
  const preferred = cfg.shortcutBand && cfg.shortcutBand !== 'auto'
    ? bands.find((b) => b.side === cfg.shortcutBand)
    : null;
  if (preferred) return preferred;
  const priority = { right: 0, bottom: 1, left: 2, top: 3 };
  return bands.slice().sort((a, b) => (b.areaMm2 - a.areaMm2) || (priority[a.side] - priority[b.side]))[0];
}

/**
 * Classify a logical normalized tablet point against a band. Returns
 * { side, zone, along, across } or null. Zones are 0=start, 1=mid, 2=end
 * along the band's long axis.
 */
export function classifyShortcutPoint(band, u, v) {
  if (!band) return null;
  if (u < band.u0 || u > band.u1 || v < band.v0 || v > band.v1) return null;
  const fu = (u - band.u0) / Math.max(1e-6, band.u1 - band.u0);
  const fv = (v - band.v0) / Math.max(1e-6, band.v1 - band.v0);
  const along = band.longAxis === 'v' ? clamp01(v) : clamp01(u);
  const across = band.longAxis === 'v' ? clamp01(fu) : clamp01(fv);
  const zone = Math.min(2, Math.max(0, Math.floor(along * 3)));
  return { side: band.side, zone, along, across };
}
