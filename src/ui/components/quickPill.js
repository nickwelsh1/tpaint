// Quick-Pill: the primary 4-slot tool hub (Brush+Color / Eraser / Alchemy /
// Layers) plus selection tools. Morphs into a dockable rail on desktop.
import { el, iconBtn, icon } from '../dom.js';

export function createQuickPill({ onTool, onOpenSheet, onColorButton }) {
  const buttons = new Map();

  function toolBtn(id, iconId, title) {
    const btn = iconBtn(iconId, {
      title,
      cls: `tp-btn--${id}`,
      onClick: () => onTool?.(id),
    });
    btn.setAttribute('aria-pressed', 'false');
    buttons.set(id, btn);
    return btn;
  }

  // Separate Brush and Color picker buttons so neither is cramped.
  const brushBtn = el('button', {
    class: 'tp-btn tp-btn--brush',
    type: 'button',
    title: 'Brush & presets (B)',
    'aria-label': 'Brush & presets',
    'aria-pressed': 'false',
    'data-ui': 'button',
  }, [icon('brush')]);
  brushBtn.addEventListener('click', () => {
    onTool?.('brush');
    onOpenSheet?.('brush');
  });
  buttons.set('brush', brushBtn);

  // Split disc: foreground left, background right (Photoshop-style). Tap a
  // half to edit THAT colour in the picker; X swaps them.
  const colorDotFg = el('span', { class: 'tp-swatch-half tp-swatch-half--fg' });
  const colorDotBg = el('span', { class: 'tp-swatch-half tp-swatch-half--bg' });
  const colorDot = el('span', { class: 'tp-swatch-dot tp-swatch-dot--split' }, [colorDotBg, colorDotFg]);
  const colorBtn = el('button', {
    class: 'tp-btn tp-btn--color',
    type: 'button',
    title: 'Color picker — left half foreground, right half background (X swaps)',
    'aria-label': 'Color picker',
    'data-ui': 'button',
  }, [colorDot]);
  colorBtn.addEventListener('click', (e) => {
    const r = colorBtn.getBoundingClientRect();
    const slot = (e.clientX - r.left) < r.width / 2 ? 'fg' : 'bg';
    onColorButton?.(slot);
  });

  const pill = el('div', { class: 'tp-pill tp-widget tp-quickpill', dataset: { ui: 'quickpill' } }, [
    brushBtn,
    colorBtn,
    toolBtn('eraser', 'eraser', 'Eraser (E)'),
    toolBtn('alchemy', 'alchemy', 'Alchemy generative tools (A)'),
    toolBtn('select-rect', 'select-rect', 'Rectangle select (M)'),
    toolBtn('fill', 'fill-drip', 'Fill (G)'),
    toolBtn('eyedropper', 'eyedropper', 'Eyedropper (I) — tap canvas to pick, or long-press while painting'),
    toolBtn('wand', 'wand', 'Magic wand (W)'),
    el('button', {
      class: 'tp-btn tp-btn--layers',
      type: 'button',
      title: 'Layers',
      'aria-label': 'Layers',
      'data-ui': 'button',
      onclick: () => onOpenSheet?.('layers'),
    }, [icon('layers')]),
    el('button', {
      class: 'tp-btn tp-btn--settings',
      type: 'button',
      title: 'Settings',
      'aria-label': 'Settings',
      'data-ui': 'button',
      onclick: () => onOpenSheet?.('settings'),
    }, [icon('settings')]),
  ]);

  return {
    el: pill,
    setActiveTool(tool) {
      for (const [id, btn] of buttons) {
        const active = id === tool;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
    },
    setColor(hex) {
      colorDotFg.style.background = hex;
    },
    setSwatches(fg, bg) {
      colorDotFg.style.background = fg;
      colorDotBg.style.background = bg;
    },
  };
}
