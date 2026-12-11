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

  const colorDot = el('span', { class: 'tp-swatch-dot' });
  const colorBtn = el('button', {
    class: 'tp-btn tp-btn--color',
    type: 'button',
    title: 'Color picker (Alt+click eyedropper)',
    'aria-label': 'Color picker',
    'data-ui': 'button',
  }, [colorDot]);
  colorBtn.addEventListener('click', () => onColorButton?.());

  const pill = el('div', { class: 'tp-pill tp-widget tp-quickpill', dataset: { ui: 'quickpill' } }, [
    brushBtn,
    colorBtn,
    toolBtn('eraser', 'eraser', 'Eraser (E)'),
    toolBtn('alchemy', 'alchemy', 'Alchemy generative tools (A)'),
    toolBtn('select-rect', 'select-rect', 'Rectangle select (M)'),
    toolBtn('fill', 'fill-drip', 'Fill (G)'),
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
      colorDot.style.background = hex;
    },
  };
}
