// tpaint bootstrap + engine orchestration.
// Cold start order: restore persisted artwork -> init Pixi -> mount UI.
import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/components.css';
import { Sprite, Graphics, Container, Texture, BufferImageSource } from 'pixi.js';
import { createAppContext } from './engine/appContext.js';
import { Camera } from './engine/camera.js';
import { LayerManager } from './engine/layerManager.js';
import { BakePipeline } from './engine/bakePipeline.js';
import { UndoManager, undoMemoryBudgetBytes } from './engine/undoManager.js';
import { createProceduralTextures } from './engine/brushes/textureFactory.js';
import { createBrushShader } from './engine/brushes/brushShader.js';
import { StampBatcher } from './engine/brushes/stampBatcher.js';
import { BrushEngine } from './engine/brushes/brushEngine.js';
import { SmearPipeline } from './engine/brushes/smearPipeline.js';
import { AlchemyEngine } from './engine/alchemy/alchemyEngine.js';
import { symmetricCopies } from './engine/alchemy/symmetry.js';
import { SelectionManager } from './engine/selection/selectionManager.js';
import { floodFill } from './engine/selection/magicWand.js';
import { MarchingAntsOverlay } from './engine/selection/marchingAntsFilter.js';
import { GridOverlay } from './engine/grid/gridOverlay.js';
import { snapToGrid } from './engine/grid/gridSnap.js';
import { InputController } from './input/inputController.js';
import { GestureRecognizer } from './input/gestureRecognizer.js';
import { StylusRouter } from './input/stylusRouter.js';
import { KeyboardShortcuts } from './input/keyboardShortcuts.js';
import { createStore } from './state/store.js';
import { maxBrushSize,
  DEFAULT_BRUSHES, DEFAULT_SWATCHES, DEFAULT_TABLET, DEFAULT_GRID,
  DEFAULT_SYMMETRY, DEFAULT_ALCHEMY, DEFAULT_SETTINGS, PINNED_DEFAULT,
  resolveScreenFitSize,
} from './state/defaults.js';
import { getBuiltinLayout, migrateLayout, pickDeviceDefaultLayout } from './state/layoutSchema.js';
import { createUiRoot } from './ui/uiRoot.js';
import { Persistence, K, idbGet, idbSet } from './storage/persistence.js';
import {
  exportRaster, exportThumbnail, compositeFlat, textureToCanvas, textureToScaledCanvas,
  compositeFlatScaledCanvas, downloadBlob, loadImageFile,
} from './io/rasterIo.js';
import { exportArtpack, importArtpack, encodeLayerPng, decodePng } from './io/artpackIo.js';
import { exportPsd } from './io/psdExport.js';
import { hexToRgb, hexToHsv, hsvToHex } from './engine/brushes/colorMath.js';

const splash = document.getElementById('boot-splash');

boot().catch((err) => {
  console.error('[tpaint] boot failed', err);
  if (splash) splash.textContent = `boot failed: ${err.message}`;
});

