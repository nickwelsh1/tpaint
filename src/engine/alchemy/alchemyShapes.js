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
    } else if (s.kind === 'arc') {
      // Ring-sector tessellation: quads between inner and outer radius along
      // the span — solid fills have no stroke concept, so arcs bake as thin
      // ring segments.
      const base = verts.length / 2;
      let a0 = s.a0;
      let a1 = s.a1;
      if (a1 < a0) [a0, a1] = [a1, a0];
      const span = Math.max(0.3, a1 - a0);
      const seg = Math.max(4, Math.min(24, Math.ceil(span / 0.35)));
      const inner = s.r * 0.55;
      for (let i = 0; i <= seg; i++) {
        const ang = a0 + (i / seg) * span;
        verts.push(s.x + Math.cos(ang) * inner, s.y + Math.sin(ang) * inner);
        verts.push(s.x + Math.cos(ang) * s.r, s.y + Math.sin(ang) * s.r);
      }
      for (let i = 0; i < seg; i++) {
        const b = base + i * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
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

/**
 * X Shapes: port of Alchemy's XShapes module. The stroke polyline does not
 * follow the cursor — each new point jumps perpendicular to the cursor's
 * motion by a distance scaled with cursor speed (and growing with stroke
 * length), so consecutive long slashes cross over each other forming the
 * signature X lattice. Tessellated here as thin ribbon quads.
 * Returns { vertices, indices } or null.
 */
export function xshapeStrips(points, reach = 22, lineWidth = 2) {
  if (!points || points.length < 3) return null;
  const pts = simplifyPath(points, 3);
  const n = pts.length;
  if (n < 3) return null;

  // Build the zigzag polyline.
  const zig = [{ x: pts[0].x, y: pts[0].y }];
  let speedSum = 0;
  let speedCount = 0;
  const maxSegments = 780; // mesh budget guard (4 verts per segment)
  for (let i = 1; i < n && zig.length < maxSegments + 1; i++) {
    const cur = pts[i];
    const prev = pts[i - 1];
    const speed = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    speedSum += speed;
    speedCount++;
    if (speedCount > 8) {
      speedSum -= speed / 8; // crude rolling decay — keeps the window roughly 8 samples
      speedCount = 8;
    }
    const avg = speedCount ? speedSum / speedCount : speed;
    const dist = (i * 0.01 + avg / 2) * reach;
    if (dist < 2) {
      zig.push({ x: prev.x, y: prev.y });
      continue;
    }
    const angle = Math.atan2(prev.y - cur.y, prev.x - cur.x) - Math.PI / 2;
    zig.push({
      x: prev.x + dist * Math.cos(angle),
      y: prev.y + dist * Math.sin(angle),
    });
  }
  if (zig.length < 2) return null;

  // Tessellate each zigzag segment into a thin ribbon quad.
  const half = Math.max(0.75, lineWidth * 0.5);
  const verts = [];
  const indices = [];
  for (let i = 0; i < zig.length - 1; i++) {
    const a = zig[i];
    const b = zig[i + 1];
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    dx /= len;
    dy /= len;
    const nx = -dy * half;
    const ny = dx * half;
    const base = verts.length / 2;
    verts.push(
      a.x + nx, a.y + ny,
      a.x - nx, a.y - ny,
      b.x + nx, b.y + ny,
      b.x - nx, b.y - ny,
    );
    indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
  }
  if (!indices.length) return null;
  return { vertices: verts, indices };
}

/**
 * Displace: coherent low-frequency noise offset applied to stroke samples
 * before geometry generation. White per-sample noise cancels out on dense
 * strokes (reads as slight fuzz), so this uses a sum of sinusoids with
 * stroke-seeded phases — the whole shape warps and wanders organically.
 * Deterministic on (index, seed) so the shape does not shimmer frame-to-frame
 * while drawing. amount 0..1 (max ~40px per axis), seed varies per stroke.
 */
export function displacePoints(points, amount, seed = 0) {
  if (!amount || amount <= 0) return points;
  const mag = amount * 40;
  const s = seed * 7.13 + 1.7;
  const p1 = Math.sin(s * 12.9898) * 43758.5453;
  const p2 = Math.sin(s * 39.3468) * 24634.6345;
  const p3 = Math.sin(s * 78.2330) * 13579.2468;
  const ph1 = (p1 - Math.floor(p1)) * Math.PI * 2;
  const ph2 = (p2 - Math.floor(p2)) * Math.PI * 2;
  const ph3 = (p3 - Math.floor(p3)) * Math.PI * 2;
  const out = new Array(points.length);
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const nx = Math.sin(i * 0.11 + ph1) * 0.65 + Math.sin(i * 0.031 + ph2) * 0.35;
    const ny = Math.sin(i * 0.13 + ph3) * 0.65 + Math.sin(i * 0.023 + ph1) * 0.35;
    out[i] = { ...p, x: p.x + nx * mag, y: p.y + ny * mag };
  }
  return out;
}
