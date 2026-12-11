// Tiny DOM authoring helpers shared by all UI components.

/** Create an element: el('div', {class:'x', onclick, dataset, style}, children[]) */
export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2), value);
    } else if (key === 'dataset') {
      Object.assign(node.dataset, value);
    } else if (key === 'style' && typeof value === 'object') {
      Object.assign(node.style, value);
    } else if (key === 'value') {
      node.value = value;
    } else {
      node.setAttribute(key, value === true ? '' : value);
    }
  }
  for (const child of [].concat(children)) {
    if (child == null) continue;
    node.append(child);
  }
  return node;
}

/** SVG sprite reference icon. */
export function icon(id, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', `tp-icon ${cls}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#ico-${id}`);
  svg.append(use);
  return svg;
}

/** Icon button. */
export function iconBtn(iconId, { title = '', onClick = null, cls = '', toggle = false } = {}) {
  const btn = el('button', {
    class: `tp-btn ${cls}`.trim(),
    type: 'button',
    title,
    'aria-label': title,
    'data-ui': 'button',
    onclick: onClick || undefined,
  }, [icon(iconId)]);
  if (toggle) btn.dataset.toggle = 'true';
  return btn;
}

/** Labeled row for panels. */
export function row(labelText, control) {
  return el('div', { class: 'tp-row' }, [
    el('span', { class: 'tp-row-label', text: labelText }),
    control,
  ]);
}

function defaultSliderFormat(v, max, step) {
  if (max <= 1 && step < 1) return `${Math.round(v * 100)}%`;
  if (step < 1) return String(Number(v.toFixed(2)));
  return String(Math.round(v));
}

/** Range slider with numeric readout. Calls oninput(value). */
export function slider({ min = 0, max = 100, step = 1, value = 0, oninput, cls = '', format = null }) {
  const fmt = format || ((v) => defaultSliderFormat(v, max, step));
  const input = el('input', {
    type: 'range', min, max, step, value,
    class: `tp-range ${cls}`.trim(),
    'data-ui': 'slider',
    role: 'slider',
  });
  const readout = el('span', { class: 'tp-range-val', text: fmt(Number(value)) });
  input.addEventListener('input', () => {
    const n = Number(input.value);
    readout.textContent = fmt(n);
    oninput?.(n);
  });
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  return el('div', { class: 'tp-range-wrap' }, [input, readout]);
}

/** Number input. */
export function numInput({ min = 0, max = 9999, step = 1, value = 0, onchange, cls = '' }) {
  const input = el('input', {
    type: 'number', min, max, step, value,
    class: `tp-num ${cls}`.trim(),
    inputmode: 'decimal',
  });
  input.addEventListener('change', () => onchange?.(Number(input.value)));
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  return input;
}

/** Checkbox toggle. */
export function toggle({ checked = false, onchange, label = '' }) {
  const input = el('input', { type: 'checkbox' });
  input.checked = !!checked;
  input.addEventListener('change', () => onchange?.(input.checked));
  input.addEventListener('pointerdown', (e) => e.stopPropagation());
  return el('label', { class: 'tp-toggle' }, [input, el('span', { class: 'tp-toggle-track' }), label ? el('span', { class: 'tp-toggle-label', text: label }) : null]);
}

/** Segmented control: options = [{id, icon?, label?}]. */
export function segmented({ options, value, onchange, cls = '' }) {
  const wrap = el('div', { class: `tp-segmented ${cls}`.trim(), 'data-ui': 'segmented' });
  const render = () => {
    wrap.textContent = '';
    for (const opt of options) {
      const btn = el('button', {
        type: 'button',
        class: `tp-seg-btn${opt.id === value ? ' is-active' : ''}`,
        title: opt.label || opt.id,
        'aria-pressed': opt.id === value ? 'true' : 'false',
        'data-ui': 'button',
      }, [opt.icon ? icon(opt.icon) : null, opt.label ? el('span', { text: opt.label }) : null]);
      btn.addEventListener('click', () => {
        value = opt.id;
        onchange?.(opt.id);
        render();
      });
      wrap.append(btn);
    }
  };
  render();
  wrap.setValue = (v) => { value = v; render(); };
  return wrap;
}

/**
 * Drag helper: pointer drag on handle invokes onmove(dx, dy, e) with
 * movement since drag start. Works with both native and synthetic events.
 */
export function makeDraggable(handle, { onstart, onmove, onend }) {
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  const down = (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    onstart?.(e);
    e.stopPropagation();
  };
  const move = (e) => {
    if (!dragging) return;
    onmove?.(e.clientX - lastX, e.clientY - lastY, e);
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const up = (e) => {
    if (!dragging) return;
    dragging = false;
    onend?.(e);
  };
  handle.addEventListener('pointerdown', down);
  window.addEventListener('pointermove', move, { passive: true });
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  return {
    destroy() {
      handle.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    },
  };
}
