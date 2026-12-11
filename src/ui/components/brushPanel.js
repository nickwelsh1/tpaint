// Brush panel: presets + pinned favorites grid, Tip / Dynamics / Grain tabs.
import { el, icon, slider, row, toggle, segmented } from '../dom.js';
import { maxBrushSize } from '../../state/defaults.js';

// Tab selection persists across sheet rebuilds: the sheet refreshes in place
// when the active brush changes externally (pinned strip / keyboard), and
// resetting the user's tab mid-inspection would be jarring.
let lastActiveTab = 'presets';

export function buildBrushPanel(body, ctx) {
  const {
    getBrushes, getActiveBrush, setActiveBrush, updateBrush,
    pinnedIds, togglePin, onSaveCustom,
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
        renderContent();
      });
      const activate = () => {
        setActiveBrush(brush.id);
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
      brushSlider('Spacing', 'spacing', 0.02, 0.6, 0.01),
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
    );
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
      brushSlider('Hue jitter', 'jitterH', 0, 0.2, 0.005),
      brushSlider('Sat jitter', 'jitterS', 0, 0.5, 0.01),
      brushSlider('Val jitter', 'jitterV', 0, 0.5, 0.01),
    );
  }

  renderTabs();
  renderContent();
  body.append(tabs, content);
}