async function boot() {
  let settingsTimer = null;
  let brushesTimer = null;
  const appRoot = document.getElementById('app-root');

  // ---------------- state ----------------
  const store = createStore({
    settings: { ...DEFAULT_SETTINGS },
    tablet: { ...DEFAULT_TABLET },
    grid: { ...DEFAULT_GRID },
    symmetry: { ...DEFAULT_SYMMETRY },
    alchemy: { ...DEFAULT_ALCHEMY },
  });

  // Restore persisted settings/preferences in parallel with renderer init.
  const [savedSettings, savedTablet, savedCustomBrushes, savedPinned, savedLayouts] = await Promise.all([
    idbGet(K.settings),
    idbGet(K.tablet),
    idbGet(K.brushes),
    idbGet(K.pinned),
    idbGet(K.layouts),
  ]);
  if (savedSettings) store.set('settings', { ...DEFAULT_SETTINGS, ...savedSettings });
  if (savedTablet) store.set('tablet', { ...DEFAULT_TABLET, ...savedTablet });

  // ---------------- pixi context ----------------
  const ctx = await createAppContext(appRoot);
  const { renderer } = ctx;
  const camera = new Camera();
  camera.setViewport(window.innerWidth, window.innerHeight);

  // Brushes: builtin + customs.
  let customBrushes = Array.isArray(savedCustomBrushes) ? savedCustomBrushes : [];
  const allBrushes = () => [...DEFAULT_BRUSHES, ...customBrushes];
  let pinnedIds = Array.isArray(savedPinned) && savedPinned.length ? savedPinned.slice(0, 8) : [...PINNED_DEFAULT];

  // Document state.
  let doc = null; // active document bundle
  let contextIsLost = false;

  // Procedural textures shared across documents.
  const textures = createProceduralTextures();

  // ---------------- document setup ----------------
  function setupDocument({ width, height, meta = null }) {
    resetLayerThumbs();
    // Teardown previous document GPU resources.
    if (doc) {
      for (const layer of doc.layerManager.layers) {
        layer.sprite.destroy();
        layer.texture.destroy(true);
      }
      doc.bakePipeline.destroy();
      doc.smearPipeline.destroy();
      doc.selection.destroy();
      doc.pivot?.destroy();
      doc.layerManager.container.removeChildren();
      ctx.overlayContainer.removeChildren();
      // overlayContainer teardown drops the marquee preview Graphics along
      // with everything else — null the reference or the next document's
      // selections draw into a detached node and never appear.
      marqueeGraphics = null;
      selectDrag = null;
    }

    const layerManager = new LayerManager({
      renderer,
      layersContainer: ctx.layersContainer,
      width,
      height,
    });
    layerManager.initBlank(1);

    const bakePipeline = new BakePipeline({
      renderer,
      width,
      height,
      layersContainer: ctx.layersContainer,
    });

    const smearPipeline = new SmearPipeline({ renderer, width, height });

    const undoManager = new UndoManager({
      renderer,
      layerManager,
      maxSteps: store.get('settings').undoSteps,
      maxBytes: undoMemoryBudgetBytes(navigator.deviceMemory),
    });

    // New documents start paper-white, not transparent: painting apps are
    // for painting ON something, and erasing still reveals transparency for
    // those who want it. Written directly (no undo entry — it is the initial
    // state, not a user action) and never marks the document as content.
    {
      const base = layerManager.layers[0];
      if (base) {
        const white = new Uint8Array(width * height * 4);
        for (let i = 0; i < white.length; i += 4) {
          white[i] = 255; white[i + 1] = 255; white[i + 2] = 255; white[i + 3] = 255;
        }
        undoManager.writeFullLayer(base, white);
      }
    }

    const selection = new SelectionManager({ renderer, width, height });
    bakePipeline.getSelectionTexture = () => selection.getMaskTexture();

    // Brush stack: shader + batcher + engine.
    const brushShader = createBrushShader(textures.tips.round, textures.grains.paper);
    const batcher = new StampBatcher(brushShader);
    const strokeContainer = new Container();
    strokeContainer.addChild(batcher.mesh);

    const brushEngine = new BrushEngine({
      batcher, shader: brushShader, textures, canvasWidth: width, canvasHeight: height,
    });
    brushEngine.onStrokePoint = (x, y, radius) => undoManager.expandDirty(x, y, radius);
    brushEngine.onBatchFull = () => brushEngine.flush(renderer, strokeContainer, bakePipeline.wetTexture);

    const alchemyEngine = new AlchemyEngine({ renderer, canvasWidth: width, canvasHeight: height });
    alchemyEngine.onStrokePoint = (x, y, radius) => undoManager.expandDirty(x, y, radius);
    alchemyEngine.mesh.visible = false;
    strokeContainer.addChild(alchemyEngine.mesh);

    // Overlays.
    const gridOverlay = new GridOverlay({ width, height });
    const ants = new MarchingAntsOverlay({ width, height });
    ants.setMaskTexture(selection.texture);
    ctx.overlayContainer.addChild(gridOverlay.mesh, ants.mesh);

    // Symmetry pivot gizmo (DOM).
    const pivot = createPivotGizmo();

    camera.setCanvasSize(width, height);
    ctx.drawChecker(width, height);
    camera.fitToScreen();

    doc = {
      width, height, meta,
      layerManager, bakePipeline, smearPipeline, undoManager, selection,
      brushShader, batcher, brushEngine, alchemyEngine, strokeContainer,
      gridOverlay, ants, pivot,
      activeTool: store.get('settings').activeTool || 'brush',
    };
    alchemyEngine.setSymmetry(store.get('symmetry'));

    // Selection changes toggle ants overlay.
    selection.onChange = (active) => {
      ants.setVisible(active);
      ants.setMaskTexture(active ? selection.texture : null);
      updateSelectionUiContext();
      requestRender();
    };

    doc.undoManager.onChange = (canUndo, canRedo, info) => {
      ui?.topPill.setUndoRedo(canUndo, canRedo);
      if (info?.entry) refreshUndoEntryThumbs(info.entry);
      refreshNavigatorSoon();
      // onChange fires for structural ops AND undo/redo pixel writes: all of
      // them mutate what the user sees, so repaint + persist dirty layers.
      persistence.scheduleSave(artworkId);
      requestRender();
    };

    // Visibility / opacity / blend / reorder / clipping / add / merge /
    // delete all funnel through _syncAll -> onStackRender. Without this the
    // canvas stays frozen until the next stroke.
    layerManager.onStackRender = () => {
      refreshNavigatorSoon();
      requestRender();
    };

    updateSelectionUiContext();
    // Open sheets still render the PREVIOUS document's state — most visibly
    // the layers panel kept the old artwork's rows after a document switch,
    // looking exactly like "new images inherit the last image's layers".
    ui?.sheets.refresh();
    return doc;
  }

  // ---------------- symmetry pivot gizmo ----------------
  function createPivotGizmo() {
    const el = document.createElement('div');
    el.style.cssText = 'position:fixed;width:26px;height:26px;margin:-13px;border-radius:50%;border:2px solid var(--tp-accent-2);background:rgba(140,91,255,.25);z-index:40;display:none;touch-action:none;cursor:move;';
    el.dataset.ui = 'drag-handle';
    document.body.append(el);
    let dragging = false;
    const onDown = (e) => {
      dragging = true;
      e.stopPropagation();
      e.preventDefault();
    };
    // Window listeners are named (not anonymous) so destroy() can detach
    // them — setupDocument() creates one gizmo per document and leaking them
    // stacks duplicate handlers (plus detached DOM) on every artwork switch.
    const onMove = (e) => {
      if (!dragging || !doc) return;
      const c = camera.screenToCanvas(e.clientX, e.clientY);
      const sym = store.get('symmetry');
      store.set('symmetry', {
        ...sym,
        pivotX: Math.min(1, Math.max(0, c.x / doc.width)),
        pivotY: Math.min(1, Math.max(0, c.y / doc.height)),
      });
      positionPivot();
    };
    const onUp = () => { dragging = false; };
    el.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);

    function positionPivot() {
      if (!doc) return;
      const sym = store.get('symmetry');
      const s = camera.canvasToScreen(sym.pivotX * doc.width, sym.pivotY * doc.height);
      el.style.transform = `translate3d(${s.x}px, ${s.y}px, 0)`;
    }
    return {
      el,
      position: positionPivot,
      setVisible(v) {
        el.style.display = v ? 'block' : 'none';
        if (v) positionPivot();
      },
      destroy() {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        el.remove();
      },
    };
  }

  // ---------------- brush helpers ----------------
  function getActiveBrush() {
    const settings = store.get('settings');
    return allBrushes().find((b) => b.id === settings.activeBrushId) || allBrushes()[0];
  }

  function getEffectiveBrush() {
    const settings = store.get('settings');
    const base = { ...getActiveBrush() };
    // Live slider overrides.
    base.size = sliderSizePx;
    base.opacity = sliderOpacity * (getActiveBrush().opacity ?? 1);
    if (doc?.activeTool === 'eraser') {
      const eraser = allBrushes().find((b) => b.id === 'eraser-soft') || base;
      return { ...eraser, size: sliderSizePx, opacity: sliderOpacity, blendMode: 'erase' };
    }
    return base;
  }

  // Slider state: size fraction maps 1..maxBrushSize() exponentially-ish.
  // The ceiling is viewport-dependent (see maxBrushSize), so px is derived
  // live from the fraction — never bake the ceiling into stored state.
  let sliderSizePx = store.get('settings').brushSize || 24;
  let sliderOpacity = 1;

  function fractionToSize(f) {
    return Math.max(1, Math.round(Math.pow(maxBrushSize(), f)));
  }
  function sizeToFraction(px) {
    return Math.min(1, Math.max(0.02, Math.log(Math.max(1, px)) / Math.log(maxBrushSize())));
  }

  // ---------------- stroke coordination ----------------
  let stroking = false;
  let strokeIsAlchemy = false;
  let smearing = false;
  let clearSpriteCache = null;
  let selectDrag = null; // marquee in progress

  function currentColor() {
    return store.get('settings').color;
  }

  function stampSymmetryFanout(point) {
    // Per-stamp symmetry replication handled inside brush begin/move by
    // transforming input points; see stroke handlers below.
    return symmetricCopies(store.get('symmetry'), { width: doc.width, height: doc.height }, point.x, point.y);
  }

  function strokeBegin(p, evtCtx) {
    if (!doc) return;
    const tool = doc.activeTool;

    // Space-pan mode or 2+ finger gestures are handled elsewhere.
    if (tool === 'select-rect' || tool === 'select-lasso') {
      selectDrag = { tool, points: [{ x: p.x, y: p.y }], start: { x: p.x, y: p.y } };
      return;
    }
    if (tool === 'wand' || tool === 'fill') return; // tap-only tools

    if (evtCtx.altKey) {
      eyedropperAt(p);
      return;
    }

    stroking = true;
    docHasContent = true;
    ui?.edgeSliders.setStroking(true);
    doc.undoManager.beginStroke();

    const alchemy = store.get('alchemy');
    strokeIsAlchemy = tool === 'alchemy';
    doc.batcher.mesh.visible = !strokeIsAlchemy;
    doc.alchemyEngine.mesh.visible = strokeIsAlchemy;
    if (strokeIsAlchemy) {
      doc.alchemyEngine.beginStroke(alchemy, { fg: currentColor(), bg: store.get('settings').colorBg || '#ffffff' }, p, {
        sizeScale: sliderSizePx / 24,
        opacityScale: sliderOpacity,
      });
    } else {
      const effBrush = getEffectiveBrush();
      doc.brushEngine.beginStroke(effBrush, currentColor(), p);
      // Smearing brushes mutate the layer texture mid-stroke (not just the
      // wet buffer): snapshot the pristine layer now so undo before-bytes
      // and stroke cancellation can both restore it.
      smearing = (effBrush.smear || 0) > 0 && tool !== 'eraser';
      if (smearing) {
        const layer = doc.layerManager.activeLayer;
        if (layer) {
          const bgc = hexToRgb(store.get('settings').colorBg || '#ffffff');
          doc.smearPipeline.beginStroke(layer, { r: bgc.r / 255, g: bgc.g / 255, b: bgc.b / 255 });
          doc.smearPipeline.addPoint(p.x, p.y);
        } else {
          smearing = false;
        }
      }
    }
    doc.bakePipeline.wetSprite.visible = true;
    doc.bakePipeline.wetSprite.blendMode = tool === 'eraser' ? 'erase' : 'normal';
    // Blind contour hides live feedback.
    doc.bakePipeline.wetSprite.alpha = strokeIsAlchemy && doc.alchemyEngine.blind ? 0 : 1;
    flushStroke();
  }

  function strokeMove(points, evtCtx) {
    if (!doc) return;
    if (selectDrag) {
      for (const p of points) selectDrag.points.push({ x: p.x, y: p.y });
      drawMarqueePreview();
      return;
    }
    if (!stroking) return;

    for (const p of points) {
      if (strokeIsAlchemy) {
        doc.alchemyEngine.moveTo(p);
      } else {
        doc.brushEngine.moveTo(p);
        if (smearing) doc.smearPipeline.addPoint(p.x, p.y);
      }
    }
    flushStroke();
  }

  function strokeEnd({ cancelled, ...evtCtx } = {}) {
    if (!doc) return;
    if (selectDrag) {
      if (!cancelled) finishMarquee(evtCtx);
      selectDrag = null;
      clearMarqueePreview();
      return;
    }
    if (cancelled) {
      discardActiveStroke();
      return;
    }
    if (!stroking) return;
    stroking = false;
    ui?.edgeSliders.setStroking(false);

    flushStroke();
    if (strokeIsAlchemy) doc.alchemyEngine.endStroke();
    else doc.brushEngine.endStroke();

    const layer = doc.layerManager.activeLayer;
    if (!layer) return;

    const tool = doc.activeTool;
    const erase = tool === 'eraser';
    doc.undoManager.captureStrokePatch(layer, 'before', smearing ? doc.smearPipeline.backupTexture : null);
    doc.bakePipeline.bake(layer, { erase, alphaLock: layer.alphaLock });
    doc.undoManager.captureStrokePatch(layer, 'after');
    doc.undoManager.endStrokeCapture();
    if (smearing) {
      doc.smearPipeline.endStroke();
      smearing = false;
    }

    doc.bakePipeline.wetSprite.visible = false;
    persistence.scheduleSave(artworkId, layer.id);
    refreshLayerThumbsSoon(layer.id);
    refreshNavigatorSoon();
    requestRender();
  }

  /** Push any queued procedural geometry / stamps into the wet texture. */
  function flushStroke() {
    if (!doc) return;
    if (strokeIsAlchemy) {
      doc.alchemyEngine.render(doc.strokeContainer, doc.bakePipeline.wetTexture);
      // wet for alchemy accumulates; clear happens at bake.
    } else {
      doc.brushEngine.flush(renderer, doc.strokeContainer, doc.bakePipeline.wetTexture);
      if (smearing) {
        const layer = doc.layerManager.activeLayer;
        if (layer) {
          const selTex = doc.bakePipeline.getSelectionTexture ? doc.bakePipeline.getSelectionTexture() : null;
          const dirty = doc.smearPipeline.flush(layer, {
            radius: Math.max(2, sliderSizePx * 0.5),
            strength: getEffectiveBrush().smear || 0,
            selTex,
          });
          if (dirty) doc.undoManager.expandDirty(dirty.x, dirty.y, dirty.radius);
        }
      }
    }
    requestRender();
  }

  /**
   * Abandon an in-progress stroke without baking anything into the layer.
   * Used by pinch-cancel (second finger lands mid-stroke) and the long-press
   * eyedropper interrupt — in both cases the wet buffer holds partial paint
   * the user never intended, so it is discarded rather than committed.
   */
  function discardActiveStroke() {
    if (!doc || !stroking) return;
    stroking = false;
    ui?.edgeSliders.setStroking(false);
    if (strokeIsAlchemy) doc.alchemyEngine.endStroke();
    else doc.brushEngine.endStroke();
    if (smearing) {
      doc.smearPipeline.endStroke();
      smearing = false;
      const layer = doc.layerManager.activeLayer;
      if (layer) doc.smearPipeline.restoreFromBackup(layer);
    }
    doc.bakePipeline.clearWet();
    doc.bakePipeline.wetSprite.visible = false;
    doc.undoManager.endStrokeCapture();
    requestRender();
  }

  // symmetry copy support inside brush engine: jump-aware moveTo
  const origMoveTo = null; // (kept simple: copies feed as independent moves)

  // ---------------- marquee selection ----------------
  let marqueeGraphics = null;
  function drawMarqueePreview() {
    if (!marqueeGraphics) {
      marqueeGraphics = new Graphics();
      ctx.overlayContainer.addChild(marqueeGraphics);
    }
    const g = marqueeGraphics;
    g.clear();
    if (!selectDrag) return;
    const pts = selectDrag.points;
    if (selectDrag.tool === 'select-rect') {
      const a = pts[0];
      const b = pts[pts.length - 1];
      g.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    } else {
      g.poly(pts.flatMap((p) => [p.x, p.y]));
    }
    g.stroke({ width: 1.5 / Math.max(0.2, camera.scale), color: 0xffffff, alpha: 0.9 });
    requestRender();
  }
  function clearMarqueePreview() {
    marqueeGraphics?.clear();
    requestRender();
  }
  function selectionModeForGesture(evtCtx = {}) {
    // Desktop modifier parity: Shift adds and Alt subtracts for the gesture
    // being finished. Otherwise use the explicit mobile/desktop mode control.
    if (evtCtx.shiftKey) return 'add';
    if (evtCtx.altKey) return 'subtract';
    const mode = store.get('settings').selectionMode;
    return mode === 'add' || mode === 'subtract' ? mode : 'replace';
  }

  function finishMarquee(evtCtx = {}) {
    const pts = selectDrag.points;
    const mode = selectionModeForGesture(evtCtx);
    if (selectDrag.tool === 'select-rect') {
      const a = pts[0];
      const b = pts[pts.length - 1];
      if (Math.abs(b.x - a.x) <= 1 || Math.abs(b.y - a.y) <= 1) {
        if (mode === 'replace') doc.selection.clear();
        return;
      }
      doc.selection.selectRect(a.x, a.y, b.x, b.y, { mode });
    } else {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (pts.length < 3 || (maxX - minX) <= 1 || (maxY - minY) <= 1) {
        if (mode === 'replace') doc.selection.clear();
        return;
      }
      doc.selection.selectLasso(pts, { mode });
    }
  }

  // ---------------- wand / fill / eyedropper ----------------
  function tapTool(p, evtCtx) {
    if (!doc) return;
    if (evtCtx.altKey) {
      eyedropperAt(p);
      return;
    }
    const tool = doc.activeTool;
    const layer = doc.layerManager.activeLayer;
    if (!layer) return;

    if (tool === 'wand') {
      const pixels = doc.undoManager.readFullLayer(layer);
      doc.selection.selectWand(pixels, p.x, p.y, { tolerance: 32, contiguous: !evtCtx.shiftKey });
    } else if (tool === 'fill') {
      fillActiveLayer(layer, p);
    } else if (tool === 'eyedropper') {
      eyedropperAt(p);
      // One-shot tool: return to the brush after picking so the next touch
      // paints — the tool only exists because mouse/pen have no long-press.
      setTool('brush');
    }
  }

  /**
   * Clear the active layer's content — inside the selection when one is
   * active, the whole layer otherwise. Rasterised as a full-coverage opaque
   * eraser pass through the wet pipeline, so the bake shader applies the
   * selection stencil and alpha lock automatically and undo captures the
   * standard before/after pixel patch.
   */
  function clearActiveLayerContent() {
    if (!doc || stroking) return;
    const layer = doc.layerManager.activeLayer;
    if (!layer) return;
    if (!clearSpriteCache) {
      clearSpriteCache = new Sprite(Texture.WHITE);
      clearSpriteCache.eventMode = 'none';
    }
    clearSpriteCache.width = doc.width;
    clearSpriteCache.height = doc.height;
    doc.undoManager.beginStroke();
    // Clearing is rare and inherently full-coverage; the undo byte budget
    // governs the cost of the large patch.
    doc.undoManager.expandDirty(doc.width / 2, doc.height / 2, Math.hypot(doc.width, doc.height) / 2);
    renderer.render({ container: clearSpriteCache, target: doc.bakePipeline.wetTexture, clear: true });
    doc.undoManager.captureStrokePatch(layer, 'before');
    doc.bakePipeline.bake(layer, { erase: true, alphaLock: layer.alphaLock });
    doc.undoManager.captureStrokePatch(layer, 'after');
    doc.undoManager.endStrokeCapture();
    docHasContent = true;
    persistence.scheduleSave(artworkId, layer.id);
    refreshLayerThumbsSoon(layer.id);
    refreshNavigatorSoon();
    requestRender();
  }

  function fillActiveLayer(layer, p) {
    // True flood fill: contiguous same-colour region grown from the tap
    // point, so existing strokes act as walls and are never overwritten.
    // (The previous implementation flat-filled the whole layer, painting
    // over every stroke on it.) Fill rasterises through the wet pipeline
    // so an active selection and alpha lock still constrain it.
    const w = doc.width, h = doc.height;
    const x = Math.floor(p.x), y = Math.floor(p.y);
    const srcPixels = doc.undoManager.readFullLayer(layer);
    const mask = floodFill(srcPixels, w, h, x, y, 32, true);
    if (!mask) return;
    const color = currentColor();
    const rgb = hexToRgb(color);
    const a = Math.max(0, Math.min(1, sliderOpacity));
    const pr = Math.round(rgb.r * a), pg = Math.round(rgb.g * a), pb = Math.round(rgb.b * a);
    const pa = Math.round(a * 255);
    const buf = new Uint8Array(w * h * 4);
    // track the filled bounding box so the undo patch stays small
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let yy = 0; yy < h; yy++) {
      const rowBase = yy * w;
      for (let xx = 0; xx < w; xx++) {
        if (!mask[rowBase + xx]) continue;
        const i4 = (rowBase + xx) * 4;
        buf[i4] = pr; buf[i4 + 1] = pg; buf[i4 + 2] = pb; buf[i4 + 3] = pa;
        if (xx < x0) x0 = xx;
        if (xx > x1) x1 = xx;
        if (yy < y0) y0 = yy;
        if (yy > y1) y1 = yy;
      }
    }
    if (x1 < 0) return; // empty region — nothing to do
    const source = new BufferImageSource({ resource: buf, width: w, height: h, alphaMode: 'premultiplied-alpha' });
    const tex = new Texture({ source });
    const sprite = new Sprite(tex);
    sprite.eventMode = 'none';
    doc.undoManager.beginStroke();
    doc.undoManager.expandDirty((x0 + x1 + 1) / 2, (y0 + y1 + 1) / 2, Math.max(x1 - x0 + 1, y1 - y0 + 1));
    renderer.render({ container: sprite, target: doc.bakePipeline.wetTexture, clear: true });
    doc.undoManager.captureStrokePatch(layer, 'before');
    doc.bakePipeline.bake(layer, { erase: false, alphaLock: layer.alphaLock });
    doc.undoManager.captureStrokePatch(layer, 'after');
    doc.undoManager.endStrokeCapture();
    sprite.destroy();
    tex.destroy(true);
    persistence.scheduleSave(artworkId, layer.id);
    refreshLayerThumbsSoon(layer.id);
    refreshNavigatorSoon();
    requestRender();
  }

  function eyedropperAt(p) {
    if (!doc) return;
    const flat = compositeFlat(renderer, doc.layerManager, doc.width, doc.height);
    const gl = renderer.gl;
    const x = Math.min(doc.width - 1, Math.max(0, Math.floor(p.x)));
    const y = Math.min(doc.height - 1, Math.max(0, Math.floor(p.y)));
    const px = new Uint8Array(4);
    const rt = renderer.renderTarget.getRenderTarget(flat);
    const glt = renderer.renderTarget.getGpuRenderTarget(rt);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glt.resolveTargetFramebuffer);
    gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    flat.destroy(true);
    if (px[3] > 4) {
      const hex = `#${px[0].toString(16).padStart(2, '0')}${px[1].toString(16).padStart(2, '0')}${px[2].toString(16).padStart(2, '0')}`;
      setColor(hex, { slot: 'fg' });
    }
  }

  // Foreground/background colour model (Photoshop-style): painting always
  // uses the foreground; the background is a passive second working colour
  // exchanged via swap (X key or the picker's swap button). The picker edits
  // whichever slot its button half opened.
  let colorEditSlot = 'fg';

  function slotColor(slot) {
    const s = store.get('settings');
    return slot === 'bg' ? (s.colorBg || '#ffffff') : s.color;
  }

  function refreshSwatchButton() {
    const s = store.get('settings');
    ui?.quickPill.setSwatches(s.color, s.colorBg || '#ffffff');
  }

  function setColor(hex, { syncPicker = true, slot = null } = {}) {
    const target = slot || colorEditSlot;
    store.patch('settings', target === 'bg' ? { colorBg: hex } : { color: hex });
    refreshSwatchButton();
    if (syncPicker) ui?.syncColor(hex);
    jitterPreviewRender?.();
    persistSettingsSoon();
  }

  function swapColors() {
    const s = store.get('settings');
    const fg = s.color;
    store.patch('settings', { color: s.colorBg || '#ffffff', colorBg: fg });
    refreshSwatchButton();
    // The open picker edits whichever slot was chosen — after a swap its
    // colour changed underneath it, so rebuild it against the new value.
    if (ui?.sheets.isOpen('color')) ui.sheets.refresh('color');
    jitterPreviewRender?.();
    persistSettingsSoon();
  }

  // ---------------- render loop ----------------
  let renderQueued = false;
  let antsRunning = false;

  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(renderFrame);
  }

  function renderFrame() {
    renderQueued = false;
    if (!doc || contextIsLost) return;
    camera.applyTo(ctx.worldContainer);
    renderer.render({ container: ctx.stage });
    if (doc.selection.active) {
      // marching ants animate continuously while a selection exists
      doc.ants.tick(1 / 60, camera.scale);
      requestRender();
    }
  }

  camera.onChange = () => {
    doc?.pivot.position();
    updateBrushCursor();
    requestRender();
  };

  function handleViewportResize() {
    const { w, h } = ctx.resizeScreen();
    camera.setViewport(w, h);
    updateTabletOverlays();
    requestRender();
  }
  window.addEventListener('resize', handleViewportResize);
  window.visualViewport?.addEventListener('resize', handleViewportResize);
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(handleViewportResize).observe(appRoot);
  }

  // ---------------- input wiring ----------------
  const stylusRouter = new StylusRouter({
    root: appRoot,
    uiStage: null, // bound after UI creation
    getTabletCfg: () => store.get('tablet'),
    onShortcutTap: (hit) => performTabletShortcutTap(hit),
    onShortcutSlider: (hit) => performTabletShortcutSlider(hit),
  });

  const gestures = new GestureRecognizer({
    camera,
    onGestureChange: () => {},
  });
  gestures.onPinchEnd = () => {
    // zoom-fit first (rescaling shifts positions), then flush the edges
    const zoomed = camera.snapZoomToFit();
    const moved = camera.snapToEdges(28);
    if (zoomed || moved) requestRender();
  };
  gestures.onUndo = () => doc?.undoManager.undo();
  gestures.onRedo = () => doc?.undoManager.redo();
  gestures.onEyedropper = (sx, sy) => {
    if (!doc) return;
    // Long-press eyedropper interrupts the stroke in progress: the partial
    // paint under the finger is discarded, matching Procreate behavior.
    discardActiveStroke();
    const c = camera.screenToCanvas(sx, sy);
    eyedropperAt(c);
  };

  function tabletZoneConfig(zone) {
    const cfgZones = store.get('tablet').shortcutZones;
    return {
      ...(DEFAULT_TABLET.shortcutZones[zone] || { tap: 'none', slider: 'none' }),
      ...((Array.isArray(cfgZones) && cfgZones[zone]) || {}),
    };
  }

  function nudgeBrushSize(direction) {
    sliderSizePx = Math.min(maxBrushSize(), Math.max(1, sliderSizePx + direction * Math.max(1, sliderSizePx * 0.12)));
    ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
    updateBrushCursor();
  }

  function performTabletShortcutTap(hit) {
    const action = tabletZoneConfig(hit.zone).tap;
    switch (action) {
      case 'undo': doc?.undoManager.undo(); break;
      case 'redo': doc?.undoManager.redo(); break;
      case 'fit-screen': camera.fitToScreen(); break;
      case 'toggle-eraser': setTool(doc?.activeTool === 'eraser' ? 'brush' : 'eraser'); break;
      case 'size-up': nudgeBrushSize(1); break;
      case 'size-down': nudgeBrushSize(-1); break;
      case 'opacity-up':
        sliderOpacity = Math.min(1, sliderOpacity + 0.1);
        ui?.edgeSliders.opacitySlider.set(sliderOpacity);
        break;
      case 'opacity-down':
        sliderOpacity = Math.max(0, sliderOpacity - 0.1);
        ui?.edgeSliders.opacitySlider.set(sliderOpacity);
        break;
      default: break;
    }
  }

  function performTabletShortcutSlider(hit) {
    const target = tabletZoneConfig(hit.zone).slider;
    const value = Math.min(1, Math.max(0, hit.value));
    switch (target) {
      case 'brush-size':
        sliderSizePx = fractionToSize(value);
        ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
        updateBrushCursor();
        break;
      case 'brush-opacity':
        sliderOpacity = value;
        ui?.edgeSliders.opacitySlider.set(sliderOpacity);
        break;
      case 'color-saturation': {
        const hsv = hexToHsv(currentColor());
        setColor(hsvToHex(hsv.h, value, hsv.v), { slot: 'fg' });
        break;
      }
      default: break;
    }
  }

  const input = new InputController({
    root: appRoot,
    camera,
    stylusRouter,
    gestures,
    getPalmRejection: () => !!store.get('settings').palmRejection,
    snapFn: (x, y) => {
      const grid = store.get('grid');
      if (!grid.snap || !doc) return { x, y };
      return snapToGrid(grid, x, y, { width: doc.width, height: doc.height });
    },
  });
  input.onStrokeBegin = (p, c) => strokeBegin(p, c);
  input.onStrokeMove = (points, c) => strokeMove(points, c);
  input.onStrokeEnd = (info) => strokeEnd(info);
  input.onTapTool = (p, c) => tapTool(p, c);

  function toggleFlipView() {
    const flipped = camera.toggleFlipX();
    ui?.topPill.setFlipped(flipped);
  }

  const keys = new KeyboardShortcuts();
  keys.onTool = (tool) => setTool(tool);
  keys.onSwapColors = () => swapColors();
  keys.onUndo = () => doc?.undoManager.undo();
  keys.onRedo = () => doc?.undoManager.redo();
  keys.onFit = () => camera.fitToScreen();
  keys.onZoom = (factor) => camera.pinchAt(camera.viewW / 2, camera.viewH / 2, factor, 0);
  keys.onFlipView = () => toggleFlipView();
  keys.onHelp = () => ui?.sheets.open('help');
  keys.onEscape = () => ui?.sheets.close();
  keys.onZen = () => ui?.zen();
  keys.onBrushSize = (dir) => {
    sliderSizePx = Math.min(maxBrushSize(), Math.max(1, sliderSizePx + dir * Math.max(1, sliderSizePx * 0.12)));
    ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
    updateBrushCursor();
  };
  keys.onSelectAll = () => doc?.selection.selectAll();
  keys.onDeselect = () => doc?.selection.clear();
  keys.onDeleteLayer = () => clearActiveLayerContent();
  keys.onSpacePan = (active) => input.setSpacePan(active);
  keys.onAltEyedropper = () => {};

  function updateSelectionUiContext() {
    const tool = doc?.activeTool;
    const contextual = !!doc && (
      doc.selection.active || tool === 'select-rect' || tool === 'select-lasso' || tool === 'wand'
    );
    ui?.setSelectionContext(contextual);
  }

  // Per-tool slider memory: brush and eraser sizes/opacities are independent.
  const toolSliderMemory = {};
  function stashToolSliders(tool) {
    if (tool !== 'brush' && tool !== 'eraser') return;
    toolSliderMemory[tool] = { size: sliderSizePx, opacity: sliderOpacity };
  }
  function restoreToolSliders(tool) {
    const mem = toolSliderMemory[tool];
    if (!mem) return;
    sliderSizePx = mem.size;
    sliderOpacity = mem.opacity;
    ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
    ui?.edgeSliders.opacitySlider.set(sliderOpacity);
    updateBrushCursor();
  }

  function setTool(tool) {
    if (!doc) return;
    stashToolSliders(doc.activeTool);
    doc.activeTool = tool;
    store.patch('settings', { activeTool: tool });
    restoreToolSliders(tool);
    ui?.quickPill.setActiveTool(tool);
    doc.pivot.setVisible(!!store.get('symmetry').enabled && tool === 'alchemy');
    updateBrushCursor();
    updateSelectionUiContext();
    persistSettingsSoon();
  }

  // ---------------- Photoshop-style brush cursor reticle ----------------
  const brushCursorEl = document.createElement('div');
  brushCursorEl.className = 'tp-brush-cursor';
  brushCursorEl.setAttribute('aria-hidden', 'true');
  document.body.append(brushCursorEl);

  const cursorState = { x: 0, y: 0, visible: false };
  const CROSSHAIR_THRESHOLD_PX = 10;

  function hideBrushCursor() {
    cursorState.visible = false;
    brushCursorEl.style.display = 'none';
    ctx.canvas.classList.remove('tp-hide-cursor');
  }

  function updateBrushCursor() {
    if (!cursorState.visible || !doc) {
      brushCursorEl.style.display = 'none';
      ctx.canvas.classList.remove('tp-hide-cursor');
      return;
    }
    const tool = doc.activeTool;
    const isCircleTool = tool === 'brush' || tool === 'eraser';
    const diameter = sliderSizePx * camera.scale;
    const crosshair = !isCircleTool || diameter < CROSSHAIR_THRESHOLD_PX;

    brushCursorEl.classList.toggle('is-crosshair', crosshair);
    if (crosshair) {
      const half = 8.5;
      brushCursorEl.style.transform = `translate3d(${cursorState.x - half}px, ${cursorState.y - half}px, 0)`;
    } else {
      const size = Math.max(CROSSHAIR_THRESHOLD_PX, diameter);
      const half = size * 0.5;
      brushCursorEl.style.width = `${size}px`;
      brushCursorEl.style.height = `${size}px`;
      brushCursorEl.style.transform = `translate3d(${cursorState.x - half}px, ${cursorState.y - half}px, 0)`;
    }
    brushCursorEl.style.display = 'block';
    ctx.canvas.classList.add('tp-hide-cursor');
  }

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') {
      hideBrushCursor();
      return;
    }
    const overCanvas = e.target === ctx.canvas;
    if (!overCanvas && !stroking) {
      hideBrushCursor();
      return;
    }
    const p = stylusRouter.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    cursorState.x = p.x;
    cursorState.y = p.y;
    cursorState.visible = true;
    updateBrushCursor();
  }, { passive: true });
  document.addEventListener('pointerleave', hideBrushCursor);

  // ---------------- grid & symmetry reactivity ----------------
  store.subscribe('grid', (grid) => {
    if (!doc) return;
    doc.gridOverlay.configure(grid, doc.width, doc.height);
    requestRender();
  });
  store.subscribe('symmetry', (sym) => {
    if (!doc) return;
    doc.alchemyEngine.setSymmetry(sym);
    doc.pivot.setVisible(!!sym.enabled && doc.activeTool === 'alchemy');
    requestRender();
  });
  store.subscribe('tablet', () => updateTabletOverlays());

  function updateTabletOverlays() {
    const t = store.get('tablet');
    if (!ui) return;
    let area = stylusRouter.getActiveArea();
    if (area) {
      // When the mapping covers (or overflows) the whole screen — the normal
      // case for subarea-fit and exact-1to1 — a dashed "active area" rect is
      // meaningless: everywhere is active. Only show the guide when it marks
      // a strict sub-region of the screen (legacy letterbox modes).
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const coversX = area.x <= 1 && area.x + area.w >= vw - 1;
      const coversY = area.y <= 1 && area.y + area.h >= vh - 1;
      if (coversX && coversY) area = null;
    }
    ui.setGuideRect(t.enabled && t.showActiveArea ? area : null);
    ui.setActiveArea(t.enabled && t.constrainUi ? stylusRouter.getActiveArea() : null);
  }

  // ---------------- persistence ----------------
  const persistence = new Persistence();
  persistence.encodeLayer = async (id, layerIdOrLayer) => {
    if (contextIsLost || renderer.gl.isContextLost?.()) return null;
    // Encode jobs are keyed by artwork but pixels come from the live doc —
    // refuse cross-artwork writes by construction (see flushNow call sites).
    if (!doc || id !== artworkId) return null;
    const layer = typeof layerIdOrLayer === 'object' ? layerIdOrLayer : doc.layerManager.getLayer(layerIdOrLayer);
    if (!layer) return null;
    const bytes = await encodeLayerPng(renderer, layer.texture, doc.width, doc.height);
    return new Blob([bytes], { type: 'image/png' });
  };
  persistence.getDirtyLayers = (id) => {
    if (!doc || id !== artworkId) return [];
    return doc.layerManager.layers.filter((l) => l.dirtySinceSave);
  };
  persistence.markLayerClean = (id, layerId) => {
    const layer = doc?.layerManager.getLayer(layerId);
    if (layer) layer.dirtySinceSave = false;
  };
  persistence.encodeThumb = async (id) => {
    if (!doc || contextIsLost || renderer.gl.isContextLost?.()) return null;
    if (id && id !== artworkId) return null; // same cross-artwork guard as layers
    return exportThumbnail(renderer, doc.layerManager, doc.width, doc.height);
  };
  persistence.getArtworkMeta = (id) => {
    if (!doc || id !== artworkId) return null;
    const now = Date.now();
    return {
      id,
      name: docName,
      width: doc.width,
      height: doc.height,
      createdAt: docCreatedAt || now,
      updatedAt: now,
      layers: doc.layerManager.serializeMeta(),
      activeLayerId: doc.layerManager.activeLayerId,
    };
  };

  let artworkId = null;
  // True once any stroke/pixel op lands on the current doc. Pristine boot
  // fallback docs are silently discarded when the user picks another canvas,
  // so the gallery never fills with empty Untitled stubs.
  let docHasContent = false;
  let docName = 'Untitled';
  let docCreatedAt = null;

  async function openArtwork(id, { forceReload = false } = {}) {
    // Pending saves encode the CURRENT document, so they must land before
    // any switch — otherwise a flush firing mid-restore writes blank or
    // wrong-document pixels over good blobs (the gallery-reopen data loss).
    await persistence.flushNow();
    // Reopening the artwork already in memory is a no-op: memory state is
    // authoritative and strictly newer than anything on disk. Reloading
    // would replace correct pixels with whatever was last flushed.
    // forceReload bypasses this for the context-loss recovery path, where
    // in-memory textures are corrupt precisely BECAUSE they are in memory.
    if (!forceReload && doc && id === artworkId) return true;
    const record = await persistence.loadArtwork(id);
    if (!record) return false;
    // switching away from a pristine boot fallback? discard it silently
    if (doc && id !== artworkId) await discardIfPristine();
    const { meta } = record;
    docHasContent = true; // an explicitly saved artwork is never auto-discarded
    artworkId = id;
    docName = meta.name || 'Untitled';
    docCreatedAt = meta.createdAt;
    setupDocument({ width: meta.width, height: meta.height, meta });

    // Restore layers bottom-to-top.
    doc.layerManager.suspendUndo(() => {
      // Remove the default blank layer after inserting restored ones.
      const restored = [];
      for (const { meta: lm, blob } of record.layers) {
        const layer = doc.layerManager.insertRestoredLayer(lm, restored.length, null, null);
        layer.id = lm.id || layer.id;
        restored.push(layer);
      }
      // Remove initial blank layers (those not in restored set).
      const keepIds = new Set(restored.map((l) => l.id));
      for (const layer of [...doc.layerManager.layers]) {
        if (!keepIds.has(layer.id)) doc.layerManager.removeLayerSilent(layer.id);
      }
      if (meta.activeLayerId && doc.layerManager.getLayer(meta.activeLayerId)) {
        doc.layerManager.activeLayerId = meta.activeLayerId;
      } else {
        doc.layerManager.activeLayerId = restored[restored.length - 1]?.id;
      }
    });

    // Decode + write pixels (premultiplied) per layer.
    for (let i = 0; i < record.layers.length; i++) {
      const { meta: lm, blob } = record.layers[i];
      if (!blob) continue;
      const layer = doc.layerManager.getLayer(lm.id) || doc.layerManager.layers[i];
      if (!layer) continue;
      try {
        const { pixels } = await decodePng(blob);
        premultiplyInPlace(pixels);
        doc.undoManager.writePatch(layer, { x: 0, y: 0, w: doc.width, h: doc.height }, new Uint8Array(pixels.buffer.slice(0)));
        layer.dirtySinceSave = false;
      } catch (err) {
        console.warn('[tpaint] layer decode failed', err);
      }
    }
    doc.undoManager.clear();
    await idbSet(K.lastActive, id);
    camera.fitToScreen();
    refreshLayerThumbsSoon();
    refreshNavigatorSoon();
    requestRender();
    return true;
  }

  async function discardIfPristine() {
    if (artworkId && doc && !docHasContent) {
      try { await persistence.deleteArtwork(artworkId); } catch {}
    }
  }

  async function createArtwork({ width, height, name }) {
    await persistence.flushNow();
    await discardIfPristine();
    docHasContent = false;
    artworkId = `art-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    docName = name || 'Untitled';
    docCreatedAt = Date.now();
    setupDocument({ width, height });
    await idbSet(K.lastActive, artworkId);
    persistence.scheduleSave(artworkId, doc.layerManager.layers[0]?.id);
    refreshLayerThumbsSoon();
    refreshNavigatorSoon();
    requestRender();
  }

  let navTimer = null;
  function refreshNavigatorSoon() {
    if (navTimer || !doc || !ui) return;
    navTimer = setTimeout(() => {
      navTimer = null;
      if (!doc || contextIsLost || !ui?.layout?.visibleWidgets?.navigator) return;
      const canvas = compositeFlatScaledCanvas(renderer, doc.layerManager, doc.width, doc.height, 112);
      ui.updateNavigator(canvas, doc.width, doc.height);
    }, 180);
  }

  // ---------------- thumbnails ----------------
  const layerThumbs = new Map();
  const pendingThumbLayers = new Set();
  let thumbTimer = null;

  function resetLayerThumbs() {
    if (thumbTimer) clearTimeout(thumbTimer);
    thumbTimer = null;
    pendingThumbLayers.clear();
    layerThumbs.clear();
  }

  /**
   * Queue thumbnail regeneration. Passing a layer id refreshes only that
   * layer; omitting it is an explicit whole-stack refresh for panel/document
   * initialization. Each source is scaled on the GPU into a 44×44 scratch
   * texture before readback, so strokes no longer trigger full-resolution
   * gl.readPixels for every layer.
   */
  function refreshLayerThumbsSoon(layerId = null) {
    if (!doc) return;
    if (layerId) pendingThumbLayers.add(layerId);
    else for (const layer of doc.layerManager.layers) pendingThumbLayers.add(layer.id);
    if (!pendingThumbLayers.size || thumbTimer) return;
    thumbTimer = setTimeout(() => {
      thumbTimer = null;
      if (!doc || contextIsLost) return;
      let updated = false;
      for (const id of [...pendingThumbLayers]) {
        pendingThumbLayers.delete(id);
        const layer = doc.layerManager.getLayer(id);
        if (!layer) {
          layerThumbs.delete(id);
          continue;
        }
        layerThumbs.set(id, textureToScaledCanvas(renderer, layer.texture, doc.width, doc.height, 44, 44));
        updated = true;
      }
      if (updated) ui?.refreshLayerThumbs?.();
    }, 900);
  }

  function refreshUndoEntryThumbs(entry) {
    if (entry?.layerId) refreshLayerThumbsSoon(entry.layerId);
    if (entry?.intoLayerId) refreshLayerThumbsSoon(entry.intoLayerId);
  }

  function selectBrush(id) {
    const brush = allBrushes().find((b) => b.id === id);
    if (!brush) return;
    store.patch('settings', { activeBrushId: id });
    if (brush.size) {
      sliderSizePx = brush.size;
      ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
    }
    setTool(brush.blendMode === 'erase' ? 'eraser' : 'brush');
    ui?.renderPinned();
    // Selection may come from the pinned strip while the brush sheet is
    // open: its Tip/Dynamics sliders were built for the previous brush and
    // must be rebuilt against the new one.
    if (ui?.sheets.isOpen('brush')) ui.sheets.refresh();
  }

  // ---------------- UI contexts ----------------
  // Active jitter-preview render fn (grain tab of the brush sheet). Rebuilt
  // sheets re-register; stale closures write into detached DOM, harmlessly.
  let jitterPreviewRender = null;
  const brushPanelCtx = {
    getBrushes: allBrushes,
    getActiveBrush,
    setActiveBrush: (id) => selectBrush(id),
    getColor: () => store.get('settings').color,
    getJitter: () => {
      const b = getActiveBrush();
      return { h: b.jitterH, s: b.jitterS, v: b.jitterV };
    },
    registerJitterPreview: (fn) => { jitterPreviewRender = fn; },
    updateBrush: (partial) => {
      let brush = getActiveBrush();
      // Copy-on-write BEFORE any mutation: builtin entries are shared module
      // constants, so assigning first corrupts the defaults for the whole
      // session (and every edit used to spawn a mutated clone).
      if (brush.builtin) {
        brush = {
          ...brush,
          builtin: false,
          id: `${brush.id}-custom-${Date.now().toString(36)}`,
          name: `${brush.name}*`,
        };
        customBrushes.push(brush);
        store.patch('settings', { activeBrushId: brush.id });
      }
      Object.assign(brush, partial);
      // Keep the global size edge slider in sync with Tip-tab size edits —
      // getEffectiveBrush() sizes stamps from sliderSizePx, so without this
      // the Tip size slider edited a value the engine never read.
      if (partial.size !== undefined) {
        sliderSizePx = partial.size;
        ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
        updateBrushCursor();
      }
      persistBrushesSoon();
      if (ui) ui.quickPill.setActiveTool(doc?.activeTool || 'brush');
    },
    pinnedIds: () => pinnedIds,
    togglePin: (id) => {
      if (pinnedIds.includes(id)) pinnedIds = pinnedIds.filter((x) => x !== id);
      else pinnedIds = [...pinnedIds, id].slice(-8);
      idbSet(K.pinned, pinnedIds);
      ui?.renderPinned();
    },
    onSaveCustom: (name) => {
      const brush = { ...getActiveBrush(), id: `custom-${Date.now().toString(36)}`, name, builtin: false };
      customBrushes.push(brush);
      store.patch('settings', { activeBrushId: brush.id });
      persistBrushesSoon();
    },
  };

  const layersPanelCtx = {
    layerManager: null, // bound dynamically below
    thumbnails: layerThumbs,
    onSelectFromLayer: (layerId) => {
      if (!doc) return;
      const layer = doc.layerManager.getLayer(layerId);
      if (!layer) return;
      const pixels = doc.undoManager.readFullLayer(layer);
      doc.selection.selectFromLayerPixels(pixels);
    },
    refreshThumbnails: refreshLayerThumbsSoon,
    onClearLayer: () => clearActiveLayerContent(),
  };

  const alchemyPanelCtx = {
    getAlchemy: () => store.get('alchemy'),
    setAlchemy: (partial) => store.set('alchemy', { ...store.get('alchemy'), ...partial }),
    getSymmetry: () => store.get('symmetry'),
    setSymmetry: (partial) => store.set('symmetry', { ...store.get('symmetry'), ...partial }),
  };

  let customLayouts = Array.isArray(savedLayouts) ? savedLayouts : [];
  const settingsPanelCtx = {
    layouts: () => [...customLayouts, ...['phone-thumb', 'tablet-lefty', 'desktop-studio'].map(getBuiltinLayout)],
    activeLayoutId: () => store.get('settings').layoutPresetId,
    activeLayout: () => ui?.layout,
    applyLayout: (id, overrides = {}) => {
      const hasOverrides = Object.keys(overrides).length > 0;
      const base = (hasOverrides && ui?.layout?.id === id)
        ? ui.layout
        : (customLayouts.find((l) => l.id === id) || getBuiltinLayout(id));
      const merged = { ...base, ...overrides, visibleWidgets: { ...base.visibleWidgets, ...(overrides.visibleWidgets || {}) } };
      ui?.applyLayout(merged);
      store.patch('settings', { layoutPresetId: id });
      persistSettingsSoon();
      if (merged.visibleWidgets.navigator) refreshNavigatorSoon();
    },
    saveCustomLayout: (name) => {
      const cur = ui?.layout;
      if (!cur) return;
      const layout = { ...cur, id: `layout-${Date.now().toString(36)}`, name, builtin: false };
      customLayouts.push(layout);
      idbSet(K.layouts, customLayouts);
      store.patch('settings', { layoutPresetId: layout.id });
    },
    getUndoSteps: () => store.get('settings').undoSteps,
    setUndoSteps: (n) => {
      store.patch('settings', { undoSteps: n });
      doc?.undoManager.setMaxSteps(n);
      persistSettingsSoon();
    },
    getGrid: () => store.get('grid'),
    setGrid: (partial) => store.set('grid', { ...store.get('grid'), ...partial }),
    getPalmRejection: () => store.get('settings').palmRejection,
    setPalmRejection: (v) => {
      store.patch('settings', { palmRejection: v });
      persistSettingsSoon();
    },
    tabletCtx: {
      getTablet: () => store.get('tablet'),
      setTablet: (partial) => {
        store.set('tablet', { ...store.get('tablet'), ...partial });
        idbSet(K.tablet, store.get('tablet'));
      },
      getActiveArea: () => stylusRouter.getActiveArea(),
    },
  };

  const exportPanelCtx = {
    onExportRaster: async (type) => {
      if (!doc) return;
      const blob = await exportRaster(renderer, doc.layerManager, doc.width, doc.height, type);
      downloadBlob(blob, `${docName}.${type === 'jpeg' ? 'jpg' : type}`);
    },
    onExportArtpack: async () => {
      if (!doc) return;
      const blob = await exportArtpack({
        width: doc.width,
        height: doc.height,
        layers: doc.layerManager.layers,
        encodeLayerPng: (layer) => encodeLayerPng(renderer, layer.texture, doc.width, doc.height),
      });
      downloadBlob(blob, `${docName}.artpack`);
    },
    onImportArtpack: async (file) => {
      const { manifest, layerPngs } = await importArtpack(await file.arrayBuffer());
      artworkId = `art-${Date.now().toString(36)}-import`;
      docName = `${file.name.replace(/\.(artpack|zip)$/i, '')}`;
      docCreatedAt = Date.now();
      setupDocument({ width: manifest.width, height: manifest.height });
      doc.layerManager.suspendUndo(() => {
        const restored = [];
        for (const { meta: lm } of layerPngs) {
          const layer = doc.layerManager.insertRestoredLayer(lm, restored.length, null, null);
          layer.id = lm.id || layer.id;
          restored.push(layer);
        }
        const keepIds = new Set(restored.map((l) => l.id));
        for (const layer of [...doc.layerManager.layers]) {
          if (!keepIds.has(layer.id)) doc.layerManager.removeLayerSilent(layer.id);
        }
      });
      for (let i = 0; i < layerPngs.length; i++) {
        const { meta: lm, bytes } = layerPngs[i];
        if (!bytes) continue;
        const layer = doc.layerManager.getLayer(lm.id) || doc.layerManager.layers[i];
        if (!layer) continue;
        const { pixels } = await decodePng(bytes);
        premultiplyInPlace(pixels);
        doc.undoManager.writePatch(layer, { x: 0, y: 0, w: doc.width, h: doc.height }, new Uint8Array(pixels.buffer.slice(0)));
      }
      doc.undoManager.clear();
      persistence.scheduleSave(artworkId);
      camera.fitToScreen();
      refreshLayerThumbsSoon();
      refreshNavigatorSoon();
      requestRender();
    },
    onExportPsd: async () => {
      if (!doc) return;
      const blob = await exportPsd({
        width: doc.width,
        height: doc.height,
        layers: doc.layerManager.layers,
        getLayerCanvas: (layer) => textureToCanvas(renderer, layer.texture, doc.width, doc.height),
      });
      downloadBlob(blob, `${docName}.psd`);
    },
    onImportImage: async (file) => {
      if (!doc) return;
      const { pixels, width, height } = await loadImageFile(file);
      const layer = doc.layerManager.addLayer(file.name.slice(0, 32));
      premultiplyInPlace(pixels);
      // center-import: scale down if larger than canvas
      const scale = Math.min(1, doc.width / width, doc.height / height);
      const w = Math.round(width * scale);
      const h = Math.round(height * scale);
      // draw through an offscreen canvas scaled into position
      const src = document.createElement('canvas');
      src.width = width;
      src.height = height;
      src.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(pixels.buffer.slice(0)), width, height), 0, 0);
      const scaled = document.createElement('canvas');
      scaled.width = w;
      scaled.height = h;
      scaled.getContext('2d').drawImage(src, 0, 0, w, h);
      const img = scaled.getContext('2d').getImageData(0, 0, w, h);
      premultiplyInPlace(img.data);
      const x = Math.round((doc.width - w) / 2);
      const y = Math.round((doc.height - h) / 2);
      doc.undoManager.writePatch(layer, { x, y, w, h }, new Uint8Array(img.data.buffer.slice(0)));
      persistence.scheduleSave(artworkId, layer.id);
      refreshLayerThumbsSoon(layer.id);
      requestRender();
    },
  };

  // ---------------- UI creation ----------------
  const ui = createUiRoot(appRoot, {
    onUndo: () => doc?.undoManager.undo(),
    onRedo: () => doc?.undoManager.redo(),
    onFit: () => camera.fitToScreen(),
    onFlipView: () => toggleFlipView(),
    onTool: (tool) => setTool(tool),
    onSizeSlider: (f) => {
      sliderSizePx = fractionToSize(f);
      updateBrushCursor();
    },
    onOpacitySlider: (v) => {
      sliderOpacity = v;
    },
    getSizeFraction: () => sizeToFraction(sliderSizePx),
    getOpacity: () => sliderOpacity,
    getColor: () => store.get('settings').color,
    getPickerColor: () => slotColor(colorEditSlot),
    getColorSlot: () => colorEditSlot,
    onColorButton: (slot) => { colorEditSlot = slot === 'bg' ? 'bg' : 'fg'; },
    onSwapColors: () => swapColors(),
    getSwatches: () => DEFAULT_SWATCHES,
    onColor: (hex) => setColor(hex, { syncPicker: false }),
    getJitter: () => {
      const b = getActiveBrush();
      return { h: b.jitterH, s: b.jitterS, v: b.jitterV };
    },
    getGrid: () => store.get('grid'),
    setGrid: (partial) => store.set('grid', { ...store.get('grid'), ...partial }),
    onSelectionInvert: () => doc?.selection.invert(),
    onSelectionClear: () => doc?.selection.clear(),
    onSelectAll: () => doc?.selection.selectAll(),
    getSelectionMode: () => store.get('settings').selectionMode || 'replace',
    onSelectionMode: (mode) => {
      store.patch('settings', { selectionMode: mode });
      persistSettingsSoon();
    },
    brushPanelCtx,
    layersPanelCtx,
    alchemyPanelCtx,
    settingsPanelCtx,
    exportPanelCtx,
    getPinnedBrushes: () => pinnedIds,
    getBrushById: (id) => allBrushes().find((b) => b.id === id),
    getActiveBrushId: () => store.get('settings').activeBrushId,
    onSelectBrush: (id) => selectBrush(id),
    onOpenArtwork: (id) => openArtwork(id),
    onNewArtwork: (preset) => {
      if (preset.id === 'screen') {
        const size = resolveScreenFitSize(ctx.canvasCap);
        createArtwork({ width: size.width, height: size.height, name: 'Untitled' });
      } else {
        createArtwork({ width: preset.width, height: preset.height, name: preset.name });
      }
    },
    onDuplicateArtwork: async (id) => {
      const record = await persistence.loadArtwork(id);
      if (!record) return;
      const newId = `art-${Date.now().toString(36)}-dup`;
      // duplicate = import pixels into a fresh doc then save
      artworkId = newId;
      docName = `${record.meta.name || 'Untitled'} copy`;
      docCreatedAt = Date.now();
      setupDocument({ width: record.meta.width, height: record.meta.height });
      doc.layerManager.suspendUndo(() => {
        const restored = [];
        for (const { meta: lm } of record.layers) {
          const layer = doc.layerManager.insertRestoredLayer(lm, restored.length, null, null);
          layer.id = lm.id || layer.id;
          restored.push(layer);
        }
        const keepIds = new Set(restored.map((l) => l.id));
        for (const layer of [...doc.layerManager.layers]) {
          if (!keepIds.has(layer.id)) doc.layerManager.removeLayerSilent(layer.id);
        }
      });
      for (let i = 0; i < record.layers.length; i++) {
        const { meta: lm, blob } = record.layers[i];
        if (!blob) continue;
        const layer = doc.layerManager.getLayer(lm.id) || doc.layerManager.layers[i];
        if (!layer) continue;
        const { pixels } = await decodePng(blob);
        premultiplyInPlace(pixels);
        doc.undoManager.writePatch(layer, { x: 0, y: 0, w: doc.width, h: doc.height }, new Uint8Array(pixels.buffer.slice(0)));
        layer.dirtySinceSave = true;
      }
      persistence.scheduleSave(newId);
      refreshLayerThumbsSoon();
      refreshNavigatorSoon();
      ui.gallery.refresh();
      requestRender();
    },
    onDeleteArtwork: async (id) => {
      await persistence.deleteArtwork(id);
    },
    onRenameArtwork: async (id, name) => {
      const clean = String(name || '').trim().slice(0, 80);
      if (!clean) return;
      if (id === artworkId) {
        docName = clean;
        persistence.scheduleSave(id);
      }
      await persistence.renameArtwork(id, clean);
    },
    listArtworks: async () => {
      const list = await persistence.listArtworks();
      // attach thumb object urls
      const out = [];
      for (const art of list) {
        const blob = await persistence.loadThumbnail(art.id);
        out.push({ ...art, thumbUrl: blob ? URL.createObjectURL(blob) : null });
      }
      return out;
    },
  });

  // bind dynamic context pieces
  stylusRouter.uiStage = ui.uiStage;
  Object.defineProperty(layersPanelCtx, 'layerManager', { get: () => doc?.layerManager });
  installContextRecovery();

  // WebGL contexts can be dropped when mobile browsers background the tab.
  // GPU-only RenderTexture contents cannot be regenerated by Pixi after the
  // loss, so recovery reloads the newest persisted layer pixels instead of
  // pretending the blank textures are still the artwork. Input stays paused
  // until the user confirms that restore; this avoids destructive undo reads
  // or stroke bakes against an invalid framebuffer.
  function installContextRecovery() {
    const banner = document.createElement('div');
    banner.className = 'tp-context-banner';
    banner.setAttribute('role', 'alert');
    banner.hidden = true;
    const copy = document.createElement('div');
    copy.className = 'tp-context-copy';
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'tp-btn';
    action.dataset.ui = 'button';
    banner.append(copy, action);
    ui.uiStage.append(banner);

    let canRecover = false;
    let recovering = false;
    let failed = false;
    let canReload = false;
    let reloadTimer = null;

    window.addEventListener('tpaint:context-lost', () => {
      canRecover = false;
      recovering = false;
      failed = false;
      canReload = false;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        if (!contextIsLost || canRecover || failed) return;
        canReload = true;
        copy.textContent = 'Graphics did not recover automatically. Reloading keeps the last autosave.';
        action.textContent = 'Reload app';
        action.disabled = false;
      }, 8000);
      contextIsLost = true;
      input.enabled = false;
      input.reset();
      stroking = false;
      copy.textContent = 'Graphics context lost. Drawing is paused; the last autosave is safe.';
      action.textContent = 'Waiting for GPU…';
      action.disabled = true;
      banner.hidden = false;
    });

    window.addEventListener('tpaint:context-restored', () => {
      canRecover = true;
      canReload = false;
      if (reloadTimer) clearTimeout(reloadTimer);
      copy.textContent = 'Graphics recovered. Restore the last autosave to continue painting.';
      action.textContent = 'Restore artwork';
      action.disabled = false;
      banner.hidden = false;
    });

    action.addEventListener('click', async () => {
      if (failed || canReload) {
        location.reload();
        return;
      }
      if (!canRecover || recovering) return;
      recovering = true;
      action.disabled = true;
      copy.textContent = 'Restoring the last autosave…';
      try {
        const fallbackSize = doc ? { width: doc.width, height: doc.height } : null;
        let restoredDoc = false;
        let restoreError = null;
        if (artworkId) {
          try {
            restoredDoc = await openArtwork(artworkId, { forceReload: true });
          } catch (err) {
            restoreError = err;
          }
        }
        if (restoreError) throw restoreError;
        if (!restoredDoc && fallbackSize) {
          // A brand-new pristine document may not have reached IndexedDB yet.
          // It has no paint to lose, so recreate its blank document shell.
          setupDocument(fallbackSize);
          doc.undoManager.clear();
          camera.fitToScreen();
          refreshLayerThumbsSoon();
          refreshNavigatorSoon();
          requestRender();
        }
        contextIsLost = false;
        input.enabled = true;
        banner.hidden = true;
        requestRender();
      } catch (err) {
        console.error('[tpaint] context recovery failed', err);
        failed = true;
        input.enabled = false;
        copy.textContent = 'Automatic recovery failed. Reload tpaint to rebuild the renderer.';
        action.textContent = 'Reload app';
        action.disabled = false;
      } finally {
        recovering = false;
      }
    });
  }

  // ---------------- boot: restore or create ----------------
  const lastId = await idbGet(K.lastActive);
  let restored = false;
  if (lastId) {
    try {
      restored = await openArtwork(lastId);
    } catch (err) {
      console.warn('[tpaint] restore failed', err);
    }
  }
  if (!restored) {
    const size = resolveScreenFitSize(ctx.canvasCap);
    await createArtwork({ width: size.width, height: size.height, name: 'Untitled' });
  }
  // Startup choice: the gallery drawer opens on every boot so the user can
  // continue a previous artwork or start a new one from a size preset.
  // The screen-fit fallback doc underneath means closing it is safe too.
  const openGalleryOnBoot = () => ui.gallery.show();

  // Apply initial layout + tool + colors.
  const initialLayoutId = store.get('settings').layoutPresetId || pickDeviceDefaultLayout(window.innerWidth);
  settingsPanelCtx.applyLayout(initialLayoutId);
  setTool(doc.activeTool || 'brush');
  refreshSwatchButton();
  ui.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
  doc.gridOverlay.configure(store.get('grid'), doc.width, doc.height);
  updateTabletOverlays();
  doc.undoManager.onChange?.(false, false);

  openGalleryOnBoot();

  // Remove splash, start rendering.
  splash?.remove();
  requestRender();

  // Register service worker for offline repeat launches — PRODUCTION ONLY.
  // In dev the worker's cache-first handling of /src/*.js modules freezes
  // the app at whatever build was first cached (ignoreSearch even defeats
  // vite's ?t= busting), so dev sessions run increasingly stale code while
  // the source moves on. Worse: not registering is not enough once a worker
  // controls the origin, so dev actively unregisters workers and purges
  // their caches to guarantee the live source is what executes.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    if (import.meta.env.PROD) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    } else {
      navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) reg.unregister();
      }).catch(() => {});
      if (window.caches) {
        caches.keys().then((keys) => {
          for (const key of keys) caches.delete(key);
        }).catch(() => {});
      }
    }
  }

  // ---------------- helpers ----------------
  function persistSettingsSoon() {
    clearTimeout(settingsTimer);
    settingsTimer = setTimeout(() => idbSet(K.settings, store.get('settings')), 500);
  }
  function persistBrushesSoon() {
    clearTimeout(brushesTimer);
    brushesTimer = setTimeout(() => idbSet(K.brushes, customBrushes), 500);
  }

  window.__tpaint = {
    store, camera, getDoc: () => doc, renderer, openArtwork, createArtwork,
    setColor: (hex) => setColor(hex),
    ready: true,
    cameraState: () => ({ x: camera.x, y: camera.y, scale: camera.scale, rotation: camera.effectiveRotation, rawRotation: camera.rotation, flipX: camera.flipX }),
    inputEnabled: () => input.enabled,
    undo: () => doc?.undoManager.undo(),
    redo: () => doc?.undoManager.redo(),
    layerCount: () => doc?.layerManager.layers.length ?? 0,
    addLayer: () => {
      const layer = doc.layerManager.addLayer();
      requestRender();
      return layer.id;
    },
    saveNow: async () => { persistence.scheduleSave(artworkId); await persistence._flush(); },
    probePaintedPixels: () => {
      if (!doc) return 0;
      const layer = doc.layerManager.activeLayer;
      if (!layer) return 0;
      const gl = renderer.gl;
      const w = Math.max(1, Math.floor(doc.width / 2)), h = Math.max(1, Math.floor(doc.height / 3));
      // sample the canvas center block; Pixi render textures store rows top-down
      const renderTarget = renderer.renderTarget.getRenderTarget(layer.texture);
      const glTarget = renderer.renderTarget.getGpuRenderTarget(renderTarget);
      gl.bindFramebuffer(gl.FRAMEBUFFER, glTarget.resolveTargetFramebuffer);
      const buf = new Uint8Array(4 * w * h);
      gl.readPixels(Math.floor(doc.width / 4), Math.floor(doc.height / 3), w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      let painted = 0;
      // Layers start paper-white, so "painted" means non-white, not merely
      // non-transparent: count pixels that differ from the white ground.
      for (let i = 0; i < buf.length; i += 4) {
        if (!(buf[i] === 255 && buf[i + 1] === 255 && buf[i + 2] === 255) && buf[i + 3] > 0) painted++;
      }
      return painted;
    },
  };
}

/** Premultiply RGBA pixel data in place (canvas/ImageData are straight alpha). */
function premultiplyInPlace(data) {
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a === 255 || a === 0) continue;
    const f = a / 255;
    data[i] = Math.round(data[i] * f);
    data[i + 1] = Math.round(data[i + 1] * f);
    data[i + 2] = Math.round(data[i + 2] * f);
  }
}
