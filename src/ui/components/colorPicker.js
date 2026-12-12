// HSV color picker with two interchangeable picking surfaces:
//   box   — Heavypaint-style saturation/value field + hue strip
//   wheel — Procreate/Krita-style polar disc (angle = hue, radius = saturation)
// plus S/L (or V in wheel mode) channel sliders, a hex/rgb/hsl cycling input,
// and the palette swatch row. Mode persists via localStorage.
import { el, icon } from '../dom.js';
import {
  hsvToHex, hexToHsv, hsvToRgb, rgbToHex, rgbToHsv, rgbToHsl, hslToRgb,
} from '../../engine/brushes/colorMath.js';

const MODE_KEY = 'tpaint.colorPickerMode';
const FORMATS = ['hex', 'rgb', 'hsl'];

export function createColorPicker({ initial = '#e63946', swatches = [], onColor, slot = 'fg', onSwap = null }) {
  let hsv = hexToHsv(initial);
  let hsl = rgbToHsl(...rgbTuple(hsvToRgb(hsv.h, hsv.s, hsv.v)));
  let mode = localStorage.getItem(MODE_KEY) === 'wheel' ? 'wheel' : 'box';
  let format = 'hex';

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

  // ---- format display + parsing (hex / rgb / hsl cycling input) ----
  function formatColor() {
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    if (format === 'rgb') return `rgb(${Math.round(rgb.r)}, ${Math.round(rgb.g)}, ${Math.round(rgb.b)})`;
    if (format === 'hsl') {
      return `hsl(${Math.round(hsl.h * 359)}, ${Math.round(hsl.s * 100)}%, ${Math.round(hsl.l * 100)}%)`;
    }
    return currentHex();
  }

  function parseColorInput(text) {
    const t = String(text || '').trim();
    const asHex = normalizeHex(t);
    if (asHex) return asHex;
    const rgbM = t.match(/^(?:rgba?\s*\()?(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)?$/i);
    if (rgbM) {
      const [r, g, b] = [Number(rgbM[1]), Number(rgbM[2]), Number(rgbM[3])];
      if (r <= 255 && g <= 255 && b <= 255) return rgbToHex(r, g, b);
      return null;
    }
    const hslM = t.match(/^(?:hsla?\s*\()?(\d{1,3})\s*,\s*(\d{1,3})%?\s*,\s*(\d{1,3})%?\s*\)?$/i);
    if (hslM) {
      const h = (Number(hslM[1]) % 360) / 360;
      const s = Math.min(100, Number(hslM[2])) / 100;
      const l = Math.min(100, Number(hslM[3])) / 100;
      const rgb = hslToRgb(h, s, l);
      return rgbToHex(rgb.r, rgb.g, rgb.b);
    }
    return null;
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

  // --- color wheel: polar disc, angle = hue, radius = saturation ---
  // Painted at reduced backing resolution (the field is a smooth gradient);
  // repainted only when VALUE changes, since hue/sat are positional.
  const WHEEL_PX = 160;
  const wheelCanvas = el('canvas', { width: WHEEL_PX, height: WHEEL_PX });
  wheelCanvas.style.width = '100%';
  wheelCanvas.style.height = '100%';
  wheelCanvas.style.display = 'block';
  const wheelCursor = el('div', { class: 'tp-wheel-cursor' });
  const wheelBox = el('div', { class: 'tp-colorwheel', dataset: { ui: 'color-surface' } }, [wheelCanvas, wheelCursor]);

  function paintWheel() {
    const ctx = wheelCanvas.getContext('2d');
    const img = ctx.createImageData(WHEEL_PX, WHEEL_PX);
    const half = WHEEL_PX / 2;
    for (let y = 0; y < WHEEL_PX; y++) {
      for (let x = 0; x < WHEEL_PX; x++) {
        const dx = x - half + 0.5;
        const dy = y - half + 0.5;
        const dist = Math.sqrt(dx * dx + dy * dy) / half;
        const i = (y * WHEEL_PX + x) * 4;
        if (dist > 1) {
          img.data[i + 3] = 0;
          continue;
        }
        // hue 0 at 12 o'clock, clockwise — matches classic colour-wheel layout
        const ang = Math.atan2(dx, -dy) / (Math.PI * 2);
        const hue = ((ang % 1) + 1) % 1;
        const c = hsvToRgb(hue, dist, hsv.v);
        img.data[i] = c.r;
        img.data[i + 1] = c.g;
        img.data[i + 2] = c.b;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  function positionWheelCursor() {
    const ang = hsv.h * Math.PI * 2;
    const r = hsv.s * 50;
    wheelCursor.style.left = `${50 + Math.sin(ang) * r}%`;
    wheelCursor.style.top = `${50 - Math.cos(ang) * r}%`;
  }

  // --- hue bar ---
  const hueCursor = el('div', { class: 'tp-huebar-cursor' });
  const hueBar = el('div', { class: 'tp-huebar', dataset: { ui: 'color-surface' } }, [hueCursor]);

  function positionHue() {
    hueCursor.style.left = `${hsv.h * 100}%`;
    hueValEl.textContent = `${Math.round(hsv.h * 359)}°`;
  }

  // --- format-cycling colour input + current color chip ---
  const hexInput = el('input', {
    class: 'tp-text-input tp-hex-input',
    value: currentHex(),
    maxlength: 24,
    spellcheck: 'false',
    'data-ui': 'input',
    'aria-label': 'Color value',
  });
  const colorChip = el('div', { class: 'tp-color-chip' });
  const formatBtn = el('button', {
    class: 'tp-hex-hint',
    type: 'button',
    text: 'hex',
    title: 'Click to switch input format (hex / rgb / hsl)',
    'data-ui': 'button',
  });
  formatBtn.addEventListener('click', () => {
    format = FORMATS[(FORMATS.indexOf(format) + 1) % FORMATS.length];
    formatBtn.textContent = format;
    hexInput.value = formatColor();
  });
  // Slot chip marks whether this picker edits the foreground or background
  // colour; swap exchanges the two (the touch counterpart of the X key).
  const slotChip = el('span', {
    class: `tp-slot-chip tp-slot-chip--${slot}`,
    text: slot === 'bg' ? 'BG' : 'FG',
    title: slot === 'bg' ? 'Editing background colour' : 'Editing foreground colour',
  });
  const hexChildren = [slotChip, colorChip, hexInput, formatBtn];
  if (onSwap) {
    const swapBtn = el('button', {
      class: 'tp-btn tp-btn--swap-colors',
      type: 'button',
      title: 'Swap foreground/background (X)',
      'aria-label': 'Swap foreground and background colours',
      'data-ui': 'button',
    }, [icon('swap')]);
    swapBtn.addEventListener('click', () => onSwap());
    hexChildren.push(swapBtn);
  }
  const hexRow = el('div', { class: 'tp-hex-row' }, hexChildren);

  function syncHexUi() {
    const hex = currentHex();
    colorChip.style.background = hex;
    if (document.activeElement !== hexInput) hexInput.value = formatColor();
    hexInput.removeAttribute('aria-invalid');
  }

  function applyHexInput() {
    const parsed = parseColorInput(hexInput.value);
    if (parsed && setHex(parsed)) {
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
      hexInput.value = formatColor();
      hexInput.removeAttribute('aria-invalid');
      hexInput.blur();
    }
  });
  hexInput.addEventListener('pointerdown', (e) => e.stopPropagation());

  // --- channel sliders ---
  function channelSlider(label, max, get, set, formatFn, gradientFn = null) {
    const input = el('input', {
      type: 'range', min: 0, max, step: 1, value: Math.round(get() * max),
      class: 'tp-range tp-color-range',
      'data-ui': 'slider',
      role: 'slider',
      'aria-label': label,
    });
    if (gradientFn) input.classList.add('tp-range--gradient');
    const readout = el('span', { class: 'tp-range-val' });
    const wrap = el('div', { class: 'tp-color-channel' }, [
      el('span', { class: 'tp-color-channel-label', text: label }),
      input,
      readout,
    ]);
    function render() {
      const n = Math.round(get() * max);
      input.value = String(n);
      readout.textContent = formatFn(n);
      if (gradientFn) input.style.background = gradientFn();
    }
    input.addEventListener('input', () => {
      set(Number(input.value) / max);
      render();
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    render();
    return { el: wrap, render };
  }

  function refreshSurfaces() {
    // Only repaint the surface actually visible — per-pixel canvas fills run
    // at pointermove rate during drags, and painting a hidden surface is pure
    // cost on mobile.
    if (mode === 'wheel') {
      positionWheelCursor();
    } else {
      paintSv();
      positionCursors();
      positionHue();
    }
    syncHexUi();
  }

  function applyHsl() {
    const rgb = hslToRgb(hsl.h, hsl.s, hsl.l);
    hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    if (hsv.s === 0) hsv.h = hsl.h;
    refreshSurfaces();
    emit();
  }

  function applyValue(v) {
    hsv.v = v;
    paintWheel();
    refreshSurfaces();
    emit();
  }

  // H input is the hue bar itself (moved inline into the channel group) —
  // a separate numeric H slider duplicated it and mismapped the range.
  const hueDeg = () => Math.round(hsl.h * 359);
  const sSlider = channelSlider('S', 100, () => hsl.s, (v) => { hsl.s = v; applyHsl(); }, (n) => `${n}%`,
    () => `linear-gradient(to right, hsl(${hueDeg()}, 0%, ${Math.round(hsl.l * 100)}%), hsl(${hueDeg()}, 100%, ${Math.round(hsl.l * 100)}%))`);
  const lSlider = channelSlider('L', 100, () => hsl.l, (v) => { hsl.l = v; applyHsl(); }, (n) => `${n}%`,
    () => `linear-gradient(to right, #000, hsl(${hueDeg()}, ${Math.round(hsl.s * 100)}%, 50%), #fff)`);
  const vSlider = channelSlider('V', 100, () => hsv.v, (v) => applyValue(v), (n) => `${n}%`,
    () => {
      const c = hsvToRgb(hsv.h, hsv.s, 1);
      return `linear-gradient(to right, #000, rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}))`;
    });
  const hueValEl = el('span', { class: 'tp-range-val' });
  const hueRow = el('div', { class: 'tp-color-channel tp-hue-channel' }, [
    el('span', { class: 'tp-color-channel-label', text: 'H' }),
    hueBar,
    hueValEl,
  ]);
  const boxChannels = el('div', { class: 'tp-hsl-sliders' }, [hueRow, sSlider.el, lSlider.el]);
  const wheelChannels = el('div', { class: 'tp-hsl-sliders' }, [vSlider.el]);

  function syncHslFromHsv() {
    const rgb = hsvToRgb(hsv.h, hsv.s, hsv.v);
    const next = rgbToHsl(rgb.r, rgb.g, rgb.b);
    if (next.s === 0) next.h = hsl.h;
    hsl = next;
    sSlider.render();
    lSlider.render();
    vSlider.render();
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
    paintWheel();
    refreshSurfaces();
    if (shouldEmit) emit();
    return true;
  }

  // drag handling for the picking surfaces
  function surfaceDrag(elm, apply) {
    const handle = (e) => {
      const rect = elm.getBoundingClientRect();
      const fx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      const fy = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
      apply(fx, fy, e, rect);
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
    paintWheel();
    refreshSurfaces();
    emit();
  });
  surfaceDrag(hueBar, (fx) => {
    hsv.h = fx;
    syncHslFromHsv();
    paintWheel();
    refreshSurfaces();
    emit();
  });
  surfaceDrag(wheelBox, (fx, fy) => {
    // polar: centre = desaturated, rim = full saturation; angle sets hue
    const dx = fx - 0.5;
    const dy = fy - 0.5;
    const dist = Math.min(1, Math.sqrt(dx * dx + dy * dy) * 2);
    const ang = Math.atan2(dx, -dy) / (Math.PI * 2);
    const hue = ((ang % 1) + 1) % 1;
    if (dist > 0.02) hsv.h = hue; // near-dead-centre has no meaningful angle
    hsv.s = dist;
    syncHslFromHsv();
    refreshSurfaces();
    emit();
  });

  // --- mode toggle ---
  const modeBtn = el('button', {
    class: 'tp-btn tp-btn--wheel-mode',
    type: 'button',
    title: 'Switch between color box and color wheel',
    'aria-label': 'Toggle color wheel',
    'data-ui': 'button',
  }, [icon('color-wheel')]);
  // Toggle sits in a slim column right of the picking surface instead of
  // claiming a full row of vertical space; the empty column space below the
  // button remains grabbable scroll room on mobile.
  const modeCol = el('div', { class: 'tp-picker-modecol' }, [modeBtn]);

  const root = el('div', { class: 'tp-color-picker' });

  function renderMode() {
    root.textContent = '';
    root.append(swatchRow);
    const surfaceRow = el('div', { class: 'tp-picker-surface-row' });
    if (mode === 'wheel') {
      surfaceRow.append(wheelBox, modeCol);
      root.append(surfaceRow, wheelChannels, hexRow);
      paintWheel();
      positionWheelCursor();
    } else {
      surfaceRow.append(svBox, modeCol);
      root.append(surfaceRow, boxChannels, hexRow);
      paintSv();
      positionCursors();
      positionHue();
    }
    modeBtn.classList.toggle('is-active', mode === 'wheel');
    vSlider.render();
  }

  modeBtn.addEventListener('click', () => {
    mode = mode === 'wheel' ? 'box' : 'wheel';
    localStorage.setItem(MODE_KEY, mode);
    renderMode();
  });

  paintSv();
  positionCursors();
  positionHue();
  paintWheel();
  positionWheelCursor();
  syncHslFromHsv();
  syncHexUi();
  renderSwatches();
  renderMode();

  return {
    el: root,
    setHex,
    get hex() { return currentHex(); },
  };
}
