// Brush panel: presets + pinned favorites grid, Tip / Dynamics / Grain tabs.
import { el, icon, slider, row, toggle, segmented } from '../dom.js';
import { maxBrushSize } from '../../state/defaults.js';
import { hsvToHex, hexToHsv, createRng, clamp01 } from '../../engine/brushes/colorMath.js';

// Tab selection persists across sheet rebuilds: the sheet refreshes in place
// when the active brush changes externally (pinned strip / keyboard), and
// resetting the user's tab mid-inspection would be jarring.
let lastActiveTab = 'presets';

export function buildBrushPanel(body, ctx) {
  const {
    getBrushes, getActiveBrush, setActiveBrush, updateBrush,
    pinnedIds, togglePin, onSaveCustom, showPinnedRow,
  } = ctx;

  const tabs = el('div', { class: 'tp-tabs', role: 'tablist' });
  const content = el('div');
  let activeTab = lastActiveTab;

  const tabDefs = [
    ['presets', 'Presets'],
    ['tip', 'Tip'],
    ['dynamics', 'Dynamics'],
    ['grain', 'Grain & Jitter'],
  ];

  function renderTabs() {
    tabs.textContent = '';
    for (const [id, label] of tabDefs) {
      const btn = el('button', {
        class: `tp-tab tp-tab--${id}${activeTab === id ? ' is-active' : ''}`,
        type: 'button',
        text: label,
        role: 'tab',
        'aria-selected': activeTab === id ? 'true' : 'false',
        'data-ui': 'button',
      });
      btn.addEventListener('click', () => {
        activeTab = id;
        lastActiveTab = id;
        renderTabs();
        renderContent();
      });
      tabs.append(btn);
    }
  }

  const pinnedRow = el('div', { class: 'tp-brush-panel__pinned-row' });

  function renderPinnedRow() {
    pinnedRow.textContent = '';
    if (!showPinnedRow?.()) return;
    const activeId = getActiveBrush()?.id;
    for (const id of pinnedIds().slice(0, 8)) {
      const brush = getBrushes().find((b) => b.id === id);
      if (!brush) continue;
      const btn = el('button', {
        class: `tp-btn tp-brush-panel__pinned-btn tp-brush-panel__pinned-btn--${brush.id}${brush.id === activeId ? ' is-active' : ''}`,
        type: 'button',
        title: brush.name,
        'aria-label': brush.name,
        'aria-pressed': brush.id === activeId ? 'true' : 'false',
        'data-ui': 'button',
      }, [icon(brush.icon || 'brush')]);
      btn.addEventListener('click', () => {
        setActiveBrush(brush.id);
        renderPinnedRow();
        renderContent();
      });
      pinnedRow.append(btn);
    }
  }

  function renderContent() {
    content.textContent = '';
    if (activeTab === 'presets') renderPresets();
    else if (activeTab === 'tip') renderTip();
    else if (activeTab === 'dynamics') renderDynamics();
    else renderGrain();
  }

  function renderPresets() {
    const grid = el('div', { class: 'tp-brush-grid' });
    for (const brush of getBrushes()) {
      const pinned = pinnedIds().includes(brush.id);
      const active = brush.id === getActiveBrush().id;
      const cell = el('div', {
        class: `tp-brush-cell tp-brush-cell--${brush.id}${active ? ' is-active' : ''}${pinned ? ' is-pinned' : ''}`,
        role: 'button',
        tabIndex: 0,
        'aria-label': `Select ${brush.name} brush`,
        'aria-pressed': active ? 'true' : 'false',
        'data-ui': 'button',
      }, [
        icon(brush.icon || 'brush'),
        el('span', { class: 'tp-brush-name', text: brush.name }),
      ]);
      const pin = el('button', {
        class: 'tp-pin-btn tp-brush-panel__pin-btn',
        type: 'button',
        title: pinned ? 'Unpin' : 'Pin to favorites',
        'aria-label': `${pinned ? 'Unpin' : 'Pin'} ${brush.name}`,
        'aria-pressed': pinned ? 'true' : 'false',
        'data-ui': 'button',
      }, [icon(pinned ? 'pin' : 'pin-off')]);
      pin.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePin(brush.id);
        renderPinnedRow();
        renderContent();
      });
      const activate = () => {
        setActiveBrush(brush.id);
        renderPinnedRow();
        renderContent();
      };
      cell.append(pin);
      cell.addEventListener('click', activate);
      cell.addEventListener('keydown', (e) => {
        if (e.target !== cell) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      });
      grid.append(cell);
    }
    content.append(grid);
    const saveRow = el('div', { class: 'tp-row' }, [
      el('button', {
        class: 'tp-btn tp-btn-wide tp-btn--save-preset',
        type: 'button',
        text: 'Save current as preset',
        'data-ui': 'button',
        onclick: () => {
          const name = prompt('Preset name', `${getActiveBrush().name} custom`);
          if (name) {
            onSaveCustom(name);
            renderContent();
          }
        },
      }),
    ]);
    content.append(saveRow);
  }

  function brushSlider(label, key, min, max, step = 1) {
    const brush = getActiveBrush();
    return row(label, slider({
      min, max, step,
      value: brush[key] ?? min,
      oninput: (v) => updateBrush({ [key]: v }),
    }));
  }

  // Panel-scoped chip renderer: jitter sliders must repaint the preview
  // live, not just colour picks and sheet rebuilds.
  let renderJitterChips = null;

  function brushSliderLive(label, key, min, max, step = 0.01) {
    const brush = getActiveBrush();
    return row(label, slider({
      min, max, step,
      value: brush[key] ?? min,
      oninput: (v) => {
        updateBrush({ [key]: v });
        renderJitterChips?.();
      },
    }));
  }

  function renderTip() {
    const brush = getActiveBrush();
    content.append(
      row('Shape', segmented({
        options: [
          { id: 'round', label: 'Round' },
          { id: 'soft', label: 'Soft' },
          { id: 'pencil', label: 'Pencil' },
          { id: 'block', label: 'Block' },
          { id: 'chisel', label: 'Chisel' },
          { id: 'spray', label: 'Spray' },
        ],
        value: brush.tip,
        onchange: (v) => updateBrush({ tip: v }),
      })),
      brushSlider('Size', 'size', 1, maxBrushSize()),
      brushSlider('Opacity %', 'opacity', 0.05, 1, 0.01),
      brushSlider('Hardness', 'hardness', 0, 1, 0.01),
      brushSlider('Squash', 'squash', 0, 0.9, 0.01),
      brushSlider('Spacing', 'spacing', 0.02, 3.0, 0.01),
      brushSlider('Smoothing', 'smoothing', 0, 0.9, 0.01),
    );
  }

  function renderDynamics() {
    content.append(
      brushSlider('Pressure size', 'pressureSize', 0, 1, 0.01),
      brushSlider('Pressure opa.', 'pressureOpacity', 0, 1, 0.01),
      brushSlider('Tilt elongate', 'tiltElongation', 0, 3, 0.05),
      row('Azimuth rotate', toggle({
        checked: getActiveBrush().azimuthRotate,
        onchange: (v) => updateBrush({ azimuthRotate: v }),
      })),
      brushSlider('Bristles', 'bristles', 0, 6, 1),
      brushSlider('Velocity fan', 'velocityFan', 0, 1.5, 0.05),
      brushSlider('Smear', 'smear', 0, 1, 0.01),
    );
  }

  // Live jitter preview chips: sample the current colour through the active
  // brush's jitter parameters. Rendered under Grain scale (the chips used to
  // live in the colour picker, far from the settings they visualise). The
  // render fn is registered with main.js so colour-picking updates the chips
  // live while both sheets are open side by side.
  function jitterPreviewRow() {
    const rowEl = el('div', { class: 'tp-jitter-preview' });
    function render() {
      rowEl.textContent = '';
      const j = ctx.getJitter?.() || { h: 0, s: 0, v: 0 };
      const hex = (ctx.getColor?.() || '#e63946');
      rowEl.append(el('span', { class: 'tp-row-label', text: 'Jitter', style: { flex: '0 0 auto' } }));
      const rng = createRng(99);
      const base = hexToHsv(hex);
      for (let i = 0; i < 6; i++) {
        const dh = (rng() - 0.5) * 2 * (j.h || 0);
        const ds = (rng() - 0.5) * 2 * (j.s || 0);
        const dv = (rng() - 0.5) * 2 * (j.v || 0);
        const chipHex = hsvToHex(base.h + dh, clamp01(base.s + ds), clamp01(base.v + dv));
        rowEl.append(el('div', { class: 'tp-jitter-chip', style: { background: chipHex } }));
      }
    }
    render();
    renderJitterChips = render;
    ctx.registerJitterPreview?.(render);
    return rowEl;
  }

  function renderGrain() {
    const brush = getActiveBrush();
    content.append(
      row('Paper grain', segmented({
        options: [
          { id: 'none', label: 'None' },
          { id: 'paper', label: 'Paper' },
          { id: 'canvas', label: 'Canvas' },
          { id: 'impasto', label: 'Impasto' },
          { id: 'noise', label: 'Noise' },
        ],
        value: brush.grain || 'none',
        onchange: (v) => updateBrush({ grain: v }),
      })),
      brushSlider('Grain depth', 'grainDepth', 0, 1, 0.01),
      brushSlider('Grain scale', 'grainScale', 0.3, 3, 0.05),
      jitterPreviewRow(),
      brushSliderLive('Hue jitter', 'jitterH', 0, 0.2, 0.005),
      brushSliderLive('Sat jitter', 'jitterS', 0, 0.5, 0.01),
      brushSliderLive('Val jitter', 'jitterV', 0, 0.5, 0.01),
    );
  }

  renderTabs();
  renderContent();
  renderPinnedRow();
  if (showPinnedRow?.()) body.append(pinnedRow);
  body.append(tabs, content);
}
