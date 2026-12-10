// Selection + grid quick bar: marquee tools, invert/clear/deselect, grid
// type cycling and snap toggle. Sits above the quick pill when enabled.
import { el, iconBtn } from '../dom.js';

export function createSelectionGridBar({
  onTool, onInvert, onDeselect, onSelectAll,
  getGrid, setGrid,
}) {
  const gridBtn = iconBtn('grid-square', {
    title: 'Grid: tap to cycle type',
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
    onClick: () => {
      const grid = getGrid();
      setGrid({ visible: !grid.visible });
      syncGrid();
    },
  });
  const snapBtn = iconBtn('snap', {
    title: 'Grid snapping',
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
    const icons = { square: 'grid-square', iso: 'grid-iso', perspective: 'grid-perspective' };
    gridBtn.querySelector('use')?.setAttribute('href', `#ico-${icons[grid.type] || 'grid-square'}`);
  }

  const bar = el('div', { class: 'tp-selbar tp-widget' }, [
    iconBtn('select-rect', { title: 'Rectangle marquee (M)', onClick: () => onTool?.('select-rect') }),
    iconBtn('lasso', { title: 'Freehand lasso (L)', onClick: () => onTool?.('select-lasso') }),
    iconBtn('wand', { title: 'Magic wand (W)', onClick: () => onTool?.('wand') }),
    iconBtn('select-all', { title: 'Select all (Ctrl+A)', onClick: () => onSelectAll?.() }),
    iconBtn('select-inverse', { title: 'Invert selection', onClick: () => onInvert?.() }),
    iconBtn('close', { title: 'Deselect (Ctrl+D)', onClick: () => onDeselect?.() }),
    gridBtn,
    gridVisBtn,
    snapBtn,
  ]);
  syncGrid();
  return { el: bar };
}
