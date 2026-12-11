// Selection + grid quick bar: marquee tools, invert/clear/deselect, grid
// type cycling and snap toggle. Sits above the quick pill when enabled.
import { el, iconBtn } from '../dom.js';

export function createSelectionGridBar({
  onTool, onInvert, onDeselect, onSelectAll,
  getGrid, setGrid,
  getSelectionMode, onSelectionMode,
}) {
  const gridBtn = iconBtn('grid-square', {
    title: 'Grid: tap to cycle type',
    cls: 'tp-grid-control tp-btn--grid-type',
    onClick: () => {
      const grid = getGrid();
      const order = ['square', 'iso', 'perspective'];
      const next = order[(order.indexOf(grid.type) + 1) % order.length];
      setGrid({ type: next, visible: true });
      syncGrid();
    },
  });
  const gridVisBtn = iconBtn('eye', {
    title: 'Toggle grid visibility',
    cls: 'tp-grid-control tp-btn--grid-vis',
    onClick: () => {
      const grid = getGrid();
      setGrid({ visible: !grid.visible });
      syncGrid();
    },
  });
  const snapBtn = iconBtn('snap', {
    title: 'Grid snapping',
    cls: 'tp-grid-control tp-btn--grid-snap',
    onClick: () => {
      const grid = getGrid();
      setGrid({ snap: !grid.snap, visible: true });
      syncGrid();
    },
  });

  function syncGrid() {
    const grid = getGrid();
    snapBtn.classList.toggle('is-active', !!grid.snap);
    gridVisBtn.classList.toggle('is-active', !!grid.visible);
    snapBtn.setAttribute('aria-pressed', grid.snap ? 'true' : 'false');
    gridVisBtn.setAttribute('aria-pressed', grid.visible ? 'true' : 'false');
    const icons = { square: 'grid-square', iso: 'grid-iso', perspective: 'grid-perspective' };
    gridBtn.querySelector('use')?.setAttribute('href', `#ico-${icons[grid.type] || 'grid-square'}`);
  }

  const modeWrap = el('div', { class: 'tp-selmode', dataset: { ui: 'segmented' } });
  const modeDefs = [
    ['replace', 'R', 'Replace selection'],
    ['add', '+', 'Add to selection (Shift)'],
    ['subtract', '−', 'Subtract from selection (Alt)'],
  ];
  const modeButtons = new Map();
  function syncMode() {
    const mode = getSelectionMode?.() || 'replace';
    for (const [id, btn] of modeButtons) {
      const active = id === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }
  for (const [id, label, title] of modeDefs) {
    const btn = el('button', {
      type: 'button',
      class: `tp-selmode-btn tp-selmode-btn--${id}`,
      title,
      'aria-label': title,
      'data-ui': 'button',
      text: label,
    });
    btn.addEventListener('click', () => {
      onSelectionMode?.(id);
      syncMode();
    });
    modeButtons.set(id, btn);
    modeWrap.append(btn);
  }
  syncMode();

  const bar = el('div', { class: 'tp-selbar tp-widget' }, [
    modeWrap,
    iconBtn('select-rect', { title: 'Rectangle marquee (M)', cls: 'tp-btn--select-rect', onClick: () => onTool?.('select-rect') }),
    iconBtn('lasso', { title: 'Freehand lasso (L)', cls: 'tp-btn--select-lasso', onClick: () => onTool?.('select-lasso') }),
    iconBtn('wand', { title: 'Magic wand (W)', cls: 'tp-btn--wand', onClick: () => onTool?.('wand') }),
    iconBtn('select-all', { title: 'Select all (Ctrl+A)', cls: 'tp-btn--select-all', onClick: () => onSelectAll?.() }),
    iconBtn('select-inverse', { title: 'Invert selection', cls: 'tp-btn--select-inverse', onClick: () => onInvert?.() }),
    iconBtn('close', { title: 'Deselect (Ctrl+D)', cls: 'tp-btn--deselect', onClick: () => onDeselect?.() }),
    gridBtn,
    gridVisBtn,
    snapBtn,
  ]);
  syncGrid();
  return { el: bar, syncMode };
}
