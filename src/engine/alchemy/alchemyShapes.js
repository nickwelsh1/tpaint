// Alchemy-style generative stroke engines. Each generator consumes raw
// canvas-space stroke samples and writes geometry into a shared mesh batch
// that renders into the wet texture.
import earcut from 'earcut';
import { symmetricCopies } from './symmetry.js';

/**
 * Ribbon / Speed-Width: triangle strip whose half-width scales inversely
 * with pointer velocity. Returns positions array (x,y pairs) for meshing.
 */
export function buildRibbonStrip(points, baseWidth, out = []) {
  out.length = 0;
  const n = points.length;
  if (n < 2) return out;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    let dx = next.x - prev.x;
    let dy = next.y - prev.y;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    // perpendicular
    const nx = -dy;
    const ny = dx;
    const speed = p.speed ?? 0.5;
    const half = Math.max(0.75, baseWidth * 0.5 / (0.25 + speed * 2.5));
    out.push(p.x + nx * half, p.y + ny * half, p.x - nx * half, p.y - ny * half);
  }
  return out;
}

/** Triangulate a ribbon strip (pairs of verts) into indices. */
export function ribbonIndices(pointCount) {
  const idx = [];
  for (let i = 0; i < pointCount - 1; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  return idx;
}

/**
 * Auto-Fill Lasso: simplify path then triangulate the closed hull with
 * earcut. Returns { vertices: Float32Array-ish flat xy, indices } or null.
 */
export function triangulateLasso(points, minDist = 6) {
  if (!points || points.length < 3) return null;
  const simplified = simplifyPath(points, minDist);
  if (simplified.length < 3) return null;
  const flat = [];
  for (const p of simplified) flat.push(p.x, p.y);
  const indices = earcut(flat);
  if (!indices || indices.length < 3) return null;
  return { vertices: flat, indices };
}

/** Ramer-Douglas-Peucker-lite: drop points closer than minDist to previous. */
export function simplifyPath(points, minDist) {
  const out = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const last = out[out.length - 1];
    if (Math.hypot(points[i].x - last.x, points[i].y - last.y) >= minDist) {
      out.push(points[i]);
    }
  }
  return out;
}

/**
 * Scatter primitives: randomized polygons/arcs/splatter along the stroke.
 * Returns array of shape descriptors the renderer tessellates into a mesh.
 */
export function scatterShapes(points, { amount = 5, shape = 'polygon', rng = Math.random }) {
  const out = [];
  for (const p of points) {
    for (let i = 0; i < amount; i++) {
      const spread = 14 + (p.pressure ?? 0.5) * 30;
      const cx = p.x + (rng() - 0.5) * spread * 2;
      const cy = p.y + (rng() - 0.5) * spread * 2;
      const size = (2 + rng() * 9) * (0.5 + (p.pressure ?? 0.5));
      if (shape === 'arc') {
        out.push({ kind: 'arc', x: cx, y: cy, r: size, a0: rng() * Math.PI * 2, a1: rng() * Math.PI * 2 });
      } else if (shape === 'splatter') {
        out.push({ kind: 'dot', x: cx, y: cy, r: size * 0.5 });
      } else {
        const sides = 3 + Math.floor(rng() * 4);
        out.push({ kind: 'polygon', x: cx, y: cy, r: size, sides, rot: rng() * Math.PI * 2 });
      }
    }
  }
  return out;
}

/** Tessellate scatter shapes into a flat vertex/index mesh (canvas space). */
export function tessellateScatter(shapes) {
  const verts = [];
  const indices = [];
  for (const s of shapes) {
    if (s.kind === 'polygon') {
      const base = verts.length / 2;
      verts.push(s.x, s.y);
      for (let i = 0; i < s.sides; i++) {
        const ang = s.rot + (i / s.sides) * Math.PI * 2;
        verts.push(s.x + Math.cos(ang) * s.r, s.y + Math.sin(ang) * s.r);
      }
      for (let i = 0; i < s.sides; i++) {
        indices.push(base, base + 1 + i, base + 1 + ((i + 1) % s.sides));
      }
    } else if (s.kind === 'dot') {
      const base = verts.length / 2;
      const seg = 8;
      verts.push(s.x, s.y);
      for (let i = 0; i < seg; i++) {
        const ang = (i / seg) * Math.PI * 2;
        verts.push(s.x + Math.cos(ang) * s.r, s.y + Math.sin(ang) * s.r);
      }
      for (let i = 0; i < seg; i++) {
        indices.push(base, base + 1 + i, base + 1 + ((i + 1) % seg));
      }
    }
    // arcs are stroked as thin quad strips; skipped in fill mesh for now
  }
  return { vertices: verts, indices };
}

/** Expand a point list through symmetry into per-copy point lists. */
export function mirrorPoints(sym, canvasSize, points) {
  if (!sym || !sym.enabled) return [points];
  // Transform every point per copy index. copyCount copies of point list.
  const first = symmetricCopies(sym, canvasSize, points[0].x, points[0].y);
  const count = first.length;
  const lists = Array.from({ length: count }, () => []);
  for (const p of points) {
    const copies = symmetricCopies(sym, canvasSize, p.x, p.y);
    for (let i = 0; i < count; i++) {
      lists[i].push({ x: copies[i].x, y: copies[i].y, speed: p.speed, pressure: p.pressure });
    }
  }
  return lists;
}
