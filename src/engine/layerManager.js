// Layer stack: each layer is a Sprite backed by an RGBA8 RenderTexture.
// Blend modes, opacity, visibility, alpha lock, clipping masks. Structural
// operations are routed through callbacks so the undo system can record them.
import { RenderTexture, Sprite, Container } from 'pixi.js';

export const LAYER_BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'add'];

let layerUid = 1;

export class LayerManager {
  /**
   * @param {object} deps { renderer, layersContainer, width, height }
   */
  constructor({ renderer, layersContainer, width, height }) {
    this.renderer = renderer;
    this.container = layersContainer;
    this.width = width;
    this.height = height;
    this.layers = [];
    this.activeLayerId = null;
    this.onStructureChange = null; // (entry) => void — undo hooks
    this.onStackRender = null;     // called when visual state changed
    this._suspendUndo = false;
  }

  _makeTexture() {
    return RenderTexture.create({
      width: this.width,
      height: this.height,
      resolution: 1,
      antialias: false,
    });
  }

  _emit(entry) {
    if (!this._suspendUndo && this.onStructureChange) this.onStructureChange(entry);
  }

  /** Create a layer object (does not insert). */
  _createLayer(name, index) {
    const texture = this._makeTexture();
    const sprite = new Sprite(texture);
    sprite.eventMode = 'none';
    const layer = {
      id: `layer-${layerUid++}`,
      name,
      texture,
      sprite,
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      alphaLock: false,
      clipping: false,
      dirtySinceSave: true,
    };
    return layer;
  }

  /** Initialize the stack with N blank layers. */
  initBlank(count = 1) {
    for (let i = 0; i < count; i++) {
      const layer = this._createLayer(`Layer ${i + 1}`, i);
      this.layers.push(layer);
      this.container.addChild(layer.sprite);
      this._syncSprite(layer);
    }
    this.activeLayerId = this.layers[0]?.id ?? null;
  }

  get activeLayer() {
    return this.layers.find((l) => l.id === this.activeLayerId) || null;
  }

  getLayer(id) {
    return this.layers.find((l) => l.id === id) || null;
  }

  indexOf(id) {
    return this.layers.findIndex((l) => l.id === id);
  }

  _syncSprite(layer) {
    layer.sprite.visible = layer.visible;
    layer.sprite.alpha = layer.opacity;
    layer.sprite.blendMode = layer.blendMode;
  }

  _syncAll() {
    for (const layer of this.layers) this._syncSprite(layer);
    this._applyClipping();
    if (this.onStackRender) this.onStackRender();
  }

  /**
   * Clipping masks: a layer with clipping=true is masked by the nearest
   * visible non-clipping layer below it. Implemented with alpha-mask sprites
   * (pixi v8 supports texture-backed masks rendered in the same pass).
   */
  _applyClipping() {
    let baseMaskSprite = null;
    for (let i = 0; i < this.layers.length; i++) {
      const layer = this.layers[i];
      if (!layer.clipping) {
        baseMaskSprite = layer.visible ? layer.sprite : null;
        if (layer.sprite.mask) layer.sprite.mask = null;
      } else if (baseMaskSprite) {
        // Mask by the base layer's alpha. The mask uses the same texture;
        // v8 masks render the mask object to decide visible pixels.
        layer.sprite.mask = baseMaskSprite;
      } else {
        layer.sprite.mask = null;
      }
    }
  }

  setActive(id) {
    if (this.getLayer(id)) {
      this.activeLayerId = id;
      if (this.onStackRender) this.onStackRender();
    }
  }

  /** "X copy", then "X copy 2", "X copy 3"… — never collides with a live name. */
  _uniqueCopyName(base) {
    const used = new Set(this.layers.map((l) => l.name));
    const first = `${base} copy`;
    if (!used.has(first)) return first;
    for (let n = 2; ; n++) {
      const candidate = `${base} copy ${n}`;
      if (!used.has(candidate)) return candidate;
    }
  }

  /**
   * Lowest unused "Layer N" — count-based naming collides after deletes and
   * merges (three "Layer 1"s were observed in the wild), so scan live names.
   */
  _nextLayerName() {
    const used = new Set(this.layers.map((l) => l.name));
    for (let n = 1; ; n++) {
      const candidate = `Layer ${n}`;
      if (!used.has(candidate)) return candidate;
    }
  }

