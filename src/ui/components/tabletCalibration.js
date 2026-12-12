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
    // Tablet-centric physical diagram: the tablet in its current (rotated)
    // orientation, dimensioned in millimetres, with the screen's source
    // rectangle drawn inside it at true relative physical size. Leftover
    // tablet edges are marked as shortcut band zones. This inverts the old
    // input-space mini-map, which was meaningless whenever the tablet is
    // much larger than the device screen.
    const svgNS = 'http://www.w3.org/2000/svg';
    const boxW = 280;
    const boxH = 168;
    const padL = 14;
    const padT = 20;
    const padR = 30;
    const padB = 26;
    const logicalW = Math.max(1, transform.logicalWidthMm || t.widthMm);
    const logicalH = Math.max(1, transform.logicalHeightMm || t.heightMm);
    const scale = Math.min((boxW - padL - padR) / logicalW, (boxH - padT - padB) / logicalH);
    const tw = logicalW * scale;
    const th = logicalH * scale;
    const tx = padL + (boxW - padL - padR - tw) / 2;
    const ty = padT + (boxH - padT - padB - th) / 2;
    const src = transform.sourceRectMm || { x: 0, y: 0, w: logicalW, h: logicalH };
    const band = chooseShortcutBand({ ...t, shortcutsEnabled: true }, transform);

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${boxW} ${boxH}`);
    svg.setAttribute('class', 'tp-tablet-diagram');

    const add = (tag, attrs, parent) => {
      const n = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      (parent || svg).appendChild(n);
      return n;
    };
    const mmX = (mm) => tx + mm * scale;
    const mmY = (mm) => ty + mm * scale;
    const font = 'system-ui, sans-serif';

    // Tablet body.
    add('rect', {
      x: tx, y: ty, width: tw, height: th, rx: 5,
      fill: 'rgba(154,161,181,0.13)', stroke: 'rgba(255,255,255,0.34)', 'stroke-width': 1.2,
    });

    // Tablet dimension labels (physical mm, current orientation).
    const wLabel = add('text', {
      x: tx + tw / 2, y: ty - 7, 'text-anchor': 'middle',
      fill: '#9aa1b5', 'font-size': '9.5', 'font-family': font,
    });
    wLabel.textContent = `${Math.round(logicalW)} mm`;
    const hLabel = add('text', {
      x: tx + tw + 7, y: ty + th / 2, 'text-anchor': 'middle',
      fill: '#9aa1b5', 'font-size': '9.5', 'font-family': font,
      transform: `rotate(90 ${tx + tw + 7} ${ty + th / 2})`,
    });
    hLabel.textContent = `${Math.round(logicalH)} mm`;

    // Shortcut band (leftover physical edge), drawn under the screen rect.
    if (band) {
      const bx = mmX(band.u0 * logicalW);
      const by = mmY(band.v0 * logicalH);
      const bw = (band.u1 - band.u0) * logicalW * scale;
      const bh = (band.v1 - band.v0) * logicalH * scale;
      add('rect', {
        x: bx, y: by, width: bw, height: bh, rx: 2,
        fill: t.shortcutsEnabled ? 'rgba(255,176,66,0.30)' : 'rgba(255,176,66,0.12)',
        stroke: t.shortcutsEnabled ? '#ffb042' : 'rgba(255,176,66,0.45)', 'stroke-width': 1.1,
      });
      for (let zone = 0; zone < 3; zone++) {
        const a = zone / 3;
        const b = (zone + 1) / 3;
        if (band.longAxis === 'v') {
          const y0 = by + bh * a;
          const y1 = by + bh * b;
          if (zone > 0) add('line', { x1: bx, y1: y0, x2: bx + bw, y2: y0, stroke: 'rgba(255,176,66,0.8)', 'stroke-width': 1 });
          if (bw > 8 && bh / 3 > 8) {
            const label = add('text', {
              x: bx + bw / 2, y: (y0 + y1) / 2 + 3, 'text-anchor': 'middle',
              fill: '#ffd39a', 'font-size': '8', 'font-family': font,
            });
            label.textContent = ['S', 'M', 'E'][zone];
          }
        } else {
          const x0 = bx + bw * a;
          const x1 = bx + bw * b;
          if (zone > 0) add('line', { x1: x0, y1: by, x2: x0, y2: by + bh, stroke: 'rgba(255,176,66,0.8)', 'stroke-width': 1 });
          if (bw / 3 > 8 && bh > 8) {
            const label = add('text', {
              x: (x0 + x1) / 2, y: by + bh / 2 + 3, 'text-anchor': 'middle',
              fill: '#ffd39a', 'font-size': '8', 'font-family': font,
            });
            label.textContent = ['S', 'M', 'E'][zone];
          }
        }
      }
    }

    // Screen source rectangle: the physical tablet region that feeds the
    // device screen, at true relative scale.
    const sx0 = mmX(src.x);
    const sy0 = mmY(src.y);
    const sw = src.w * scale;
    const sh = src.h * scale;
    add('rect', {
      x: sx0, y: sy0, width: sw, height: sh, rx: 2,
      fill: t.enabled ? 'rgba(91,140,255,0.27)' : 'rgba(255,255,255,0.06)',
      stroke: t.enabled ? '#5b8cff' : '#9aa1b5', 'stroke-width': 1.3,
    });
    const sLabel = add('text', {
      x: sx0 + sw / 2, y: sy0 + sh / 2 - 2, 'text-anchor': 'middle',
      fill: '#bcd2ff', 'font-size': '9', 'font-family': font,
    });
    sLabel.textContent = 'screen';
    const sDims = add('text', {
      x: sx0 + sw / 2, y: sy0 + sh / 2 + 8, 'text-anchor': 'middle',
      fill: '#8fb2f5', 'font-size': '8.5', 'font-family': font,
    });
    sDims.textContent = `${Math.round(src.w)}×${Math.round(src.h)} mm`;

    // Caption: orientation, screen coverage, spare bands.
    const caption = add('text', {
      x: boxW / 2, y: boxH - 5, 'text-anchor': 'middle',
      fill: '#9aa1b5', 'font-size': '9.5', 'font-family': font,
    });
    const rot = t.rotationDeg ? ` · rotated ${t.rotationDeg}°` : '';
    const spare = band ? ` · spare ${band.side} band ${Math.round(band.widthMm)}×${Math.round(band.heightMm)} mm${t.shortcutsEnabled ? '' : ' (off)'}` : ' · no spare band ≥ 10 mm';
    caption.textContent = `tablet ${Math.round(logicalW)}×${Math.round(logicalH)} mm${rot} · blue = screen area${spare}`;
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
    const dimsMatch = (p) => Math.abs(p.widthMm - t.widthMm) < 0.15 && Math.abs(p.heightMm - t.heightMm) < 0.15;
    // Prefer the preset the user actually selected — several models share
    // identical active areas (e.g. Deco L and Deco LW Gen 2 are both
    // 254×152.4) and a dimension scan would mislabel the user's device.
    const presetMatch = TABLET_PRESETS.find((p) => p.id === t.presetId && dimsMatch(p))
      || TABLET_PRESETS.find(dimsMatch);
    const presetValue = presetMatch ? presetMatch.id : 'custom';

    const infoCard = el('div', { class: 'tp-tablet-info' }, [
      el('div', { text: `Screen: ${screenW} × ${screenH} css px (${dpr.toFixed(1)}× DPR) = ${Math.round(screenW * dpr)} × ${Math.round(screenH * dpr)} physical px` }),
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
        ['subarea-fit', 'Proportional area (recommended)'],
        ['exact-1to1', 'Exact 1:1 mm scale'],
        ['fit-inside', 'Fit Inside (legacy letterbox)'],
        ['fit-width', 'Fit Width (legacy)'],
        ['fit-height', 'Fit Height (legacy)'],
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
