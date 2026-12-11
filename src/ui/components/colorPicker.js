// Heavypaint-style HSV color picker: saturation/value box + hue strip +
// swatches + live jitter preview chips.
import { el } from '../dom.js';
import { hsvToHex, hexToHsv, hsvToRgb, rgbToHex, createRng } from '../../engine/brushes/colorMath.js';

export function createColorPicker({ initial = '#e63946', swatches = [], onColor, getJitter }) {
  let hsv = hexToHsv(initial);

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
    const { r, g, b } = hsvToRgb(hsv.h, 1, 1);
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
    const hex = hsvToHex(hsv.h, hsv.s, hsv.v);
    onColor?.(hex);
    renderJitter();
  }

  function setHex(hex) {
    hsv = hexToHsv(hex);
    paintSv();
    positionCursors();
    positionHue();
    emit();
  }

  // drag handling for svbox + huebar
  function surfaceDrag(elm, apply) {
    const handle = (e) => {
      const rect = elm.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const fy = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      apply(fx, fy);
    };
    // Window listeners attach on drag start and remove themselves on release.
    // (Previously they were permanent per picker instance, so every sheet
    // open leaked another set of window handlers.)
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
    positionCursors();
    emit();
  });
  surfaceDrag(hueBar, (fx) => {
    hsv.h = fx;
    paintSv();
    positionHue();
    positionCursors();
    emit();
  });

  const root = el('div', {}, [svBox, hueBar, jitterRow, swatchRow]);
  paintSv();
  positionCursors();
  positionHue();
  renderSwatches();
  renderJitter();

  return {
    el: root,
    setHex,
    get hex() { return hsvToHex(hsv.h, hsv.s, hsv.v); },
    refreshJitter: renderJitter,
  };
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
