// Heavypaint-style HSV color picker: saturation/value box + hue strip +
// HSL channel sliders, hex input, swatches + live jitter preview chips.
import { el } from '../dom.js';
import {
  hsvToHex, hexToHsv, hsvToRgb, rgbToHex, rgbToHsv, rgbToHsl, hslToRgb,
  createRng,
} from '../../engine/brushes/colorMath.js';

export function createColorPicker({ initial = '#e63946', swatches = [], onColor, getJitter }) {
  let hsv = hexToHsv(initial);
  let hsl = rgbToHsl(...rgbTuple(hsvToRgb(hsv.h, hsv.s, hsv.v)));

  function rgbTuple(rgb) {
    return [rgb.r, rgb.g, rgb.b];
  }

  function normalizeHex(value) {
    let h = String(value || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{3}$/i.test(h)) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (!/^[0-9a-f]{6}$/i.test(h)) return null;
    return `#${h.toLowerCase()}`;
  }

  function currentHex() {
    return hsvToHex(hsv.h, hsv.s, hsv.v);
  }

  // --- SV box: canvas-painted gradient ---
  const svCanvas = el('canvas', { width: 256, height: 189 });
  svCanvas.style.width = '100%';
  svCanvas.style.height = '100%';
  svCanvas.style.display = 'block';
  const svCursor = el('div', { class: 'tp-svbox-cursor' });
  const svBox = el('div', { class: 'tp-svbox', dataset: { ui: 'color-surface' } }, [svCanvas, svCursor]);

  function paintSv() {
    const ctx = svCanvas.getContext('2d');
    const w = svCanvas.width;
    const h = svCanvas.height;
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const s = x / w;
        const v = 1 - y / h;
        const c = hsvToRgb(hsv.h, s, v);
        const i = (y * w + x) * 4;
        img.data[i] = c.r;
        img.data[i + 1] = c.g;
        img.data[i + 2] = c.b;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function positionCursors() {
    svCursor.style.left = `${hsv.s * 100}%`;
    svCursor.style.top = `${(1 - hsv.v) * 100}%`;
  }

  // --- hue bar ---
  const hueCursor = el('div', { class: 'tp-huebar-cursor' });
  const hueBar = el('div', { class: 'tp-huebar', dataset: { ui: 'color-surface' } }, [hueCursor]);

  function positionHue() {
    hueCursor.style.left = `${hsv.h * 100}%`;
  }

  // --- hex input + current color chip ---
  const hexInput = el('input', {
    class: 'tp-text-input tp-hex-input',
    value: currentHex(),
    maxlength: 7,
    spellcheck: 'false',
    'data-ui': 'input',
    'aria-label': 'Hex color',
  });
  const colorChip = el('div', { class: 'tp-color-chip' });
  const hexRow = el('div', { class: 'tp-hex-row' }, [
    colorChip,
    hexInput,
    el('span', { class: 'tp-hex-hint', text: 'hex' }),
  ]);

  function syncHexUi() {
    const hex = currentHex();
    colorChip.style.background = hex;
    if (document.activeElement !== hexInput) hexInput.value = hex;
    hexInput.removeAttribute('aria-invalid');
  }

  function applyHexInput() {
    if (setHex(hexInput.value)) {
      hexInput.blur();
    } else {
      hexInput.setAttribute('aria-invalid', 'true');
    }
  }
  hexInput.addEventListener('change', applyHexInput);
  hexInput.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') applyHexInput();
    if (e.key === 'Escape') {
      hexInput.value = currentHex();
      hexInput.removeAttribute('aria-invalid');
      hexInput.blur();
    }
  });
  hexInput.addEventListener('pointerdown', (e) => e.stopPropagation());

  // --- HSL channel sliders ---
  function channelSlider(label, max, get, set, format) {
    const input = el('input', {
      type: 'range', min: 0, max, step: 1, value: Math.round(get() * max),
      class: 'tp-range tp-color-range',
      'data-ui': 'slider',
      role: 'slider',
      'aria-label': label,
    });
    const readout = el('span', { class: 'tp-range-val' });
    const wrap = el('div', { class: 'tp-color-channel' }, [
      el('span', { class: 'tp-color-channel-label', text: label }),
      input,
      readout,
    ]);
    function render() {
      const n = Math.round(get() * max);
      input.value = String(n);
      readout.textContent = format(n);
    }
    input.addEventListener('input', () => {
      set(Number(input.value) / max);
      render();
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    render();
    return { el: wrap, render };
  }

  function applyHsl() {
    const rgb = hslToRgb(hsl.h, hsl.s, hsl.l);
    hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    if (hsv.s === 0) hsv.h = hsl.h;
    paintSv();
    positionCursors();
    positionHue();
    syncHexUi();
    emit();
  }

  const hSlider = channelSlider('H', 359, () => hsl.h, (v) => { hsl.h = v; applyHsl(); }, (n) => `${n}°`);
  const sSlider = channelSlider('S', 100, () => hsl.s, (v) => { hsl.s = v; applyHsl(); }, (n) => `${n}%`);
  const lSlider = channelSlider('L', 100, () => hsl.l, (v) => { hsl.l = v; applyHsl(); }, (n) => `${n}%`);
  const hslWrap = el('div', { class: 'tp-hsl-sliders' }, [hSlider.el, sSlider.el, lSlider.el]);

  function syncHslFromHsv() {
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    const next = rgbToHsl(rgb.r, rgb.g, rgb.b);
    if (next.s === 0) next.h = hsl.h;
    hsl = next;
    hSlider.render();
    sSlider.render();
    lSlider.render();
  }

  // --- jitter preview chips ---
  const jitterRow = el('div', { class: 'tp-jitter-preview' });

  function renderJitter() {
    jitterRow.textContent = '';
    const j = getJitter?.() || { h: 0, s: 0, v: 0 };
    jitterRow.append(el('span', { class: 'tp-row-label', text: 'Jitter', style: { flex: '0 0 auto' } }));
    const rng = createRng(99);
    for (let i = 0; i < 6; i++) {
      const dh = (rng() - 0.5) * 2 * (j.h || 0);
      const ds = (rng() - 0.5) * 2 * (j.s || 0);
      const dv = (rng() - 0.5) * 2 * (j.v || 0);
      const hex = hsvToHex(hsv.h + dh, clamp01(hsv.s + ds), clamp01(hsv.v + dv));
      jitterRow.append(el('div', { class: 'tp-jitter-chip', style: { background: hex } }));
    }
  }

  // --- swatches ---
  const swatchRow = el('div', { class: 'tp-swatch-row' });

  function renderSwatches() {
    swatchRow.textContent = '';
    for (const hex of swatches) {
      const sw = el('button', {
        class: 'tp-swatch',
        type: 'button',
        style: { background: hex },
        title: hex,
        'data-ui': 'button',
      });
      sw.addEventListener('click', () => setHex(hex));
      swatchRow.append(sw);
    }
  }

  function emit() {
    onColor?.(currentHex());
    renderJitter();
  }

  /**
   * Set the picker color. External synchronization passes emit:false so a
   * programmatic set cannot bounce back into another onColor notification.
   */
  function setHex(hex, { emit: shouldEmit = true } = {}) {
    const normalized = normalizeHex(hex);
    if (!normalized) return false;
    const next = hexToHsv(normalized);
    if (next.s === 0) next.h = hsv.h; // grayscale has no intrinsic hue; keep the user's current hue stable
    hsv = next;
    syncHslFromHsv();
    paintSv();
    positionCursors();
    positionHue();
    syncHexUi();
    if (shouldEmit) emit();
    return true;
  }

  // drag handling for svbox + huebar
  function surfaceDrag(elm, apply) {
    const handle = (e) => {
      const rect = elm.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const fy = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      apply(fx, fy);
    };
    const move = (e) => handle(e);
    const done = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', done);
      window.removeEventListener('pointercancel', done);
    };
    elm.addEventListener('pointerdown', (e) => {
      handle(e);
      window.addEventListener('pointermove', move, { passive: true });
      window.addEventListener('pointerup', done);
      window.addEventListener('pointercancel', done);
      e.stopPropagation();
      e.preventDefault();
    });
  }

  surfaceDrag(svBox, (fx, fy) => {
    hsv.s = fx;
    hsv.v = 1 - fy;
    syncHslFromHsv();
    positionCursors();
    syncHexUi();
    emit();
  });
  surfaceDrag(hueBar, (fx) => {
    hsv.h = fx;
    syncHslFromHsv();
    paintSv();
    positionHue();
    positionCursors();
    syncHexUi();
    emit();
  });

  const root = el('div', { class: 'tp-color-picker' }, [svBox, hueBar, hslWrap, hexRow, jitterRow, swatchRow]);
  paintSv();
  positionCursors();
  positionHue();
  syncHslFromHsv();
  syncHexUi();
  renderSwatches();
  renderJitter();

  return {
    el: root,
    setHex,
    get hex() { return currentHex(); },
    refreshJitter: renderJitter,
  };
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
