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
import { serializeLayerMeta } from './layerManager.js';

const MIB = 1024 * 1024;

/**
 * Pick a conservative undo byte budget from device memory. Browsers only
 * expose deviceMemory in whole/rounded GB (and iOS omits it), so unknown
 * devices use the 4GB-class budget. Full-canvas 2048² strokes cost ~32MB
 * each including before+after pixels.
 */
export function undoMemoryBudgetBytes(deviceMemoryGB = 4) {
  const gb = Number.isFinite(deviceMemoryGB) && deviceMemoryGB > 0 ? deviceMemoryGB : 4;
  return Math.min(200 * MIB, Math.max(96 * MIB, Math.round(gb * 40 * MIB)));
}

/** Estimate pixel bytes owned by one undo/redo entry. */
export function estimateUndoEntryBytes(entry) {
  if (!entry) return 0;
  let total = 0;
  if (entry.type === 'pixel-patch') {
    total += rectByteSize(entry.rect) * (entry.beforePixels && entry.afterPixels ? 2 : 1);
  }
  if (entry.pixels) total += entry.pixels.byteLength;
  if (entry.belowBefore) total += entry.belowBefore.byteLength;
  return total;
}

export class UndoManager {
  /**
   * @param {object} deps { renderer, layerManager, maxSteps, maxBytes }
   */
  constructor({ renderer, layerManager, maxSteps = 10, maxBytes = undoMemoryBudgetBytes(4) }) {
    this.renderer = renderer;
    this.layerManager = layerManager;
    this.maxSteps = maxSteps;
    this.maxBytes = Math.max(1, maxBytes | 0);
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
    while (this.undoStack.length > this.maxSteps) {
      releaseEntry(this.undoStack.shift());
    }
    this._enforceMemoryBudget();
    this._notify();
  }

  setMaxBytes(n) {
    this.maxBytes = Math.max(1, n | 0);
    this._enforceMemoryBudget();
    this._notify();
  }

  /**
   * Evict oldest history when pixel payloads exceed the byte budget. Undo
   * entries are sacrificed first; redo entries are only evicted once no undo
   * entries remain. This is independent of the user-facing stroke-count cap.
   */
  _enforceMemoryBudget() {
    let total = this.estimateMemoryBytes();
    while (total > this.maxBytes && (this.undoStack.length || this.redoStack.length)) {
      let evicted = null;
      if (this.undoStack.length) evicted = this.undoStack.shift();
      else evicted = this.redoStack.shift();
      total -= estimateUndoEntryBytes(evicted);
      releaseEntry(evicted);
    }
  }

  _notify(info = null) {
    if (this.onChange) this.onChange(this.undoStack.length > 0, this.redoStack.length > 0, info);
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
   * Smearing strokes mutate the layer mid-stroke, so they pass a backup
   * texture snapshot taken at stroke begin as `sourceOverride` — reading the
   * live texture would capture already-smeared bytes.
   */
  captureStrokePatch(layer, phase, sourceOverride = null) {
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
        beforePixels: this.readPatch(sourceOverride || layer.texture, rect),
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
    entry._t = performance.now();
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && this._tryCoalesce(top, entry)) {
      this._notify();
      return;
    }
    this._push(entry);
  }

  /**
   * Continuous adjustments (opacity slider drags, layer reorder drags) fire
   * one structural op per pointermove — without coalescing a single drag
   * fills the entire undo stack and wipes real history. Merging keeps the
   * FIRST before-state and the latest after-state within a time window, so
   * one undo step reverts the whole gesture. Only continuous-valued ops are
   * eligible; discrete toggles (visibility etc.) must never coalesce because
   * an even number of rapid toggles would collapse into a no-op entry.
   */
  _tryCoalesce(top, entry) {
    if (entry._t - (top._t || 0) > 1000) return false;
    if (top.type !== entry.type || top.layerId !== entry.layerId) return false;
    if (entry.type === 'layer-props') {
      const changed = changedMetaKeys(entry.before, entry.after);
      if (changed.length !== 1 || changed[0] !== 'opacity') return false;
      const topChanged = changedMetaKeys(top.before, top.after);
      if (topChanged.length !== 1 || topChanged[0] !== 'opacity') return false;
      top.after = entry.after;
      top._t = entry._t;
      return true;
    }
    if (entry.type === 'layer-reorder') {
      top.to = entry.to;
      top._t = entry._t;
      return true;
    }
    return false;
  }

