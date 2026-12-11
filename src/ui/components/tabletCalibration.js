// Tablet Active Area Calibration panel: presets, physical units, rotation,
// mini-map visualization, fit modes, spare-area shortcut bands, overlay input.
import { el, row, numInput, toggle, segmented } from '../dom.js';
import {
  computeTabletTransform, activeAreaRect, screenMmFromDiagonal,
} from '../../input/tabletMapper.js';
import {
  TABLET_PRESETS, formatTabletDimension, parseTabletDimension,
} from '../../input/tabletPresets.js';
import {
  chooseShortcutBand, computeShortcutBands, visibleTabletRegion,
} from '../../input/tabletShortcuts.js';

const TAP_ACTIONS = [
  ['none', 'No tap action'],
  ['undo', 'Undo'],
  ['redo', 'Redo'],
  ['fit-screen', 'Fit screen'],
  ['toggle-eraser', 'Toggle eraser'],
  ['size-up', 'Brush size +'],
  ['size-down', 'Brush size −'],
  ['opacity-up', 'Opacity +'],
  ['opacity-down', 'Opacity −'],
];

const SLIDER_ACTIONS = [
  ['none', 'No slider'],
  ['brush-size', 'Pen width'],
  ['brush-opacity', 'Pen opacity'],
  ['color-saturation', 'Colour saturation'],
];

const DEFAULT_ZONES = [
  { tap: 'undo', slider: 'brush-size' },
  { tap: 'redo', slider: 'brush-opacity' },
  { tap: 'fit-screen', slider: 'color-saturation' },
];

