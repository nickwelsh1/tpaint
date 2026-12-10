// Raster flatten + export/import. Composite the visible layer stack into a
// scratch texture and read it out as PNG/JPEG/WebP.
import { Container, Sprite, RenderTexture } from 'pixi.js';

/**
 * Composite visible layers into a flat texture, honoring blend modes +
 * opacity. Returns the scratch RenderTexture (caller must not keep it).
 */
export function compositeFlat(renderer, layerManager, width, height) {
  const flat = RenderTexture.create({ width, height, resolution: 1, antialias: false });
  const container = new Container();
  // Fill with opaque white for JPEG-style export correctness? No — keep
  // transparency; JPEG export composites over white separately.
  const sprites = [];
  for (const layer of layerManager.layers) {
    if (!layer.visible) continue;
    const s = new Sprite(layer.texture);
    s.alpha = layer.opacity;
    s.blendMode = layer.blendMode;
    s.eventMode = 'none';
    container.addChild(s);
    sprites.push(s);
  }
  renderer.render({ container, target: flat, clear: true });
  for (const s of sprites) s.destroy();
  container.destroy();
  return flat;
}

/** Extract a RenderTexture to a canvas element (RGBA8). */
export function textureToCanvas(renderer, texture, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const gl = renderer.gl;
  const pixels = new Uint8Array(width * height * 4);
  const renderTarget = renderer.renderTarget.getRenderTarget(texture);
  const glTarget = renderer.renderTarget.getGpuRenderTarget(renderTarget);
  gl.bindFramebuffer(gl.FRAMEBUFFER, glTarget.resolveTargetFramebuffer);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  // PixiJS renders into RenderTextures with a Y-flipped projection, so
  // framebuffer memory row 0 is already the scene's top row (the same
  // convention Pixi's own extract uses: flipY=false for render textures).
  // Copy rows verbatim; only un-premultiply for canvas compositing.
  const img = ctx.createImageData(width, height);
  img.data.set(pixels);
  unpremultiply(img.data);
  ctx.putImageData(img, 0, 0);
  return canvas;
}

export function unpremultiply(data) {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 0 || a === 255) continue;
    const f = 255 / a;
    data[i] = Math.min(255, Math.round(data[i] * f));
    data[i + 1] = Math.min(255, Math.round(data[i + 1] * f));
    data[i + 2] = Math.min(255, Math.round(data[i + 2] * f));
  }
}

export function canvasToBlob(canvas, type = 'image/png', quality) {
  return new Promise((resolve) => {
    if (canvas.convertToBlob) {
      canvas.convertToBlob({ type, quality }).then(resolve);
    } else {
      canvas.toBlob(resolve, type, quality);
    }
  });
}

/**
 * Export the flattened artwork. type: 'png' | 'jpeg' | 'webp'.
 * Returns a Blob.
 */
export async function exportRaster(renderer, layerManager, width, height, type = 'png', quality = 0.92) {
  const flat = compositeFlat(renderer, layerManager, width, height);
  const canvas = textureToCanvas(renderer, flat, width, height);
  flat.destroy(true);

  if (type === 'jpeg') {
    // JPEG has no alpha: composite over white.
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(canvas, 0, 0);
    return canvasToBlob(out, 'image/jpeg', quality);
  }
  return canvasToBlob(canvas, type === 'webp' ? 'image/webp' : 'image/png', quality);
}

/** Produce a small JPEG/PNG thumbnail blob of the artwork. */
export async function exportThumbnail(renderer, layerManager, width, height, maxSize = 256) {
  const flat = compositeFlat(renderer, layerManager, width, height);
  const canvas = textureToCanvas(renderer, flat, width, height);
  flat.destroy(true);
  const scale = Math.min(1, maxSize / Math.max(width, height));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(width * scale));
  out.height = Math.max(1, Math.round(height * scale));
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#20242e';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return canvasToBlob(out, 'image/png');
}

/** Load an image file into pixel data + dimensions for layer import. */
export async function loadImageFile(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, 0, 0);
  const img = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  bitmap.close();
  return { pixels: img.data, width: img.width, height: img.height };
}

/** Trigger a browser download for a blob. */
export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
