// PSD export via ag-psd — lazy-loaded so the 200KB+ module never touches
// the startup critical path.
import { compositeFlat, textureToCanvas } from './rasterIo.js';

const BLEND_MODE_MAP = {
  normal: 'normal',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  add: 'linearDodge',
};

/**
 * Export layer stack to a PSD blob.
 * getLayerCanvas: (layer) -> HTMLCanvasElement with unpremultiplied pixels
 */
export async function exportPsd({ width, height, layers, getLayerCanvas }) {
  const { writePsd, initializeCanvas } = await import('ag-psd');

  initializeCanvas((w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  });

  // ag-psd expects layers bottom-to-top in the children array order matching
  // psd spec: first element = top-most in most implementations; ag-psd uses
  // array order as layer order bottom-last. We reverse to be safe: index 0
  // in ag-psd is the TOP layer.
  const psdLayers = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i];
    if (!layer.visible) continue;
    const canvas = getLayerCanvas(layer);
    psdLayers.push({
      name: layer.name,
      canvas,
      opacity: layer.opacity,
      blendMode: BLEND_MODE_MAP[layer.blendMode] || 'normal',
      hidden: !layer.visible,
    });
  }

  const psd = {
    width,
    height,
    layers: psdLayers,
  };
  const buffer = writePsd(psd);
  return new Blob([buffer], { type: 'image/vnd.adobe.photoshop' });
}
