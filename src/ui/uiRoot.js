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
import { createColorPicker } from './components/colorPicker.js';
import { createGallery } from './components/galleryDrawer.js';
import { validateLayout, getBuiltinLayout } from '../state/layoutSchema.js';

export function createUiRoot(appRoot, ctx) {
  ensureSprite();

  const uiStage = el('div', { id: 'ui-stage' });
  appRoot.append(uiStage);

  const sheets = new SheetManager(uiStage);

  // --- widgets ---
  const topPill = createTopPill({
    onGallery: () => gallery.show(),
    onUndo: () => ctx.onUndo?.(),
    onRedo: () => ctx.onRedo?.(),
    onFit: () => ctx.onFit?.(),
    onZen: () => zen(),
  });

  const quickPill = createQuickPill({
    onTool: (tool) => {
      ctx.onTool?.(tool);
      if (tool === 'alchemy') sheets.open('alchemy');
    },
    onOpenSheet: (id) => sheets.open(id),
    onColorButton: () => sheets.open('color'),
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
  });

  // Pinned brushes strip.
  const pinnedStrip = el('div', { class: 'tp-pill tp-widget', dataset: { ui: 'pinned' } });
  function renderPinned() {
    pinnedStrip.textContent = '';
    const ids = ctx.getPinnedBrushes?.() || [];
    for (const id of ids.slice(0, 8)) {
      const brush = ctx.getBrushById?.(id);
      if (!brush) continue;
      const btn = el('button', {
        class: `tp-btn${brush.id === ctx.getActiveBrushId?.() ? ' is-active' : ''}`,
        type: 'button',
        title: brush.name,
        'data-ui': 'button',
      }, [icon(brush.icon || 'brush')]);
      btn.addEventListener('click', () => ctx.onSelectBrush?.(brush.id));
      pinnedStrip.append(btn);
    }
    pinnedStrip.style.display = ids.length ? '' : 'none';
  }

  // --- sheet registration ---
  sheets.register('brush', {
    title: 'Brush',
    build: (body) => buildBrushPanel(body, ctx.brushPanelCtx),
  });
  sheets.register('color', {
    title: 'Color',
    build: (body) => {
      const picker = createColorPicker({
        initial: ctx.getColor(),
        swatches: ctx.getSwatches(),
        onColor: (hex) => ctx.onColor?.(hex),
        getJitter: ctx.getJitter,
      });
      body.append(picker.el);
    },
  });
  sheets.register('layers', {
    title: 'Layers',
    build: (body) => buildLayersPanel(body, ctx.layersPanelCtx),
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

  const gallery = createGallery({
    uiStage,
    onOpen: (id) => ctx.onOpenArtwork?.(id),
    onNew: (preset) => ctx.onNewArtwork?.(preset),
    onDuplicate: (id) => ctx.onDuplicateArtwork?.(id),
    onDelete: (id) => ctx.onDeleteArtwork?.(id),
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

  // Export button in top pill region (right side of screen).
  const exportBtn = el('button', {
    class: 'tp-btn',
    type: 'button',
    title: 'Export & import',
    'data-ui': 'button',
    onclick: () => sheets.open('export'),
  }, [icon('export')]);
  const regionTopRight = el('div', {
    class: 'tp-region',
    style: { top: 'calc(10px + var(--sat))', right: 'calc(10px + var(--sar))' },
  }, [el('div', { class: 'tp-pill tp-widget' }, [exportBtn])]);
  uiStage.append(regionTopRight);

  // --- layout application ---
  let currentLayout = null;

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
    selBar.el.style.display = layout.visibleWidgets.selectionGridBar ? '' : 'none';
    pinnedStrip.style.display = layout.visibleWidgets.pinnedBrushes ? '' : 'none';

    renderPinned();
  }

  // --- zen mode ---
  let zenActive = false;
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
      uiStage.style.setProperty('--active-w', '100vw');
      uiStage.style.setProperty('--active-h', '100dvh');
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
    zen,
    setActiveArea,
    setGuideRect,
    get zenActive() { return zenActive; },
    get layout() { return currentLayout; },
  };
}
