// Dirty-rectangle math for the undo system. Pure functions, unit-tested.

/** Create an empty (invalid) rect; union/expand make it valid. */
export function emptyRect() {
  return { x: Infinity, y: Infinity, w: 0, h: 0, empty: true };
}

export function isEmpty(r) {
  return r.empty === true || r.w <= 0 || r.h <= 0;
}

/** Expand rect to include point (px, py) padded by `pad` on all sides. */
export function expandToInclude(r, px, py, pad = 0) {
  const x0 = px - pad;
  const y0 = py - pad;
  const x1 = px + pad;
  const y1 = py + pad;
  if (r.empty || r.x === Infinity) {
    r.x = x0;
    r.y = y0;
    r.w = x1 - x0;
    r.h = y1 - y0;
    r.empty = false;
    return r;
  }
  const rx1 = r.x + r.w;
  const ry1 = r.y + r.h;
  const nx = Math.min(r.x, x0);
  const ny = Math.min(r.y, y0);
  r.w = Math.max(rx1, x1) - nx;
  r.h = Math.max(ry1, y1) - ny;
  r.x = nx;
  r.y = ny;
  return r;
}

/** Clamp rect into [0,0,width,height]; result is integer-aligned and may become empty. */
export function clampRect(r, width, height) {
  if (isEmpty(r)) return { x: 0, y: 0, w: 0, h: 0, empty: true };
  let x0 = Math.max(0, Math.floor(r.x));
  let y0 = Math.max(0, Math.floor(r.y));
  let x1 = Math.min(width, Math.ceil(r.x + r.w));
  let y1 = Math.min(height, Math.ceil(r.y + r.h));
  if (x1 <= x0 || y1 <= y0) return { x: 0, y: 0, w: 0, h: 0, empty: true };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, empty: false };
}

export function unionRect(a, b) {
  if (isEmpty(a)) return { ...b };
  if (isEmpty(b)) return { ...a };
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, empty: false };
}

/** Byte size of an RGBA8 patch. */
export function rectByteSize(r) {
  if (isEmpty(r)) return 0;
  return r.w * r.h * 4;
}
