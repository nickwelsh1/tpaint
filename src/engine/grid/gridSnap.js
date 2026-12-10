// Grid coordinate snapping. Pure functions, unit-tested.

/**
 * Snap a canvas-space point to the nearest grid intersection.
 * @param {object} grid { type: 'square'|'iso'|'perspective', spacing, perspective }
 * @param {number} x @param {number} y canvas px
 * @param {object} canvasSize { width, height }
 */
export function snapToGrid(grid, x, y, canvasSize) {
  if (!grid || !grid.snap) return { x, y };
  const s = Math.max(4, grid.spacing || 64);
  switch (grid.type) {
    case 'iso':
      return snapIso(x, y, s);
    case 'perspective':
      return snapPerspective(grid, x, y, canvasSize);
    case 'square':
    default:
      return {
        x: Math.round(x / s) * s,
        y: Math.round(y / s) * s,
      };
  }
}

/** Isometric grid: rows offset by half spacing, vertical step = spacing * sin(60°). */
export function snapIso(x, y, s) {
  const rowH = s * Math.sin(Math.PI / 3);
  const row = Math.round(y / rowH);
  const offset = (row % 2 + 2) % 2 === 1 ? s / 2 : 0;
  const nx = Math.round((x - offset) / s) * s + offset;
  return { x: nx, y: row * rowH };
}

/**
 * Perspective snap: quantize to rays emanating from the vanishing point(s).
 * Points snap along radial lines at fixed angular spacing plus quantized
 * distance rings. This is a guide snap, not true projective geometry — it
 * keeps strokes aligned to perspective rays, which is what painters want.
 */
export function snapPerspective(grid, x, y, canvasSize) {
  const p = grid.perspective || { vp1x: 0.5, vp1y: 0.5, vp2x: 0.5, vp2y: 0.5, twoPoint: false };
  const vpx = p.vp1x * canvasSize.width;
  const vpy = p.vp1y * canvasSize.height;
  const dx = x - vpx;
  const dy = y - vpy;
  const r = Math.hypot(dx, dy);
  if (r < 1e-3) return { x: vpx, y: vpy };
  const ang = Math.atan2(dy, dx);
  const sectors = 24;
  const snappedAng = Math.round((ang / (Math.PI * 2)) * sectors) * (Math.PI * 2 / sectors);
  const ring = Math.max(8, (grid.spacing || 64));
  const snappedR = Math.max(ring * 0.5, Math.round(r / ring) * ring);
  return {
    x: vpx + Math.cos(snappedAng) * snappedR,
    y: vpy + Math.sin(snappedAng) * snappedR,
  };
}
