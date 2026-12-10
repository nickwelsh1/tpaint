// Tablet Active Area Calibration panel: physical dimensions, fit modes,
// screen resolution readout, live usable-area diagram, overlay & mouse test.
import { el, row, numInput, toggle, segmented } from '../dom.js';
import { computeTabletTransform, activeAreaRect, screenMmFromDiagonal } from '../../input/tabletMapper.js';

export function buildTabletPanel(body, ctx) {
  const { getTablet, setTablet } = ctx;

  function update(partial) {
    setTablet(partial);
    render();
  }

  function buildDiagram(t, screenW, screenH, area, transform) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const boxW = 280;
    const boxH = 112;
    const pad = 12;
    const availW = boxW - pad * 2;
    const availH = boxH - pad * 2;
    const scale = Math.min(availW / Math.max(1, screenW), availH / Math.max(1, screenH));
    const sw = screenW * scale;
    const sh = screenH * scale;
    const sx0 = (boxW - sw) / 2;
    const sy0 = (boxH - sh) / 2;

    // Clamped usable area rect on the screen diagram
    const ax = sx0 + Math.max(0, Math.min(sw, area.x * scale));
    const ay = sy0 + Math.max(0, Math.min(sh, area.y * scale));
    const aw = Math.max(2, Math.min(sw - (ax - sx0), area.w * scale));
    const ah = Math.max(2, Math.min(sh - (ay - sy0), area.h * scale));

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${boxW} ${boxH}`);
    svg.setAttribute('class', 'tp-tablet-diagram');

    const add = (tag, attrs) => {
      const n = document.createElementNS(svgNS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      svg.appendChild(n);
      return n;
    };

    // Screen outline
    add('rect', {
      x: sx0, y: sy0, width: sw, height: sh, rx: 4,
      fill: 'rgba(255,255,255,0.04)', stroke: 'rgba(255,255,255,0.28)', 'stroke-width': 1.2,
    });
    // Usable mapped area
    add('rect', {
      x: ax, y: ay, width: aw, height: ah, rx: 3,
      fill: t.enabled ? 'rgba(91,140,255,0.26)' : 'rgba(154,161,181,0.14)',
      stroke: t.enabled ? '#5b8cff' : '#9aa1b5',
      'stroke-width': 1.5,
      'stroke-dasharray': t.enabled ? '' : '4 3',
    });
    // Center crosshair
    const cx = ax + aw / 2;
    const cy = ay + ah / 2;
    add('line', { x1: cx - 5, y1: cy, x2: cx + 5, y2: cy, stroke: 'rgba(255,255,255,0.5)', 'stroke-width': 1 });
    add('line', { x1: cx, y1: cy - 5, x2: cx, y2: cy + 5, stroke: 'rgba(255,255,255,0.5)', 'stroke-width': 1 });

    const label = add('text', {
      x: boxW / 2, y: boxH - 2, 'text-anchor': 'middle',
      fill: '#9aa1b5', 'font-size': '9.5', 'font-family': 'system-ui, sans-serif',
    });
    label.textContent = t.enabled
      ? `Usable area: ${Math.round(area.w)}×${Math.round(area.h)} px (${Math.round(transform.sx * 100)}% × ${Math.round(transform.sy * 100)}%)`
      : 'Enable Calibration to apply 1:1 tablet mapping';

    return svg;
  }

  function render() {
    body.textContent = '';
    const t = getTablet();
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
    });
    const area = activeAreaRect(transform, screenW, screenH);

    const screenRatio = (screenW / screenH).toFixed(2);
    const tabletRatio = (t.widthMm / Math.max(1, t.heightMm)).toFixed(2);
    const infoCard = el('div', { class: 'tp-tablet-info' }, [
      el('div', { text: `Screen: ${screenW} × ${screenH} px (${dpr.toFixed(1)}× DPR, ${screenRatio}:1)` }),
      el('div', { text: `Est. screen physical: ${Math.round(mm.widthMm)} × ${Math.round(mm.heightMm)} mm` }),
      el('div', { text: `Tablet: ${t.widthMm} × ${t.heightMm} mm (${tabletRatio}:1)` }),
      el('div', { text: `Mapped area: ${Math.round(area.w)} × ${Math.round(area.h)} px at (${Math.round(area.x)}, ${Math.round(area.y)})` }),
    ]);

    body.append(
      row('Calibration', toggle({
        checked: t.enabled,
        onchange: (v) => update({ enabled: v }),
        label: t.enabled ? 'Active' : 'Off',
      })),
      buildDiagram(t, screenW, screenH, area, transform),
      infoCard,
      el('div', { class: 'tp-section-label', text: 'Tablet active area (mm)' }),
      row('Width mm', numInput({
        min: 10, max: 1000, step: 1, value: t.widthMm,
        onchange: (v) => update({ widthMm: v }),
      })),
      row('Height mm', numInput({
        min: 10, max: 1000, step: 1, value: t.heightMm,
        onchange: (v) => update({ heightMm: v }),
      })),
      el('div', { class: 'tp-section-label', text: 'Force proportions' }),
      row('Fit mode', el('select', { class: 'tp-select' }, [
        option('fit-inside', 'Fit Inside (letterbox)', t.mode),
        option('fit-width', 'Fit Width', t.mode),
        option('fit-height', 'Fit Height', t.mode),
        option('exact-1to1', 'Exact 1:1 mm scale', t.mode),
      ])),
      row('Screen diag. (in)', numInput({
        min: 3, max: 64, step: 0.1, value: t.screenDiagonalInches,
        onchange: (v) => update({ screenDiagonalInches: v }),
      })),
      el('p', {
        style: { color: 'var(--tp-text-dim)', fontSize: '11.5px', margin: '4px 0 10px' },
        text: 'Common tablets: Small 152×95, Medium 216×135, Large 320×200 mm. Draw a circle on your tablet — it should stay circular on screen.',
      }),
      el('div', { class: 'tp-section-label', text: 'Alignment' }),
      row('Horizontal', alignmentSeg(t.alignX, (v) => update({ alignX: v }))),
      row('Vertical', alignmentSeg(t.alignY, (v) => update({ alignY: v }))),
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

    const select = body.querySelector('select.tp-select');
    select.addEventListener('change', () => update({ mode: select.value }));
    select.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  function option(value, label, current) {
    const o = el('option', { value, text: label });
    if (value === current) o.selected = true;
    return o;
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