  addLayer(name, { recordUndo = true } = {}) {
    const idx = this.activeLayerId ? this.indexOf(this.activeLayerId) + 1 : this.layers.length;
    const layer = this._createLayer(name || this._nextLayerName());
    this.layers.splice(idx, 0, layer);
    this.container.addChildAt(layer.sprite, idx);
    this.activeLayerId = layer.id;
    this._syncAll();
    if (recordUndo) this._emit({ type: 'layer-add', layerId: layer.id, index: idx });
    return layer;
  }

  /** Remove layer object + GPU resources. Caller decides undo semantics. */
  _destroyLayerObject(layer) {
    const idx = this.container.getChildIndex(layer.sprite);
    if (idx >= 0) this.container.removeChild(layer.sprite);
    layer.sprite.destroy();
    layer.texture.destroy(true);
  }

  deleteLayer(id, { recordUndo = true } = {}) {
    if (this.layers.length <= 1) return false; // never delete the last layer
    const idx = this.indexOf(id);
    if (idx < 0) return false;
    const layer = this.layers[idx];
    // Snapshot pixels BEFORE removal so undo can restore content exactly.
    let pixels = null;
    if (recordUndo && this.onStructureChange) {
      pixels = this.readLayerPixels ? this.readLayerPixels(layer) : null;
    }
    this.layers.splice(idx, 1);
    this._destroyLayerObject(layer);
    if (this.activeLayerId === id) {
      this.activeLayerId = this.layers[Math.min(idx, this.layers.length - 1)].id;
    }
    this._syncAll();
    if (recordUndo) {
      this._emit({
        type: 'layer-delete',
        layerId: id,
        index: idx,
        snapshot: serializeLayerMeta(layer),
        pixels,
      });
    }
    return true;
  }

  reorderLayer(id, toIndex, { recordUndo = true } = {}) {
    const from = this.indexOf(id);
    if (from < 0) return false;
    const to = Math.max(0, Math.min(this.layers.length - 1, toIndex));
    if (from === to) return false;
    const [layer] = this.layers.splice(from, 1);
    this.layers.splice(to, 0, layer);
    this.container.removeChild(layer.sprite);
    this.container.addChildAt(layer.sprite, to);
    this._syncAll();
    if (recordUndo) this._emit({ type: 'layer-reorder', layerId: id, from, to });
    return true;
  }

  duplicateLayer(id, { recordUndo = true } = {}) {
    const idx = this.indexOf(id);
    if (idx < 0) return null;
    const src = this.layers[idx];
    const copy = this._createLayer(this._uniqueCopyName(src.name));
    copy.opacity = src.opacity;
    copy.blendMode = src.blendMode;
    copy.visible = src.visible;
    copy.alphaLock = src.alphaLock;
    copy.clipping = src.clipping;
    // GPU copy: duplicate the layer's raw texture, not its composited screen
    // appearance. Use a neutral stamp sprite rather than mutating the live scene
    // sprite: display-list visibility state is cached by Pixi render groups, and
    // compositing opacity/visibility/blend/mask would corrupt the copied pixels.
    const stamp = new Sprite(src.texture);
    stamp.alpha = 1;
    stamp.visible = true;
    stamp.blendMode = 'none';
    const stampContainer = this._stampContainer || (this._stampContainer = new Container());
    stampContainer.removeChildren();
    stampContainer.addChild(stamp);
    this.renderer.render({ container: stampContainer, target: copy.texture, clear: true });
    stampContainer.removeChildren();
    stamp.destroy();
    this.layers.splice(idx + 1, 0, copy);
    this.container.addChildAt(copy.sprite, idx + 1);
    this.activeLayerId = copy.id;
    this._syncAll();
    if (recordUndo) this._emit({ type: 'layer-add', layerId: copy.id, index: idx + 1 });
    return copy;
  }

