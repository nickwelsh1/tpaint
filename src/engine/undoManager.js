// Memory-safe dirty-rect undo/redo.
//
// Pixel patches: because the wet/dry architecture only mutates a layer's dry
// texture at bake time (pointerup), the before-image of the stroke's final
// dirty rect can be captured immediately before the bake, and the after-image
// immediately after — both in one pointerup handler.
//
// Restoration: the patch bytes are uploaded to a BufferImageSource (raw
// typed-array upload = byte-exact, browsers never premultiply typed arrays)
// and drawn back with blendMode 'none' (blending disabled = exact overwrite).
import { Sprite, Texture, BufferImageSource, Container } from 'pixi.js';
import { emptyRect, expandToInclude, clampRect, isEmpty, rectByteSize } from './dirtyRect.js';

export class UndoManager {
  /**
   * @param {object} deps { renderer, layerManager, maxSteps }
   */
  constructor({ renderer, layerManager, maxSteps = 10 }) {
    this.renderer = renderer;
    this.layerManager = layerManager;
    this.maxSteps = maxSteps;
    this.undoStack = [];
    this.redoStack = [];
    this._strokeRect = null;
    this._pendingStroke = null;
    this._patchContainer = new Container();
    this.onChange = null; // (canUndo, canRedo) => void

    // Structural layer ops are routed here by LayerManager.
    layerManager.onStructureChange = (entry) => this.recordStructure(entry);
    layerManager.readLayerPixels = (layer) => this.readFullLayer(layer);
    layerManager.writeLayerPixels = (layer, pixels) => this.writeFullLayer(layer, pixels);
  }

  setMaxSteps(n) {
    this.maxSteps = Math.max(1, Math.min(50, n | 0));
    while (this.undoStack.length > this.maxSteps) this.undoStack.shift();
    this._notify();
  }

  _notify() {
    if (this.onChange) this.onChange(this.undoStack.length > 0, this.redoStack.length > 0);
  }

  // ---------------------------------------------------------------- strokes

  beginStroke() {
    this._strokeRect = emptyRect();
    this._pendingStroke = null;
  }

  expandDirty(x, y, radius) {
    if (!this._strokeRect) return;
    expandToInclude(this._strokeRect, x, y, radius);
  }

  /**
   * Capture before/after patches around a bake. Call BEFORE baking with
   * phase='before' and after with phase='after'. Rect is clamped to canvas.
   */
  captureStrokePatch(layer, phase) {
    if (!this._strokeRect) return;
    const rect = clampRect(this._strokeRect, this.layerManager.width, this.layerManager.height);
    if (isEmpty(rect)) {
      this._strokeRect = null;
      return;
    }
    if (phase === 'before') {
      this._pendingStroke = {
        type: 'pixel-patch',
        layerId: layer.id,
        rect,
        beforePixels: this.readPatch(layer.texture, rect),
        afterPixels: null,
      };
    } else if (phase === 'after' && this._pendingStroke) {
      this._pendingStroke.afterPixels = this.readPatch(layer.texture, rect);
      this._push(this._pendingStroke);
      this._pendingStroke = null;
      this._strokeRect = null;
    }
  }

  /** Cancel in-progress stroke capture (e.g. zero-size stroke). */
  endStrokeCapture() {
    // If the stroke never produced a dirty rect, drop everything.
    if (this._pendingStroke && !this._pendingStroke.afterPixels) {
      this._pendingStroke = null;
    }
    this._strokeRect = null;
  }

  // ------------------------------------------------------------ structural

  recordStructure(entry) {
    this._push(entry);
  }

