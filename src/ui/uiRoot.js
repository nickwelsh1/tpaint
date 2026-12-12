// UI root: mounts the HTML/CSS overlay stage, composes widgets per layout
// preset JSON, manages zen mode and active-area constraining.
import { el, icon } from './dom.js';
import { ensureSprite } from './icons/iconHelper.js';
import { SheetManager } from './components/sheetManager.js';
import { createTopPill } from './components/topPill.js';
import { createQuickPill } from './components/quickPill.js';
import { createEdgeSliders } from './components/edgeSliders.js';
import { createSelectionGridBar } from './components/selectionGridBar.js';
import { buildBrushPanel } from './components/brushPanel.js';
import { buildLayersPanel } from './components/layersPanel.js';
import { buildAlchemyPanel } from './components/alchemyPanel.js';
import { buildSettingsPanel } from './components/layoutSettings.js';
import { buildExportPanel } from './components/exportModal.js';
import { initTooltipFlash } from './tooltipFlash.js';
import { buildHelpPanel } from './components/helpPanel.js';
import { createColorPicker } from './components/colorPicker.js';
import { createGallery } from './components/galleryDrawer.js';
import { validateLayout, getBuiltinLayout } from '../state/layoutSchema.js';

export function createUiRoot(appRoot, ctx) {
  ensureSprite();
  initTooltipFlash();

  const uiStage = el('div', { id: 'ui-stage' });
  appRoot.append(uiStage);

  const sheets = new SheetManager(uiStage);

  // --- widgets ---
  const topPill = createTopPill({
    onGallery: () => gallery.show(),
    onUndo: () => ctx.onUndo?.(),
    onRedo: () => ctx.onRedo?.(),
    onFit: () => ctx.onFit?.(),
    onFlipView: () => ctx.onFlipView?.(),
    onZen: () => zen(),
  });

  const quickPill = createQuickPill({
    onTool: (tool) => {
      ctx.onTool?.(tool);
      if (tool === 'alchemy') sheets.open('alchemy');
    },
    onOpenSheet: (id) => sheets.open(id),
    onColorButton: (slot) => {
      ctx.onColorButton?.(slot);
      sheets.open('color');
    },
  });

  const edgeSliders = createEdgeSliders({
    onSize: (v) => ctx.onSizeSlider?.(v),
    onOpacity: (v) => ctx.onOpacitySlider?.(v),
    initialSize: ctx.getSizeFraction?.() ?? 0.3,
    initialOpacity: ctx.getOpacity?.() ?? 1,
  });

  const selBar = createSelectionGridBar({
    onTool: (t) => ctx.onTool?.(t),
    onInvert: () => ctx.onSelectionInvert?.(),
    onDeselect: () => ctx.onSelectionClear?.(),
    onSelectAll: () => ctx.onSelectAll?.(),
    getGrid: ctx.getGrid,
    setGrid: ctx.setGrid,
    getSelectionMode: ctx.getSelectionMode,
    onSelectionMode: ctx.onSelectionMode,
  });

  // Pinned brushes strip.
  const pinnedStrip = el('div', { class: 'tp-pill tp-widget tp-pinned-strip', dataset: { ui: 'pinned' } });
  function renderPinned() {
    pinnedStrip.textContent = '';
    const ids = ctx.getPinnedBrushes?.() || [];
    for (const id of ids.slice(0, 8)) {
      const brush = ctx.getBrushById?.(id);
      if (!brush) continue;
      const active = brush.id === ctx.getActiveBrushId?.();
      const btn = el('button', {
        class: `tp-btn tp-pinned-strip__btn tp-pinned-strip__btn--${brush.id}${active ? ' is-active' : ''}`,
        type: 'button',
        title: brush.name,
        'aria-label': brush.name,
        'aria-pressed': active ? 'true' : 'false',
        'data-ui': 'button',
      }, [icon(brush.icon || 'brush')]);
      btn.addEventListener('click', () => ctx.onSelectBrush?.(brush.id));
      pinnedStrip.append(btn);
    }
    const visible = currentLayout ? currentLayout.visibleWidgets.pinnedBrushes : true;
    pinnedStrip.style.display = visible && ids.length ? '' : 'none';
  }

  // --- sheet registration ---
  let activeColorPicker = null;
  sheets.register('brush', {
    title: 'Brush',
    // In narrow bottom-sheet mode the sheet covers the bottom pinned strip,
    // so the panel carries its own copy of the pinned row at the top; on
    // desktop floating palettes the strip remains visible and is not duped.
    build: (body) => buildBrushPanel(body, {
      ...ctx.brushPanelCtx,
      showPinnedRow: () => !sheets._isWide(),
    }),
  });
  sheets.register('color', {
    title: 'Color',
    dock: 'left',
    build: (body) => {
      activeColorPicker = createColorPicker({
        initial: ctx.getPickerColor?.() ?? ctx.getColor(),
        swatches: ctx.getSwatches(),
        onColor: (hex) => ctx.onColor?.(hex),
        slot: ctx.getColorSlot?.() || 'fg',
        onSwap: () => ctx.onSwapColors?.(),
      });
      body.append(activeColorPicker.el);
    },
    onClose: () => { activeColorPicker = null; },
  });
  let activeLayersPanel = null;
  sheets.register('layers', {
    title: 'Layers',
    build: (body) => {
      activeLayersPanel = buildLayersPanel(body, {
        ...ctx.layersPanelCtx,
        narrowRows: () => !sheets._isWide(),
      });
    },
  });
  sheets.register('alchemy', {
    title: 'Alchemy & Symmetry',
    build: (body) => buildAlchemyPanel(body, ctx.alchemyPanelCtx),
  });
  sheets.register('settings', {
    title: 'Settings',
    build: (body) => buildSettingsPanel(body, ctx.settingsPanelCtx),
  });
  sheets.register('export', {
    title: 'Export & Import',
    build: (body) => buildExportPanel(body, ctx.exportPanelCtx),
  });
  sheets.register('help', {
    title: 'Help & Shortcuts',
    build: (body) => buildHelpPanel(body),
  });

  const gallery = createGallery({
    uiStage,
    onOpen: (id) => ctx.onOpenArtwork?.(id),
    onNew: (preset) => ctx.onNewArtwork?.(preset),
    onDuplicate: (id) => ctx.onDuplicateArtwork?.(id),
    onDelete: (id) => ctx.onDeleteArtwork?.(id),
    onRename: (id, name) => ctx.onRenameArtwork?.(id, name),
    listArtworks: ctx.listArtworks,
  });

  // --- regions ---
  const regionTopLeft = el('div', { class: 'tp-region tp-region-topleft' }, [topPill.el]);
  const regionBottom = el('div', { class: 'tp-region tp-region-bottomcenter' }, [quickPill.el]);
  const regionSliderLeft = el('div', { class: 'tp-region tp-region-edge-left' });
  const regionSliderRight = el('div', { class: 'tp-region tp-region-edge-right' });
  const regionSelBar = el('div', { class: 'tp-region tp-region-selbar' }, [selBar.el]);
  const regionPinned = el('div', { class: 'tp-region tp-region-bottomcenter', style: { bottom: 'calc(74px + var(--sab))' } }, [pinnedStrip]);

  uiStage.append(regionTopLeft, regionBottom, regionSliderLeft, regionSliderRight, regionSelBar, regionPinned);

  // Export + Help buttons in top-right pill.
  const exportBtn = el('button', {
    class: 'tp-btn tp-btn--export',
    type: 'button',
    title: 'Export & import',
    'data-ui': 'button',
    onclick: () => sheets.open('export'),
  }, [icon('export')]);
  const helpBtn = el('button', {
    class: 'tp-btn tp-btn--help',
    type: 'button',
    title: 'Help & shortcuts (?)',
    'data-ui': 'button',
    onclick: () => sheets.open('help'),
  }, [icon('help')]);
  const regionTopRight = el('div', {
    class: 'tp-region',
    style: { top: 'calc(10px + var(--sat))', right: 'calc(10px + var(--sar))' },
  }, [el('div', { class: 'tp-pill tp-widget tp-topright-pill' }, [exportBtn, helpBtn])]);
  uiStage.append(regionTopRight);

  // Top-right artwork navigator preview (toggleable in Settings).
  const navCanvas = el('canvas', { width: 112, height: 84 });
  const navigatorBox = el('div', {
    class: 'tp-navigator tp-widget',
    title: 'Artwork preview (click to fit to screen)',
    'data-ui': 'navigator',
    onclick: () => ctx.onFit?.(),
  }, [navCanvas]);
  navigatorBox.style.display = 'none';
  uiStage.append(navigatorBox);

  function updateNavigator(srcCanvas, docW, docH) {
    if (!srcCanvas || !docW || !docH) return;
    const maxEdge = 112;
    const scale = Math.min(maxEdge / docW, maxEdge / docH);
    const w = Math.max(24, Math.round(docW * scale));
    const h = Math.max(24, Math.round(docH * scale));
    if (navCanvas.width !== w || navCanvas.height !== h) {
      navCanvas.width = w;
      navCanvas.height = h;
    }
    const c2d = navCanvas.getContext('2d');
    c2d.clearRect(0, 0, w, h);
    c2d.drawImage(srcCanvas, 0, 0, w, h);
  }

  function syncColor(hex) {
    activeColorPicker?.setHex(hex, { emit: false });
  }

  function setSelectionContext(active) {
    selectionContextActive = !!active;
    syncSelectionBarVisibility();
  }

  // --- layout application ---
  let currentLayout = null;
  let selectionContextActive = false;

  function syncSelectionBarVisibility() {
    const layoutVisible = !!currentLayout?.visibleWidgets?.selectionGridBar;
    selBar.el.classList.toggle('is-contextual', selectionContextActive && !layoutVisible);
    selBar.el.style.display = (selectionContextActive || layoutVisible) ? '' : 'none';
  }

  function applyLayout(layoutInput) {
    const layout = validateLayout(layoutInput) || getBuiltinLayout('phone-thumb');
    currentLayout = layout;
    document.documentElement.style.setProperty('--tp-scale', layout.scaleFactor);

    // dock position for the quick pill
    regionBottom.className = 'tp-region';
    if (layout.dockPosition === 'bottom-center') {
      regionBottom.classList.add('tp-region-bottomcenter');
    } else if (layout.dockPosition === 'left') {
      regionBottom.classList.add('tp-region-dock-left');
    } else if (layout.dockPosition === 'right') {
      regionBottom.classList.add('tp-region-dock-right');
    }

    // sliders edge
    const target = layout.sliderEdge === 'right' ? regionSliderRight : regionSliderLeft;
    const other = layout.sliderEdge === 'right' ? regionSliderLeft : regionSliderRight;
    if (edgeSliders.el.parentElement !== target) target.append(edgeSliders.el);
    other.classList.add('tp-hidden');
    target.classList.remove('tp-hidden');

    // widget visibility
    topPill.el.style.display = layout.visibleWidgets.topPill ? '' : 'none';
    quickPill.el.style.display = layout.visibleWidgets.quickPill ? '' : 'none';
    edgeSliders.el.style.display = layout.visibleWidgets.edgeSliders ? '' : 'none';
    syncSelectionBarVisibility();
    pinnedStrip.style.display = layout.visibleWidgets.pinnedBrushes ? '' : 'none';
    navigatorBox.style.display = layout.visibleWidgets.navigator ? '' : 'none';

    renderPinned();
  }

  // --- zen mode ---
  // Zen is toggled exclusively by on-screen buttons (top pill + this floating
  // exit affordance) and the Z key — never by multi-finger tap, which is
  // unreliable on iPadOS/Android where the OS reserves 4/5-finger gestures.
  // The exit button deliberately lives OUTSIDE the .tp-widget hiding rules:
  // it stays visible and clickable while zen is active so nobody gets trapped.
  let zenActive = false;
  const zenExitBtn = el('button', {
    class: 'tp-zen-exit',
    type: 'button',
    title: 'Exit zen mode (Z)',
    'aria-label': 'Exit zen mode',
    'data-ui': 'button',
    onclick: () => zen(),
  }, [icon('zen')]);
  uiStage.append(zenExitBtn);

  function zen() {
    zenActive = !zenActive;
    uiStage.classList.toggle('zen', zenActive);
    if (zenActive) sheets.close();
  }

  // --- active area constraining ---
  function setActiveArea(rect) {
    if (rect) {
      uiStage.style.setProperty('--active-x', `${rect.x}px`);
      uiStage.style.setProperty('--active-y', `${rect.y}px`);
      uiStage.style.setProperty('--active-w', `${rect.w}px`);
      uiStage.style.setProperty('--active-h', `${rect.h}px`);
    } else {
      uiStage.style.setProperty('--active-x', '0px');
      uiStage.style.setProperty('--active-y', '0px');
      uiStage.style.setProperty('--active-w', '100%');
      uiStage.style.setProperty('--active-h', '100%');
    }
  }

  // Calibration overlay guide element (owned by main.js but styled here).
  const guide = el('div', { class: 'tp-calibration-guide tp-hidden' });
  document.body.append(guide);
  function setGuideRect(rect) {
    if (!rect) {
      guide.classList.add('tp-hidden');
      return;
    }
    guide.classList.remove('tp-hidden');
    guide.style.left = `${rect.x}px`;
    guide.style.top = `${rect.y}px`;
    guide.style.width = `${rect.w}px`;
    guide.style.height = `${rect.h}px`;
  }

  return {
    uiStage,
    sheets,
    gallery,
    topPill,
    quickPill,
    edgeSliders,
    selBar,
    applyLayout,
    renderPinned,
    // Repaint layer thumbs without nuking the panel: full sheet rebuilds
    // destroy open overflow menus and rename inputs. Falls back to a rebuild
    // when the layer stack structure no longer matches the rendered rows.
    refreshLayerThumbs() {
      if (!sheets.isOpen('layers')) return;
      if (!activeLayersPanel?.updateThumbs?.()) sheets.refresh('layers');
    },
    updateNavigator,
    syncColor,
    setSelectionContext,
    zen,
    setActiveArea,
    setGuideRect,
    get zenActive() { return zenActive; },
    get layout() { return currentLayout; },
  };
}
