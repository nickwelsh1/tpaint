// Settings sheet: layout presets, undo depth, UI scale, tablet calibration
// entry point — one settings surface with sections.
import { el, row, slider, numInput, toggle, segmented, iconBtn } from '../dom.js';
import { buildTabletPanel } from './tabletCalibration.js';

export function buildSettingsPanel(body, ctx) {
  const {
    layouts, activeLayoutId, applyLayout, saveCustomLayout,
    getUndoSteps, setUndoSteps,
    tabletCtx, getPalmRejection, setPalmRejection,
  } = ctx;

  const tabs = el('div', { class: 'tp-tabs' });
  const content = el('div');
  let activeTab = 'layout';
  const tabDefs = [
    ['layout', 'Layout'],
    ['tablet', 'Tablet'],
    ['general', 'General'],
  ];

  function renderTabs() {
    tabs.textContent = '';
    for (const [id, label] of tabDefs) {
      const btn = el('button', {
        class: `tp-tab${activeTab === id ? ' is-active' : ''}`,
        type: 'button', text: label, 'data-ui': 'button',
      });
      btn.addEventListener('click', () => {
        activeTab = id;
        renderTabs();
        renderContent();
      });
      tabs.append(btn);
    }
  }

  function renderContent() {
    content.textContent = '';
    if (activeTab === 'layout') renderLayout();
    else if (activeTab === 'tablet') buildTabletPanel(content, tabletCtx);
    else renderGeneral();
  }

  function renderLayout() {
    content.append(el('div', { class: 'tp-section-label', text: 'UI layout presets' }));
    for (const layout of layouts()) {
      const rowEl = el('div', { class: 'tp-row', style: { justifyContent: 'space-between' } }, [
        el('span', { text: layout.name, style: { flex: '1', fontWeight: '600' } }),
        el('button', {
          class: `tp-btn tp-btn-wide${layout.id === activeLayoutId() ? ' is-active' : ''}`,
          type: 'button',
          text: layout.id === activeLayoutId() ? 'Active' : 'Apply',
          'data-ui': 'button',
          onclick: () => {
            applyLayout(layout.id);
            renderContent();
          },
        }),
      ]);
      content.append(rowEl);
    }
    content.append(el('button', {
      class: 'tp-btn tp-btn-wide',
      type: 'button',
      text: 'Save current as custom layout',
      'data-ui': 'button',
      onclick: () => {
        const name = prompt('Layout name', 'My Layout');
        if (name) {
          saveCustomLayout(name);
          renderContent();
        }
      },
    }));

    const layout = layouts().find((l) => l.id === activeLayoutId());
    if (layout) {
      content.append(
        el('div', { class: 'tp-section-label', text: 'Customize' }),
        row('Dock position', segmented({
          options: [
            { id: 'bottom-center', label: 'Bottom' },
            { id: 'left', label: 'Left' },
            { id: 'right', label: 'Right' },
          ],
          value: layout.dockPosition,
          onchange: (v) => applyLayout(layout.id, { dockPosition: v }),
        })),
        row('Sliders edge', segmented({
          options: [
            { id: 'left', label: 'Left' },
            { id: 'right', label: 'Right' },
          ],
          value: layout.sliderEdge,
          onchange: (v) => applyLayout(layout.id, { sliderEdge: v }),
        })),
        row('UI scale', slider({
          min: 0.75, max: 1.6, step: 0.05, value: layout.scaleFactor,
          oninput: (v) => applyLayout(layout.id, { scaleFactor: v }),
        })),
        row('Pinned brushes row', toggle({
          checked: layout.visibleWidgets.pinnedBrushes,
          onchange: (v) => applyLayout(layout.id, { visibleWidgets: { ...layout.visibleWidgets, pinnedBrushes: v } }),
        })),
        row('Selection/grid bar', toggle({
          checked: layout.visibleWidgets.selectionGridBar,
          onchange: (v) => applyLayout(layout.id, { visibleWidgets: { ...layout.visibleWidgets, selectionGridBar: v } }),
        })),
      );
    }
  }

  function renderGeneral() {
    content.append(
      row('Undo steps', slider({
        min: 5, max: 25, step: 1, value: getUndoSteps(),
        oninput: (v) => setUndoSteps(v),
      })),
      row('Palm rejection', toggle({
        checked: getPalmRejection(),
        onchange: (v) => setPalmRejection(v),
      })),
      el('div', { class: 'tp-section-label', text: 'Keyboard shortcuts' }),
      el('p', {
        style: { color: 'var(--tp-text-dim)', fontSize: '12px', lineHeight: '1.7' },
        html: 'B brush · E eraser · M rect select · L lasso · W wand · G fill · A alchemy · F fit · Z zen<br>[ ] brush size · Ctrl+Z undo · Ctrl+Shift+Z redo · Ctrl+A select all · Ctrl+D deselect · Space pan · Alt eyedropper',
      }),
    );
  }

  renderTabs();
  renderContent();
  body.append(tabs, content);
}