  _push(entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxSteps) {
      const evicted = this.undoStack.shift();
      releaseEntry(evicted);
    }
    // Any new action invalidates the redo future.
    for (const e of this.redoStack) releaseEntry(e);
    this.redoStack.length = 0;
    this._notify();
  }

  // ------------------------------------------------------------ GL io paths

  /** Read rect pixels out of a RenderTexture (GL framebuffer space). */
  readPatch(texture, rect) {
    const gl = this.renderer.gl;
    const pixels = new Uint8Array(rect.w * rect.h * 4);
    const renderTarget = this.renderer.renderTarget.getRenderTarget(texture);
    const glTarget = this.renderer.renderTarget.getGpuRenderTarget(renderTarget);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glTarget.resolveTargetFramebuffer);
    gl.readPixels(rect.x, rect.y, rect.w, rect.h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return pixels;
  }

  readFullLayer(layer) {
    return this.readPatch(layer.texture, { x: 0, y: 0, w: this.layerManager.width, h: this.layerManager.height });
  }

  /** Byte-exact write of a patch back into the layer texture. */
  writePatch(layer, rect, pixels) {
    const source = new BufferImageSource({
      resource: pixels,
      width: rect.w,
      height: rect.h,
      alphaMode: 'premultiplied-alpha',
    });
    const tex = new Texture({ source });
    const sprite = new Sprite(tex);
    sprite.position.set(rect.x, rect.y);
    sprite.blendMode = 'none';
    sprite.eventMode = 'none';
    this._patchContainer.removeChildren();
    this._patchContainer.addChild(sprite);
    this.renderer.render({ container: this._patchContainer, target: layer.texture, clear: false });
    this._patchContainer.removeChildren();
    sprite.destroy();
    tex.destroy(true);
  }

  writeFullLayer(layer, pixels) {
    this.writePatch(layer, { x: 0, y: 0, w: this.layerManager.width, h: this.layerManager.height }, pixels);
    layer.dirtySinceSave = true;
  }

  // -------------------------------------------------------------- undo/redo

  undo() {
    const entry = this.undoStack.pop();
    if (!entry) return false;
    const inverse = this._applyInverse(entry);
    this.redoStack.push(inverse);
    this._notify();
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    const forward = this._applyForward(entry);
    this.undoStack.push(forward);
    if (this.undoStack.length > this.maxSteps) {
      releaseEntry(this.undoStack.shift());
    }
    this._notify();
    return true;
  }

  /** Apply the undo-direction of an entry; returns the redo entry. */
  _applyInverse(entry) {
    const lm = this.layerManager;
    switch (entry.type) {
      case 'pixel-patch': {
        const layer = lm.getLayer(entry.layerId);
        if (!layer) return entry;
        this.writePatch(layer, entry.rect, entry.beforePixels);
        layer.dirtySinceSave = true;
        return entry;
      }
      case 'layer-add': {
        // undo add = delete silently; redo will re-insert
        const idx = lm.indexOf(entry.layerId);
        const layer = lm.getLayer(entry.layerId);
        let pixels = null;
        if (layer) pixels = this.readFullLayer(layer);
        lm.suspendUndo(() => lm.removeLayerSilent(entry.layerId));
        return { type: 'layer-add-inverse', layerId: entry.layerId, index: idx, pixels };
      }
      case 'layer-delete': {
        // undo delete = restore layer with content
        const layer = lm.insertRestoredLayer(entry.snapshot, entry.index, entry.pixels, (l, p) => this.writeFullLayer(l, p));
        // remap: restored object has a fresh id; keep continuity by adopting original id
        layer.id = entry.layerId;
        lm.activeLayerId = entry.layerId;
        return { type: 'layer-delete-inverse', layerId: entry.layerId };
      }
      case 'layer-reorder': {
        lm.suspendUndo(() => lm.reorderLayer(entry.layerId, entry.from, { recordUndo: false }));
        return { ...entry, from: entry.to, to: entry.from };
      }
      case 'layer-props': {
        lm.suspendUndo(() => lm.setLayerProps(entry.layerId, entry.before, { recordUndo: false }));
        return { ...entry, before: entry.after, after: entry.before };
      }
      case 'layer-merge': {
        // undo merge: restore top layer, restore below's before pixels
        const top = lm.insertRestoredLayer(entry.snapshot, entry.index, entry.pixels, (l, p) => this.writeFullLayer(l, p));
        top.id = entry.layerId;
        const below = lm.getLayer(entry.intoLayerId);
        if (below && entry.belowBefore) this.writeFullLayer(below, entry.belowBefore);
        lm.activeLayerId = entry.layerId;
        return { type: 'layer-merge-inverse', layerId: entry.layerId, intoLayerId: entry.intoLayerId };
      }
      default:
        return entry;
    }
  }

  /** Apply the redo-direction (forward) of an entry; returns the undo entry. */
  _applyForward(entry) {
    const lm = this.layerManager;
    switch (entry.type) {
      case 'pixel-patch': {
        const layer = lm.getLayer(entry.layerId);
        if (!layer) return entry;
        this.writePatch(layer, entry.rect, entry.afterPixels);
        layer.dirtySinceSave = true;
        return entry;
      }
      case 'layer-add-inverse': {
        // redo of an add = re-insert the layer with its captured pixels
        // We don't have the original meta beyond id/index; recreate minimal.
        const layer = lm.insertRestoredLayer(
          { name: 'Layer', visible: true, opacity: 1, blendMode: 'normal', alphaLock: false, clipping: false },
          entry.index,
          entry.pixels,
          (l, p) => this.writeFullLayer(l, p),
        );
        layer.id = entry.layerId;
        lm.activeLayerId = entry.layerId;
        return { type: 'layer-add', layerId: entry.layerId, index: entry.index };
      }
      case 'layer-delete-inverse': {
        lm.suspendUndo(() => lm.removeLayerSilent(entry.layerId));
        return { type: 'layer-delete', layerId: entry.layerId, index: 0, snapshot: null, pixels: null, noRestore: true };
      }
      case 'layer-reorder':
      case 'layer-props': {
        // These entries store swapped from/to or before/after; applying
        // inverse logic again moves them forward.
        return this._applyInverse(entry);
      }
      case 'layer-merge-inverse': {
        // redo merge: re-merge the restored top layer down
        lm.suspendUndo(() => lm.mergeDown(entry.layerId, { recordUndo: false }));
        return { type: 'layer-merge', layerId: entry.layerId, intoLayerId: entry.intoLayerId, index: 0, snapshot: null, pixels: null, belowBefore: null, noRestore: true };
      }
      case 'layer-add':
      case 'layer-delete':
      case 'layer-merge':
        // Forward application of original entries only happens if they were
        // pushed by _applyInverse without conversion; treat as no-op safe.
        return entry;
      default:
        return entry;
    }
  }

  clear() {
    for (const e of this.undoStack) releaseEntry(e);
    for (const e of this.redoStack) releaseEntry(e);
    this.undoStack.length = 0;
    this.redoStack.length = 0;
    this._notify();
  }

  /** Estimate bytes held by undo buffers (for settings UI). */
  estimateMemoryBytes() {
    let total = 0;
    for (const stack of [this.undoStack, this.redoStack]) {
      for (const e of stack) {
        if (e.type === 'pixel-patch') {
          total += rectByteSize(e.rect) * (e.beforePixels && e.afterPixels ? 2 : 1);
        } else if (e.pixels) {
          total += e.pixels.byteLength;
        }
        if (e.belowBefore) total += e.belowBefore.byteLength;
      }
    }
    return total;
  }
}

function releaseEntry(entry) {
  if (!entry) return;
  if (entry.beforePixels) entry.beforePixels = null;
  if (entry.afterPixels) entry.afterPixels = null;
  if (entry.pixels) entry.pixels = null;
  if (entry.belowBefore) entry.belowBefore = null;
}