  _push(entry) {
    // Any new action invalidates the redo future. Clear it before enforcing
    // the byte budget so stale redo payloads never evict useful new history.
    for (const e of this.redoStack) releaseEntry(e);
    this.redoStack.length = 0;
    this.undoStack.push(entry);
    if (this.undoStack.length > this.maxSteps) {
      const evicted = this.undoStack.shift();
      releaseEntry(evicted);
    }
    this._enforceMemoryBudget();
    this._notify({ entry });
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
    this._enforceMemoryBudget();
    this._notify({ entry: inverse, direction: 'undo' });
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
    this._enforceMemoryBudget();
    this._notify({ entry: forward, direction: 'redo' });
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
        // undo add = delete silently; redo will re-insert. Capture pixels AND
        // full meta from the live layer so redo restores exactly what existed
        // (an added layer may have been renamed / re-tinted before undo).
        const idx = lm.indexOf(entry.layerId);
        const layer = lm.getLayer(entry.layerId);
        let pixels = null;
        let snapshot = null;
        if (layer) {
          pixels = this.readFullLayer(layer);
          snapshot = serializeLayerMeta(layer);
        }
        lm.suspendUndo(() => lm.removeLayerSilent(entry.layerId));
        return { type: 'layer-add-inverse', layerId: entry.layerId, index: idx, pixels, snapshot };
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
        // redo of an add = re-insert the layer with captured pixels + meta
        const layer = lm.insertRestoredLayer(
          entry.snapshot || { name: 'Layer', visible: true, opacity: 1, blendMode: 'normal', alphaLock: false, clipping: false },
          entry.index,
          entry.pixels,
          (l, p) => this.writeFullLayer(l, p),
        );
        layer.id = entry.layerId;
        lm.activeLayerId = entry.layerId;
        return { type: 'layer-add', layerId: entry.layerId, index: entry.index };
      }
      case 'layer-delete-inverse': {
        // redo of a delete = remove the layer again. Re-capture pixels, meta
        // and index from the LIVE layer first: the undo entry this returns
        // must be self-sufficient, or undoing a second time hits null
        // snapshot/pixels and crashes (the original capture is long gone).
        const layer = lm.getLayer(entry.layerId);
        const idx = lm.indexOf(entry.layerId);
        let snapshot = null;
        let pixels = null;
        if (layer) {
          snapshot = serializeLayerMeta(layer);
          pixels = this.readFullLayer(layer);
        }
        lm.suspendUndo(() => lm.removeLayerSilent(entry.layerId));
        return { type: 'layer-delete', layerId: entry.layerId, index: idx, snapshot, pixels };
      }
      case 'layer-reorder':
      case 'layer-props': {
        // These entries store swapped from/to or before/after; applying
        // inverse logic again moves them forward.
        return this._applyInverse(entry);
      }
      case 'layer-merge-inverse': {
        // redo merge: re-merge the restored top layer down. Re-capture both
        // layers' pixels + top meta first so the returned undo entry can
        // restore them again — bouncing undo/redo/undo must stay lossless.
        const topLayer = lm.getLayer(entry.layerId);
        const belowLayer = lm.getLayer(entry.intoLayerId);
        const idx = lm.indexOf(entry.layerId);
        let snapshot = null;
        let topPixels = null;
        let belowBefore = null;
        if (topLayer) {
          snapshot = serializeLayerMeta(topLayer);
          topPixels = this.readFullLayer(topLayer);
        }
        if (belowLayer) belowBefore = this.readFullLayer(belowLayer);
        lm.suspendUndo(() => lm.mergeDown(entry.layerId, { recordUndo: false }));
        return {
          type: 'layer-merge',
          layerId: entry.layerId,
          intoLayerId: entry.intoLayerId,
          index: idx,
          snapshot,
          pixels: topPixels,
          belowBefore,
        };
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

  /** Estimate bytes held by undo/redo pixel buffers. */
  estimateMemoryBytes() {
    let total = 0;
    for (const stack of [this.undoStack, this.redoStack]) {
      for (const e of stack) total += estimateUndoEntryBytes(e);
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

function changedMetaKeys(before, after) {
  if (!before || !after) return [];
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const out = [];
  for (const k of keys) {
    if (k === 'id') continue;
    if (before[k] !== after[k]) out.push(k);
  }
  return out;
}
