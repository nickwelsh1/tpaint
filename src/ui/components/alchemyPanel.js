// Alchemy panel: generative mode picker + symmetry axes/mirror config.
import { el, icon, row, slider, toggle, segmented } from '../dom.js';

export function buildAlchemyPanel(body, ctx) {
  const { getAlchemy, setAlchemy, getSymmetry, setSymmetry } = ctx;

  function render() {
    body.textContent = '';
    const alchemy = getAlchemy();
    const sym = getSymmetry();

    body.append(
      row('Alchemy brush', segmented({
        options: [
          { id: 'ribbon', icon: 'ribbon', label: 'Ribbon' },
          { id: 'autofill', icon: 'auto-fill-lasso', label: 'Auto-Fill' },
          { id: 'xshapes', icon: 'x-shapes', label: 'X Shapes' },
          { id: 'scatter', icon: 'scatter', label: 'Scatter' },
          { id: 'blind', icon: 'blind-contour', label: 'Blind' },
        ],
        value: alchemy.mode,
        onchange: (v) => { setAlchemy({ mode: v, enabled: true }); render(); },
      })),
    );

    if (alchemy.mode === 'ribbon' || alchemy.mode === 'blind' || alchemy.mode === 'xshapes') {
      body.append(row(alchemy.mode === 'xshapes' ? 'Reach' : 'Ribbon width', slider({
        min: 4, max: 120, step: 1, value: alchemy.ribbonWidth,
        oninput: (v) => setAlchemy({ ribbonWidth: v }),
      })));
    }
    if (alchemy.mode === 'autofill') {
      body.append(row('Fill style', segmented({
        options: [
          { id: 'flat', label: 'Flat' },
          { id: 'gradient', label: 'Gradient' },
        ],
        value: alchemy.fillMode,
        onchange: (v) => setAlchemy({ fillMode: v }),
      })));
    }
    if (alchemy.mode === 'scatter') {
      body.append(
        row('Shape', segmented({
          options: [
            { id: 'polygon', label: 'Poly' },
            { id: 'splatter', label: 'Splatter' },
          ],
          value: alchemy.scatterShape,
          onchange: (v) => setAlchemy({ scatterShape: v }),
        })),
        row('Amount', slider({
          min: 1, max: 12, step: 1, value: alchemy.scatterAmount,
          oninput: (v) => setAlchemy({ scatterAmount: v }),
        })),
      );
    }

    body.append(
      row('Displace', slider({
        min: 0, max: 100, step: 1, value: Math.round((alchemy.displace || 0) * 100),
        oninput: (v) => setAlchemy({ displace: v / 100, enabled: true }),
      })),
      row('Alternate colors', toggle({
        checked: !!alchemy.invert,
        onchange: (v) => setAlchemy({ invert: v, enabled: true }),
        label: alchemy.invert ? 'On' : 'Off',
      })),
    );

    body.append(el('div', { class: 'tp-section-label', text: 'Symmetry' }));
    body.append(
      row('Kaleidoscope', toggle({
        checked: sym.enabled,
        onchange: (v) => setSymmetry({ enabled: v }),
        label: sym.enabled ? 'On' : 'Off',
      })),
      row('Radial axes', slider({
        min: 1, max: 16, step: 1, value: sym.axes,
        oninput: (v) => setSymmetry({ axes: v, enabled: true }),
      })),
      row('Mirror horizontal', toggle({
        checked: sym.mirrorH,
        onchange: (v) => setSymmetry({ mirrorH: v, enabled: true }),
      })),
      row('Mirror vertical', toggle({
        checked: sym.mirrorV,
        onchange: (v) => setSymmetry({ mirrorV: v, enabled: true }),
      })),
      el('p', {
        style: { color: 'var(--tp-text-dim)', fontSize: '12px', margin: '8px 0' },
        text: 'Drag the pivot gizmo on canvas to move the symmetry center.',
      }),
    );
  }

  render();
}
