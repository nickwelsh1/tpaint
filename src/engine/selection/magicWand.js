// Scanline flood-fill + global color-range selection on RGBA8 pixel data.
// Pure JS over typed arrays — unit-testable without a GPU.

/**
 * Scanline flood fill from (sx, sy) over a premultiplied RGBA buffer.
 * Matches pixels whose color distance to the seed is within tolerance.
 * @returns {Uint8Array} mask (1 = selected) sized w*h, or null if out of bounds
 */
export function floodFill(pixels, w, h, sx, sy, tolerance = 32, useAlpha = true) {
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
  const mask = new Uint8Array(w * h);
  const seedIdx = (sy * w + sx) * 4;
  const sr = pixels[seedIdx];
  const sg = pixels[seedIdx + 1];
  const sb = pixels[seedIdx + 2];
  const sa = pixels[seedIdx + 3];
  const tol2 = tolerance * tolerance * 3;

  const matches = (i4) => {
    const dr = pixels[i4] - sr;
    const dg = pixels[i4 + 1] - sg;
    const db = pixels[i4 + 2] - sb;
    let d = dr * dr + dg * dg + db * db;
    if (useAlpha) {
      const da = pixels[i4 + 3] - sa;
      d += da * da;
    }
    return d <= tol2;
  };

  const stackX = [sx];
  const stackY = [sy];
  while (stackX.length) {
    const x = stackX.pop();
    let y = stackY.pop();
    // move to top of span
    while (y >= 0 && !mask[y * w + x] && matches((y * w + x) * 4)) y--;
    y++;
    let spanLeft = false;
    let spanRight = false;
    while (y < h && !mask[y * w + x] && matches((y * w + x) * 4)) {
      mask[y * w + x] = 1;
      if (x > 0) {
        const left = !mask[y * w + x - 1] && matches((y * w + x - 1) * 4);
        if (!spanLeft && left) {
          stackX.push(x - 1);
          stackY.push(y);
          spanLeft = true;
        } else if (spanLeft && !left) {
          spanLeft = false;
        }
      }
      if (x < w - 1) {
        const right = !mask[y * w + x + 1] && matches((y * w + x + 1) * 4);
        if (!spanRight && right) {
          stackX.push(x + 1);
          stackY.push(y);
          spanRight = true;
        } else if (spanRight && !right) {
          spanRight = false;
        }
      }
      y++;
    }
  }
  return mask;
}

/**
 * Global color-range selection: select ALL pixels within tolerance of the
 * seed color regardless of connectivity.
 */
export function colorRange(pixels, w, h, sx, sy, tolerance = 32, useAlpha = true) {
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return null;
  const mask = new Uint8Array(w * h);
  const seedIdx = (sy * w + sx) * 4;
  const sr = pixels[seedIdx];
  const sg = pixels[seedIdx + 1];
  const sb = pixels[seedIdx + 2];
  const sa = pixels[seedIdx + 3];
  const tol2 = tolerance * tolerance * 3;
  for (let i = 0; i < w * h; i++) {
    const i4 = i * 4;
    const dr = pixels[i4] - sr;
    const dg = pixels[i4 + 1] - sg;
    const db = pixels[i4 + 2] - sb;
    let d = dr * dr + dg * dg + db * db;
    if (useAlpha) {
      const da = pixels[i4 + 3] - sa;
      d += da * da;
    }
    if (d <= tol2) mask[i] = 1;
  }
  return mask;
}

/** Invert a mask in place. */
export function invertMask(mask) {
  for (let i = 0; i < mask.length; i++) mask[i] = mask[i] ? 0 : 1;
  return mask;
}

/** Extract a binary mask of non-zero alpha pixels (Select-from-Layer). */
export function alphaToMask(pixels, w, h, threshold = 8) {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    mask[i] = pixels[i * 4 + 3] >= threshold ? 1 : 0;
  }
  return mask;
}
