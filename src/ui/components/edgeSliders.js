// Dual vertical touch sliders for brush size & opacity, docked to a screen
// edge. Auto-fade during active strokes. Desktop Alt/right-drag HUD ring.
import { el } from '../dom.js';

function vslider({ label, cls, initial, oninput, format }) {
  const fill = el('div', { class: 'tp-vslider-fill' });
  const valEl = el('span', { class: 'tp-vslider-val' });
  const box = el('div', {
    class: `tp-vslider ${cls}`,
    dataset: { ui: 'slider' },
    role: 'slider',
  }, [fill, el('span', { class: 'tp-vslider-label', text: label }), valEl]);

  let value = initial;
  let dragging = false;

  function render() {
    fill.style.height = `${Math.round(value * 100)}%`;
    valEl.textContent = format ? format(value) : `${Math.round(value * 100)}`;
  }
  function setFromEvent(e) {
    const rect = box.getBoundingClientRect();
    value = Math.min(1, Math.max(0, 1 - (e.clientY - rect.top) / rect.height));
    render();
    oninput?.(value);
  }
  box.addEventListener('pointerdown', (e) => {
    dragging = true;
    setFromEvent(e);
    e.stopPropagation();
    e.preventDefault();
  });
  window.addEventListener('pointermove', (e) => {
    if (dragging) setFromEvent(e);
  }, { passive: false });
  window.addEventListener('pointerup', () => { dragging = false; });
  window.addEventListener('pointercancel', () => { dragging = false; });
  render();

  return {
    el: box,
    set(v) {
      value = Math.min(1, Math.max(0, v));
      render();
    },
    get value() { return value; },
  };
}

export function createEdgeSliders({ onSize, onOpacity, initialSize = 0.3, initialOpacity = 1, formatSize = null }) {
  const sizeSlider = vslider({
    label: 'SIZE',
    cls: 'size',
    initial: initialSize,
    format: formatSize || ((f) => `${Math.max(1, Math.round(Math.pow(128, f)))}`),
    oninput: (v) => onSize?.(v),
  });
  const opacitySlider = vslider({
    label: 'OPA',
    cls: 'opacity',
    initial: initialOpacity,
    format: (v) => `${Math.round(v * 100)}%`,
    oninput: (v) => onOpacity?.(v),
  });

  const wrap = el('div', { class: 'tp-edge-sliders tp-widget' }, [sizeSlider.el, opacitySlider.el]);

  // Auto-fade while a stroke is in progress.
  let fadeTimer = null;
  function setStroking(active) {
    if (active) {
      wrap.classList.add('faded');
      if (fadeTimer) clearTimeout(fadeTimer);
    } else {
      fadeTimer = setTimeout(() => wrap.classList.remove('faded'), 450);
    }
  }

  // Desktop HUD ring element (shown during Alt / right-drag adjustments).
  const hudRing = el('div', { class: 'tp-hud-ring' });
  document.body.append(hudRing);

  function showHud(x, y, fraction, label) {
    hudRing.style.display = 'block';
    hudRing.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    hudRing.dataset.label = label;
    hudRing.style.borderColor = `color-mix(in srgb, var(--tp-accent) ${Math.round(30 + fraction * 65)}%, transparent)`;
  }
  function hideHud() {
    hudRing.style.display = 'none';
  }

  return {
    el: wrap,
    setStroking,
    sizeSlider,
    opacitySlider,
    showHud,
    hideHud,
  };
}