  /** Merge layer `id` down into the visible layer below it. */
  mergeDown(id, { recordUndo = true } = {}) {
    const idx = this.indexOf(id);
    if (idx <= 0) return false; // nothing below (layers[0] is bottom)
    const top = this.layers[idx];
    const below = this.layers[idx - 1];

    let beforePixels = null;
    let topPixels = null;
    if (recordUndo && this.readLayerPixels) {
      beforePixels = this.readLayerPixels(below);
      topPixels = this.readLayerPixels(top);
    }

    // Composite: draw below first (already in its texture), then stamp top
    // over it honoring top layer blend/opacity. We render top sprite into
    // below's texture with its blend mode applied.
    const prevBlend = top.sprite.blendMode;
    const prevAlpha = top.sprite.alpha;
    top.sprite.blendMode = top.blendMode;
    top.sprite.alpha = top.opacity;
    this.renderer.render({ container: top.sprite, target: below.texture, clear: false });
    top.sprite.blendMode = prevBlend;
    top.sprite.alpha = prevAlpha;

    this.layers.splice(idx, 1);
    this._destroyLayerObject(top);
    below.dirtySinceSave = true;
    if (this.activeLayerId === id) this.activeLayerId = below.id;
    this._syncAll();

    if (recordUndo) {
      this._emit({
        type: 'layer-merge',
        layerId: id,
        intoLayerId: below.id,
        index: idx,
        snapshot: serializeLayerMeta(top),
        pixels: topPixels,
        belowBefore: beforePixels,
      });
    }
    return true;
  }

  clearLayer(id, { recordUndo = true } = {}) {
    const layer = this.getLayer(id);
    if (!layer) return false;
    const rt = layer.texture;
    // Render nothing with clear=true wipes the texture.
    const empty = this._emptyContainer || (this._emptyContainer = new Container());
    this.renderer.render({ container: empty, target: rt, clear: true });
    layer.dirtySinceSave = true;
    if (this.onStackRender) this.onStackRender();
    // Pixel undo for clear is handled by the stroke-level patch system via
    // captureFullLayerPatch() in the undo manager.
    return true;
  }

  setLayerProps(id, props, { recordUndo = true } = {}) {
    const layer = this.getLayer(id);
    if (!layer) return false;
    const before = serializeLayerMeta(layer);
    if (props.name !== undefined) layer.name = String(props.name).slice(0, 64);
    if (props.visible !== undefined) layer.visible = !!props.visible;
    if (props.opacity !== undefined) layer.opacity = Math.max(0, Math.min(1, props.opacity));
    if (props.blendMode !== undefined && LAYER_BLEND_MODES.includes(props.blendMode)) {
      layer.blendMode = props.blendMode;
    }
    if (props.alphaLock !== undefined) layer.alphaLock = !!props.alphaLock;
    if (props.clipping !== undefined) layer.clipping = !!props.clipping;
    this._syncAll();
    if (recordUndo) this._emit({ type: 'layer-props', layerId: id, before, after: serializeLayerMeta(layer) });
    return true;
  }

  /** Restore a previously deleted layer (undo path). */
  insertRestoredLayer(snapshot, index, pixels, writePixels) {
    const layer = this._createLayer(snapshot.name);
    layer.opacity = snapshot.opacity;
    layer.blendMode = snapshot.blendMode;
    layer.visible = snapshot.visible;
    layer.alphaLock = snapshot.alphaLock;
    layer.clipping = snapshot.clipping;
    const idx = Math.max(0, Math.min(this.layers.length, index));
    this.layers.splice(idx, 0, layer);
    this.container.addChildAt(layer.sprite, idx);
    if (pixels && writePixels) writePixels(layer, pixels);
    this._syncAll();
    return layer;
  }

  removeLayerSilent(id) {
    const idx = this.indexOf(id);
    if (idx < 0) return false;
    const layer = this.layers[idx];
    this.layers.splice(idx, 1);
    this._destroyLayerObject(layer);
    if (this.activeLayerId === id && this.layers.length) {
      this.activeLayerId = this.layers[Math.min(idx, this.layers.length - 1)].id;
    }
    this._syncAll();
    return true;
  }

  suspendUndo(fn) {
    this._suspendUndo = true;
    try {
      fn();
    } finally {
      this._suspendUndo = false;
    }
  }

  serializeMeta() {
    return this.layers.map(serializeLayerMeta);
  }
}

export function serializeLayerMeta(layer) {
  return {
    id: layer.id,
    name: layer.name,
    visible: layer.visible,
    opacity: layer.opacity,
    blendMode: layer.blendMode,
    alphaLock: layer.alphaLock,
    clipping: layer.clipping,
  };
}
