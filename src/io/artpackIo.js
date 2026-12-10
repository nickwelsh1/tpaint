// .artpack native project format: a ZIP containing manifest.json plus one
// lossless PNG per layer. fflate is lazy-loaded so it never costs startup.
import { compositeFlat, textureToCanvas, canvasToBlob } from './rasterIo.js';

async function loadFflate() {
  return import('fflate');
}

/**
 * Serialize the current document into an .artpack ZIP blob.
 * encodeLayerPng: async (layer) -> Uint8Array PNG bytes
 */
export async function exportArtpack({ width, height, layers, encodeLayerPng, extra = {} }) {
  const { zipSync, strToU8 } = await loadFflate();
  const manifest = {
    format: 'tpaint-artpack',
    version: 1,
    width,
    height,
    createdAt: new Date().toISOString(),
    layers: layers.map((l, i) => ({
      id: l.id,
      name: l.name,
      visible: l.visible,
      opacity: l.opacity,
      blendMode: l.blendMode,
      alphaLock: l.alphaLock,
      clipping: l.clipping,
      file: `layers/${i}.png`,
    })),
    ...extra,
  };
  const files = {};
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  for (let i = 0; i < layers.length; i++) {
    const png = await encodeLayerPng(layers[i]);
    files[`layers/${i}.png`] = png;
  }
  const zipped = zipSync(files, { level: 6 });
  return new Blob([zipped], { type: 'application/zip' });
}

/**
 * Parse an .artpack ZIP. Returns { manifest, layerPngs: [{meta, bytes}] }.
 */
export async function importArtpack(buffer) {
  const { unzipSync, strFromU8 } = await loadFflate();
  const files = unzipSync(new Uint8Array(buffer));
  const manifestBytes = files['manifest.json'];
  if (!manifestBytes) throw new Error('Not a valid .artpack (missing manifest.json)');
  const manifest = JSON.parse(strFromU8(manifestBytes));
  if (manifest.format !== 'tpaint-artpack') throw new Error('Not a tpaint artpack');
  const layerPngs = [];
  for (const layerMeta of manifest.layers) {
    const bytes = files[layerMeta.file];
    layerPngs.push({ meta: layerMeta, bytes: bytes || null });
  }
  return { manifest, layerPngs };
}

/** Encode a single layer texture to PNG bytes (for artpack + autosave). */
export async function encodeLayerPng(renderer, texture, width, height) {
  const canvas = textureToCanvas(renderer, texture, width, height);
  const blob = await canvasToBlob(canvas, 'image/png');
  return new Uint8Array(await blob.arrayBuffer());
}

/** Decode PNG bytes into canvas pixel data for layer restore/import. */
export async function decodePng(bytes) {
  const blob = bytes instanceof Blob ? bytes : new Blob([bytes], { type: 'image/png' });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return { pixels: img.data, width: img.width, height: img.height };
}