export function buildTabletPanel(body, ctx) {
  const { getTablet, setTablet } = ctx;

  function update(partial) {
    setTablet(partial);
    render();
  }

  function zonesFrom(t) {
    const zones = Array.isArray(t.shortcutZones) ? t.shortcutZones : [];
    return [0, 1, 2].map((i) => ({ ...DEFAULT_ZONES[i], ...(zones[i] || {}) }));
  }

  function updateZone(index, key, value) {
    const zones = zonesFrom(getTablet());
    zones[index] = { ...zones[index], [key]: value };
    update({ shortcutZones: zones });
  }

  function buildMiniMap(t, transform) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const boxW = 280;
    const boxH = 142;
    const pad = 13;
    const logicalW = Math.max(1, transform.logicalWidthMm || t.widthMm);
    const logicalH = Math.max(1, transform.logicalHeightMm || t.heightMm);
    const scale = Math.min((boxW - pad * 2) / logicalW, (boxH - pad * 2 - 13) / logicalH);
    const tw = logicalW * scale;
    const th = logicalH * scale;
    const tx = (boxW - tw) / 2;
    const ty = pad;
    const region = visibleTabletRegion(transform);
    const band = chooseShortcutBand({ ...t, shortcutsEnabled: true }, transform);

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${boxW} ${boxH}`);
    svg.setAttribute('class', 'tp-tablet-diagram');

    const add = (tag, attrs) => {
      const n = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      svg.appendChild(n);
      return n;
    };
    const rx = (u) => tx + u * tw;
    const ry = (v) => ty + v * th;
    const rw = (u0, u1) => Math.max(0, (u1 - u0) * tw);
    const rh = (v0, v1) => Math.max(0, (v1 - v0) * th);

    add('rect', {
      x: tx, y: ty, width: tw, height: th, rx: 5,
      fill: 'rgba(154,161,181,0.13)', stroke: 'rgba(255,255,255,0.34)', 'stroke-width': 1.2,
    });

    add('rect', {
      x: rx(region.u0), y: ry(region.v0), width: rw(region.u0, region.u1), height: rh(region.v0, region.v1), rx: 3,
      fill: t.enabled ? 'rgba(91,140,255,0.27)' : 'rgba(255,255,255,0.06)',
      stroke: t.enabled ? '#5b8cff' : '#9aa1b5', 'stroke-width': 1.3,
    });

    if (band) {
      add('rect', {
        x: rx(band.u0), y: ry(band.v0), width: rw(band.u0, band.u1), height: rh(band.v0, band.v1), rx: 2,
        fill: t.shortcutsEnabled ? 'rgba(255,176,66,0.32)' : 'rgba(255,176,66,0.13)',
        stroke: t.shortcutsEnabled ? '#ffb042' : 'rgba(255,176,66,0.45)', 'stroke-width': 1.2,
      });
      for (let zone = 0; zone < 3; zone++) {
        const a = zone / 3;
        const b = (zone + 1) / 3;
        if (band.longAxis === 'v') {
          const y0 = ry(band.v0 + (band.v1 - band.v0) * a);
          const y1 = ry(band.v0 + (band.v1 - band.v0) * b);
          if (zone > 0) add('line', { x1: rx(band.u0), y1: y0, x2: rx(band.u1), y2: y0, stroke: 'rgba(255,176,66,0.8)', 'stroke-width': 1 });
          const label = add('text', {
            x: rx((band.u0 + band.u1) / 2), y: (y0 + y1) / 2 + 3, 'text-anchor': 'middle',
            fill: '#ffd39a', 'font-size': '8', 'font-family': 'system-ui, sans-serif',
          });
          label.textContent = ['S', 'M', 'E'][zone];
        } else {
          const x0 = rx(band.u0 + (band.u1 - band.u0) * a);
          const x1 = rx(band.u0 + (band.u1 - band.u0) * b);
          if (zone > 0) add('line', { x1: x0, y1: ry(band.v0), x2: x0, y2: ry(band.v1), stroke: 'rgba(255,176,66,0.8)', 'stroke-width': 1 });
          const label = add('text', {
            x: (x0 + x1) / 2, y: ry((band.v0 + band.v1) / 2) + 3, 'text-anchor': 'middle',
            fill: '#ffd39a', 'font-size': '8', 'font-family': 'system-ui, sans-serif',
          });
          label.textContent = ['S', 'M', 'E'][zone];
        }
      }
    }

    const label = add('text', {
      x: boxW / 2, y: boxH - 4, 'text-anchor': 'middle',
      fill: '#9aa1b5', 'font-size': '9.5', 'font-family': 'system-ui, sans-serif',
    });
    const spare = band ? ` · spare ${band.side} band ${Math.round(band.widthMm)}×${Math.round(band.heightMm)} mm${t.shortcutsEnabled ? '' : ' (off)'}` : '';
    label.textContent = `tablet ${Math.round(logicalW)}×${Math.round(logicalH)} mm logical · blue maps to screen${spare}`;
    return svg;
  }

  function makeSelect(options, value, onchange, cls = '') {
    const select = el('select', { class: `tp-select ${cls}`.trim() });
    for (const [id, label] of options) {
      const opt = el('option', { value: id, text: label });
      if (id === value) opt.selected = true;
      select.append(opt);
    }
    select.addEventListener('change', () => onchange(select.value));
    select.addEventListener('pointerdown', (e) => e.stopPropagation());
    return select;
  }

  function render() {
    body.textContent = '';
    const t = getTablet();
    const zones = zonesFrom(t);
    const screenW = Math.max(1, window.innerWidth);
    const screenH = Math.max(1, window.innerHeight);
    const dpr = window.devicePixelRatio || 1;
    const mm = screenMmFromDiagonal(t.screenDiagonalInches, screenW, screenH);
    const transform = computeTabletTransform({
      widthMm: t.widthMm,
      heightMm: t.heightMm,
      screenW,
      screenH,
      screenWidthMm: mm.widthMm,
      screenHeightMm: mm.heightMm,
      mode: t.mode,
      alignX: t.alignX,
      alignY: t.alignY,
      rotationDeg: t.rotationDeg,
    });
    const area = activeAreaRect(transform, screenW, screenH);
    const bands = computeShortcutBands(transform);
    const band = chooseShortcutBand({ ...t, shortcutsEnabled: true }, transform);
    const unit = t.unit === 'in' ? 'in' : 'mm';
    const presetMatch = TABLET_PRESETS.find((p) => (
      Math.abs(p.widthMm - t.widthMm) < 0.15 && Math.abs(p.heightMm - t.heightMm) < 0.15
    ));
    const presetValue = presetMatch ? presetMatch.id : 'custom';

    const infoCard = el('div', { class: 'tp-tablet-info' }, [
      el('div', { text: `Screen: ${screenW} × ${screenH} px (${dpr.toFixed(1)}× DPR, ${(screenW / screenH).toFixed(2)}:1)` }),
      el('div', { text: `Est. screen physical: ${Math.round(mm.widthMm)} × ${Math.round(mm.heightMm)} mm` }),
      el('div', { text: `Tablet: ${formatTabletDimension(t.widthMm, unit)} × ${formatTabletDimension(t.heightMm, unit)} ${unit}${t.rotationDeg ? `, rotated ${t.rotationDeg}°` : ''}` }),
      el('div', { text: `Mapped area: ${Math.round(area.w)} × ${Math.round(area.h)} px at (${Math.round(area.x)}, ${Math.round(area.y)})` }),
      el('div', { text: band ? `Shortcut band: ${band.side}, ${Math.round(band.widthMm)} × ${Math.round(band.heightMm)} mm${t.shortcutsEnabled ? '' : ' (available; currently off)'}` : 'Shortcut band: no spare tablet edge ≥ 10 × 10 mm' }),
    ]);

    const presetOptions = [['custom', 'Custom dimensions'], ...TABLET_PRESETS.map((p) => [
      p.id,
      `${p.brand} ${p.model} (${formatTabletDimension(p.widthMm, unit)}×${formatTabletDimension(p.heightMm, unit)} ${unit})`,
    ])];
    const presetSelect = makeSelect(presetOptions, presetValue, (id) => {
      if (id === 'custom') return;
      const preset = TABLET_PRESETS.find((p) => p.id === id);
      if (preset) update({ presetId: preset.id, widthMm: preset.widthMm, heightMm: preset.heightMm });
    });

    body.append(
      row('Calibration', toggle({
        checked: t.enabled,
        onchange: (v) => update({ enabled: v }),
        label: t.enabled ? 'Active' : 'Off',
      })),
      row('Tablet preset', presetSelect),
      row('Units', segmented({
        options: [
          { id: 'mm', label: 'mm' },
          { id: 'in', label: 'inches' },
        ],
        value: unit,
        onchange: (v) => update({ unit: v }),
      })),
      row('Rotation', segmented({
        options: [
          { id: '0', label: '0°' },
          { id: '90', label: '90°' },
          { id: '180', label: '180°' },
          { id: '270', label: '270°' },
        ],
        value: String(t.rotationDeg || 0),
        onchange: (v) => update({ rotationDeg: Number(v) }),
      })),
      buildMiniMap(t, transform),
      infoCard,
      el('div', { class: 'tp-section-label', text: 'Tablet active area' }),
      row(`Width ${unit}`, numInput({
        min: unit === 'in' ? 0.4 : 10,
        max: unit === 'in' ? 40 : 1000,
        step: unit === 'in' ? 0.01 : 1,
        value: formatTabletDimension(t.widthMm, unit),
        onchange: (v) => {
          const mmValue = parseTabletDimension(v, unit);
          if (mmValue) update({ widthMm: mmValue });
        },
      })),
      row(`Height ${unit}`, numInput({
        min: unit === 'in' ? 0.4 : 10,
        max: unit === 'in' ? 40 : 1000,
        step: unit === 'in' ? 0.01 : 1,
        value: formatTabletDimension(t.heightMm, unit),
        onchange: (v) => {
          const mmValue = parseTabletDimension(v, unit);
          if (mmValue) update({ heightMm: mmValue });
        },
      })),
      el('div', { class: 'tp-section-label', text: 'Force proportions' }),
      row('Fit mode', makeSelect([
        ['fit-inside', 'Fit Inside (letterbox)'],
        ['fit-width', 'Fit Width'],
        ['fit-height', 'Fit Height'],
        ['exact-1to1', 'Exact 1:1 mm scale'],
      ], t.mode, (v) => update({ mode: v }))),
      row('Screen diag. (in)', numInput({
        min: 3, max: 64, step: 0.1, value: t.screenDiagonalInches,
        onchange: (v) => update({ screenDiagonalInches: v }),
      })),
      el('p', {
        style: { color: 'var(--tp-text-dim)', fontSize: '11.5px', margin: '4px 0 10px' },
        text: 'Preset dimensions fill the editable width/height values. Override either value if your device or driver uses a custom active area.',
      }),
      el('div', { class: 'tp-section-label', text: 'Alignment' }),
      row('Horizontal', alignmentSeg(t.alignX, (v) => update({ alignX: v }))),
      row('Vertical', alignmentSeg(t.alignY, (v) => update({ alignY: v }))),
      el('div', { class: 'tp-section-label', text: 'Shortcut band' }),
      row('Enable', toggle({
        checked: t.shortcutsEnabled,
        onchange: (v) => update({ shortcutsEnabled: v }),
        label: t.shortcutsEnabled ? 'Active' : 'Off',
      })),
      row('Band edge', makeSelect([
        ['auto', 'Auto (largest spare edge)'],
        ['left', 'Left'],
        ['right', 'Right'],
        ['top', 'Top'],
        ['bottom', 'Bottom'],
      ], t.shortcutBand || 'auto', (v) => update({ shortcutBand: v }))),
    );

    if (!bands.length) {
      body.append(el('p', {
        class: 'tp-tablet-hint',
        text: 'No qualifying spare tablet edge yet. Bands appear when the mapping uses less than the full physical tablet and the spare rectangle is at least 10 × 10 mm — commonly Fit Height on a rotated wide tablet.',
      }));
    } else {
      body.append(el('p', {
        class: 'tp-tablet-hint',
        text: `Detected spare edges: ${bands.map((b) => `${b.side} ${Math.round(b.widthMm)}×${Math.round(b.heightMm)}mm`).join(', ')}.`,
      }));
    }

    for (const [index, name] of [[0, 'Start zone'], [1, 'Middle zone'], [2, 'End zone']]) {
      body.append(
        el('div', { class: 'tp-section-label', text: name }),
        row('Tap', makeSelect(TAP_ACTIONS, zones[index].tap || 'none', (v) => updateZone(index, 'tap', v))),
        row('Drag slider', makeSelect(SLIDER_ACTIONS, zones[index].slider || 'none', (v) => updateZone(index, 'slider', v))),
      );
    }

    body.append(
      el('div', { class: 'tp-section-label', text: 'Guides & input' }),
      row('Show active area', toggle({
        checked: t.showActiveArea,
        onchange: (v) => update({ showActiveArea: v }),
      })),
      row('Constrain UI to area', toggle({
        checked: t.constrainUi,
        onchange: (v) => update({ constrainUi: v }),
      })),
      row('Mouse test mode', toggle({
        checked: t.mouseTestMode,
        onchange: (v) => update({ mouseTestMode: v }),
      })),
    );
  }

  function alignmentSeg(value, apply) {
    return segmented({
      options: [
        { id: '0', label: 'Start' },
        { id: '0.5', label: 'Center' },
        { id: '1', label: 'End' },
      ],
      value: String(value),
      onchange: (v) => apply(Number(v)),
    });
  }

  render();
}
