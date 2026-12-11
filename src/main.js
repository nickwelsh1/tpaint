// tpaint bootstrap + engine orchestration.
// Cold start order: restore persisted artwork -> init Pixi -> mount UI.
import './ui/styles/tokens.css';
import './ui/styles/layout.css';
import './ui/styles/components.css';
import { Sprite, Graphics, Container } from 'pixi.js';
import { createAppContext } from './engine/appContext.js';
import { Camera } from './engine/camera.js';
import { LayerManager } from './engine/layerManager.js';
import { BakePipeline } from './engine/bakePipeline.js';
import { UndoManager } from './engine/undoManager.js';
import { createProceduralTextures } from './engine/brushes/textureFactory.js';
import { createBrushShader } from './engine/brushes/brushShader.js';
import { StampBatcher } from './engine/brushes/stampBatcher.js';
import { BrushEngine } from './engine/brushes/brushEngine.js';
import { AlchemyEngine } from './engine/alchemy/alchemyEngine.js';
import { symmetricCopies } from './engine/alchemy/symmetry.js';
import { SelectionManager } from './engine/selection/selectionManager.js';
import { MarchingAntsOverlay } from './engine/selection/marchingAntsFilter.js';
import { GridOverlay } from './engine/grid/gridOverlay.js';
import { snapToGrid } from './engine/grid/gridSnap.js';
import { InputController } from './input/inputController.js';
import { GestureRecognizer } from './input/gestureRecognizer.js';
import { StylusRouter } from './input/stylusRouter.js';
import { KeyboardShortcuts } from './input/keyboardShortcuts.js';
import { createStore } from './state/store.js';
import {
  DEFAULT_BRUSHES, DEFAULT_SWATCHES, DEFAULT_TABLET, DEFAULT_GRID,
  DEFAULT_SYMMETRY, DEFAULT_ALCHEMY, DEFAULT_SETTINGS, PINNED_DEFAULT,
  resolveScreenFitSize,
} from './state/defaults.js';
import { getBuiltinLayout, migrateLayout, pickDeviceDefaultLayout } from './state/layoutSchema.js';
import { createUiRoot } from './ui/uiRoot.js';
import { Persistence, K, idbGet, idbSet } from './storage/persistence.js';
import { exportRaster, exportThumbnail, compositeFlat, textureToCanvas, downloadBlob, loadImageFile } from './io/rasterIo.js';
import { exportArtpack, importArtpack, encodeLayerPng, decodePng } from './io/artpackIo.js';
import { exportPsd } from './io/psdExport.js';
import { hexToRgb } from './engine/brushes/colorMath.js';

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

  // Procedural textures shared across documents.
  const textures = createProceduralTextures();

  // ---------------- document setup ----------------
  function setupDocument({ width, height, meta = null }) {
    // Teardown previous document GPU resources.
    if (doc) {
      for (const layer of doc.layerManager.layers) {
        layer.sprite.destroy();
        layer.texture.destroy(true);
      }
      doc.bakePipeline.destroy();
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

    const undoManager = new UndoManager({ renderer, layerManager, maxSteps: store.get('settings').undoSteps });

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
      layerManager, bakePipeline, undoManager, selection,
      brushShader, batcher, brushEngine, alchemyEngine, strokeContainer,
      gridOverlay, ants, pivot,
      activeTool: store.get('settings').activeTool || 'brush',
    };
    alchemyEngine.setSymmetry(store.get('symmetry'));

    // Selection changes toggle ants overlay.
    selection.onChange = (active) => {
      ants.setVisible(active);
      ants.setMaskTexture(active ? selection.texture : null);
      requestRender();
    };

    doc.undoManager.onChange = (canUndo, canRedo) => {
      ui?.topPill.setUndoRedo(canUndo, canRedo);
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

  // Slider state: size fraction maps 1..128px exponentially-ish.
  let sliderSizePx = store.get('settings').brushSize || 24;
  let sliderOpacity = 1;

  function fractionToSize(f) {
    return Math.max(1, Math.round(Math.pow(128, f)));
  }
  function sizeToFraction(px) {
    return Math.min(1, Math.max(0.02, Math.log(Math.max(1, px)) / Math.log(128)));
  }

  // ---------------- stroke coordination ----------------
  let stroking = false;
  let strokeIsAlchemy = false;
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
      doc.alchemyEngine.beginStroke(alchemy, currentColor(), p);
    } else {
      doc.brushEngine.beginStroke(getEffectiveBrush(), currentColor(), p);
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
      }
    }
    flushStroke();
  }

  function strokeEnd({ cancelled } = {}) {
    if (!doc) return;
    if (selectDrag) {
      if (!cancelled) finishMarquee();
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
    doc.undoManager.captureStrokePatch(layer, 'before');
    doc.bakePipeline.bake(layer, { erase, alphaLock: layer.alphaLock });
    doc.undoManager.captureStrokePatch(layer, 'after');
    doc.undoManager.endStrokeCapture();

    doc.bakePipeline.wetSprite.visible = false;
    persistence.scheduleSave(artworkId, layer.id);
    refreshLayerThumbsSoon();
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
  function finishMarquee() {
    const pts = selectDrag.points;
    if (selectDrag.tool === 'select-rect') {
      const a = pts[0];
      const b = pts[pts.length - 1];
      if (Math.abs(b.x - a.x) <= 1 || Math.abs(b.y - a.y) <= 1) {
        doc.selection.clear();
        return;
      }
      doc.selection.selectRect(a.x, a.y, b.x, b.y);
    } else {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      if (pts.length < 3 || (maxX - minX) <= 1 || (maxY - minY) <= 1) {
        doc.selection.clear();
        return;
      }
      doc.selection.selectLasso(pts);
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
      fillActiveLayer(layer);
    }
  }

  function fillActiveLayer(layer) {
    // Fill through the wet pipeline so selection + alpha lock apply.
    const color = currentColor();
    const rgb = hexToRgb(color);
    const g = new Graphics();
    g.rect(0, 0, doc.width, doc.height).fill({ color: (rgb.r << 16) | (rgb.g << 8) | rgb.b, alpha: sliderOpacity });
    doc.undoManager.beginStroke();
    doc.undoManager.expandDirty(doc.width / 2, doc.height / 2, Math.max(doc.width, doc.height));
    renderer.render({ container: g, target: doc.bakePipeline.wetTexture, clear: true });
    doc.undoManager.captureStrokePatch(layer, 'before');
    doc.bakePipeline.bake(layer, { erase: false, alphaLock: layer.alphaLock });
    doc.undoManager.captureStrokePatch(layer, 'after');
    doc.undoManager.endStrokeCapture();
    g.destroy();
    persistence.scheduleSave(artworkId, layer.id);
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
      setColor(hex);
    }
  }

  function setColor(hex) {
    store.patch('settings', { color: hex });
    ui?.quickPill.setColor(hex);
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
    if (!doc) return;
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
  keys.onUndo = () => doc?.undoManager.undo();
  keys.onRedo = () => doc?.undoManager.redo();
  keys.onFit = () => camera.fitToScreen();
  keys.onZoom = (factor) => camera.pinchAt(camera.viewW / 2, camera.viewH / 2, factor, 0);
  keys.onFlipView = () => toggleFlipView();
  keys.onHelp = () => ui?.sheets.open('help');
  keys.onEscape = () => ui?.sheets.close();
  keys.onZen = () => ui?.zen();
  keys.onBrushSize = (dir) => {
    sliderSizePx = Math.min(128, Math.max(1, sliderSizePx + dir * Math.max(1, sliderSizePx * 0.12)));
    ui?.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
    updateBrushCursor();
  };
  keys.onSelectAll = () => doc?.selection.selectAll();
  keys.onDeselect = () => doc?.selection.clear();
  keys.onDeleteLayer = () => {
    if (doc && doc.activeTool) {
      // delete key = clear active layer content selection-safe
    }
  };
  keys.onSpacePan = (active) => input.setSpacePan(active);
  keys.onAltEyedropper = () => {};

  function setTool(tool) {
    if (!doc) return;
    doc.activeTool = tool;
    store.patch('settings', { activeTool: tool });
    ui?.quickPill.setActiveTool(tool);
    doc.pivot.setVisible(!!store.get('symmetry').enabled && tool === 'alchemy');
    updateBrushCursor();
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
    const area = stylusRouter.getActiveArea();
    ui.setGuideRect(t.enabled && t.showActiveArea ? area : null);
    ui.setActiveArea(t.enabled && t.constrainUi ? area : null);
  }

  // ---------------- persistence ----------------
  const persistence = new Persistence();
  persistence.encodeLayer = async (id, layer) => {
    const bytes = await encodeLayerPng(renderer, layer.texture, doc.width, doc.height);
    return new Blob([bytes], { type: 'image/png' });
  };
  persistence.getDirtyLayers = () => {
    if (!doc) return [];
    return doc.layerManager.layers.filter((l) => l.dirtySinceSave).map((l) => ({ id: l.id }));
  };
  persistence.encodeLayer = async (id, layerIdOrLayer) => {
    const layer = typeof layerIdOrLayer === 'object' ? layerIdOrLayer : doc.layerManager.getLayer(layerIdOrLayer);
    if (!layer || !doc) return null;
    const bytes = await encodeLayerPng(renderer, layer.texture, doc.width, doc.height);
    return new Blob([bytes], { type: 'image/png' });
  };
  persistence.getDirtyLayers = () => {
    if (!doc) return [];
    return doc.layerManager.layers.filter((l) => l.dirtySinceSave);
  };
  persistence.markLayerClean = (id, layerId) => {
    const layer = doc?.layerManager.getLayer(layerId);
    if (layer) layer.dirtySinceSave = false;
  };
  persistence.encodeThumb = async () => {
    if (!doc) return null;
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

  async function openArtwork(id) {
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
    await discardIfPristine();
    docHasContent = false;
    artworkId = `art-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    docName = name || 'Untitled';
    docCreatedAt = Date.now();
    setupDocument({ width, height });
    await idbSet(K.lastActive, artworkId);
    persistence.scheduleSave(artworkId, doc.layerManager.layers[0]?.id);
    refreshNavigatorSoon();
    requestRender();
  }

  let navTimer = null;
  function refreshNavigatorSoon() {
    if (navTimer || !doc || !ui) return;
    navTimer = setTimeout(() => {
      navTimer = null;
      if (!doc || !ui?.layout?.visibleWidgets?.navigator) return;
      const flat = compositeFlat(renderer, doc.layerManager, doc.width, doc.height);
      const canvas = textureToCanvas(renderer, flat, doc.width, doc.height);
      flat.destroy(true);
      ui.updateNavigator(canvas, doc.width, doc.height);
    }, 180);
  }

  // ---------------- thumbnails ----------------
  const layerThumbs = new Map();
  let thumbTimer = null;
  function refreshLayerThumbsSoon() {
    if (thumbTimer) return;
    thumbTimer = setTimeout(async () => {
      thumbTimer = null;
      if (!doc) return;
      for (const layer of doc.layerManager.layers) {
        const canvas = textureToCanvas(renderer, layer.texture, doc.width, doc.height);
        const small = document.createElement('canvas');
        small.width = 44;
        small.height = 44;
        small.getContext('2d').drawImage(canvas, 0, 0, 44, 44);
        layerThumbs.set(layer.id, small);
      }
    }, 900);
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
  const brushPanelCtx = {
    getBrushes: allBrushes,
    getActiveBrush,
    setActiveBrush: (id) => selectBrush(id),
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
    getSwatches: () => DEFAULT_SWATCHES,
    onColor: (hex) => setColor(hex),
    getJitter: () => {
      const b = getActiveBrush();
      return { h: b.jitterH, s: b.jitterS, v: b.jitterV };
    },
    getGrid: () => store.get('grid'),
    setGrid: (partial) => store.set('grid', { ...store.get('grid'), ...partial }),
    onSelectionInvert: () => doc?.selection.invert(),
    onSelectionClear: () => doc?.selection.clear(),
    onSelectAll: () => doc?.selection.selectAll(),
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
      ui.gallery.refresh();
      requestRender();
    },
    onDeleteArtwork: async (id) => {
      await persistence.deleteArtwork(id);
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
  ui.quickPill.setColor(currentColor());
  ui.edgeSliders.sizeSlider.set(sizeToFraction(sliderSizePx));
  doc.gridOverlay.configure(store.get('grid'), doc.width, doc.height);
  updateTabletOverlays();
  doc.undoManager.onChange?.(false, false);

  openGalleryOnBoot();

  // Remove splash, start rendering.
  splash?.remove();
  requestRender();

  // Register service worker for offline repeat launches.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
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
    ready: true,
    cameraState: () => ({ x: camera.x, y: camera.y, scale: camera.scale, rotation: camera.effectiveRotation, rawRotation: camera.rotation, flipX: camera.flipX }),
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
      for (let i = 3; i < buf.length; i += 4) if (buf[i] > 0) painted++;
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
