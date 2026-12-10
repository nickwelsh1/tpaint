// Tablet Active Area Calibration panel: physical dimensions, fit modes,
// screen diagonal for exact 1:1 mm, overlay toggle, mouse test mode.
import { el, row, numInput, toggle, segmented } from '../dom.js';

export function buildTabletPanel(body, ctx) {
  const { getTablet, setTablet, getActiveArea } = ctx;

  function render() {
    body.textContent = '';
    const t = getTablet();

    body.append(
      row('Calibration', toggle({
        checked: t.enabled,
        onchange: (v) => setTablet({ enabled: v }),
        label: t.enabled ? 'Active' : 'Off',
      })),
      el('div', { class: 'tp-section-label', text: 'Tablet active area (mm)' }),
      row('Width mm', numInput({
        min: 10, max: 1000, step: 1, value: t.widthMm,
        onchange: (v) => setTablet({ widthMm: v }),
      })),
      row('Height mm', numInput({
        min: 10, max: 1000, step: 1, value: t.heightMm,
        onchange: (v) => setTablet({ heightMm: v }),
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
        onchange: (v) => setTablet({ screenDiagonalInches: v }),
      })),
      el('p', {
        style: { color: 'var(--tp-text-dim)', fontSize: '12px', margin: '4px 0 10px' },
        text: 'Diagonal only affects Exact 1:1 mm mode. Common tablets: Small 152×95, Medium 216×135, Large 320×200 mm.',
      }),
      el('div', { class: 'tp-section-label', text: 'Alignment' }),
      row('Horizontal', alignmentSeg(t.alignX, (v) => setTablet({ alignX: v }))),
      row('Vertical', alignmentSeg(t.alignY, (v) => setTablet({ alignY: v }))),
      el('div', { class: 'tp-section-label', text: 'Guides & input' }),
      row('Show active area', toggle({
        checked: t.showActiveArea,
        onchange: (v) => setTablet({ showActiveArea: v }),
      })),
      row('Constrain UI to area', toggle({
        checked: t.constrainUi,
        onchange: (v) => setTablet({ constrainUi: v }),
      })),
      row('Mouse test mode', toggle({
        checked: t.mouseTestMode,
        onchange: (v) => setTablet({ mouseTestMode: v }),
      })),
    );

    // Wire the select change (built with children for simplicity).
    const select = body.querySelector('select.tp-select');
    select.addEventListener('change', () => setTablet({ mode: select.value }));
    select.addEventListener('pointerdown', (e) => e.stopPropagation());

    // Live accuracy readout.
    const area = getActiveArea?.();
    if (area && t.enabled) {
      body.append(el('p', {
        style: { color: 'var(--tp-text-dim)', fontSize: '12px' },
        text: `Active area on screen: ${Math.round(area.w)} × ${Math.round(area.h)} px at (${Math.round(area.x)}, ${Math.round(area.y)}). Draw a circle on the tablet — on screen it must stay circular.`,
      }));
    }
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
