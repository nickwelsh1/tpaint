// Settings sheet: layout presets, undo depth, UI scale, tablet calibration
// entry point — one settings surface with sections.
import { el, row, slider, numInput, toggle, segmented, iconBtn } from '../dom.js';
import { buildTabletPanel } from './tabletCalibration.js';

export function buildSettingsPanel(body, ctx) {
  const {
    layouts, activeLayoutId, activeLayout, applyLayout, saveCustomLayout,
    getUndoSteps, setUndoSteps,
    getGrid, setGrid,
    tabletCtx, getPalmRejection, setPalmRejection,
  } = ctx;

  const tabs = el('div', { class: 'tp-tabs', role: 'tablist' });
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
        class: `tp-tab tp-tab--${id}${activeTab === id ? ' is-active' : ''}`,
        type: 'button', text: label,
        role: 'tab',
        'aria-selected': activeTab === id ? 'true' : 'false',
        'data-ui': 'button',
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
          class: `tp-btn tp-btn-wide tp-btn--apply-layout tp-btn--apply-layout-${layout.id}${layout.id === activeLayoutId() ? ' is-active' : ''}`,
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
      class: 'tp-btn tp-btn-wide tp-btn--save-layout',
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

    const layout = activeLayout?.() || layouts().find((l) => l.id === activeLayoutId());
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
          onchange: (v) => {
            const cur = activeLayout?.() || layout;
            applyLayout(cur.id, { visibleWidgets: { ...cur.visibleWidgets, pinnedBrushes: v } });
          },
        })),
        row('Selection/grid bar', toggle({
          checked: layout.visibleWidgets.selectionGridBar,
          onchange: (v) => {
            const cur = activeLayout?.() || layout;
            applyLayout(cur.id, { visibleWidgets: { ...cur.visibleWidgets, selectionGridBar: v } });
          },
        })),
        row('Artwork preview', toggle({
          checked: !!layout.visibleWidgets.navigator,
          onchange: (v) => {
            const cur = activeLayout?.() || layout;
            applyLayout(cur.id, { visibleWidgets: { ...cur.visibleWidgets, navigator: v } });
          },
        })),
      );
    }
  }

  function renderGeneral() {
    const grid = getGrid?.() || { visible: false, type: 'square', spacing: 64, opacity: 0.5, snap: false };
    content.append(
      el('div', { class: 'tp-section-label', text: 'Grid' }),
      row('Show grid', toggle({
        checked: !!grid.visible,
        onchange: (v) => setGrid?.({ visible: v }),
      })),
      row('Grid type', segmented({
        options: [
          { id: 'square', label: 'Square' },
          { id: 'iso', label: 'Iso' },
          { id: 'perspective', label: 'Persp.' },
        ],
        value: grid.type || 'square',
        onchange: (v) => setGrid?.({ type: v, visible: true }),
      })),
      row('Grid size', slider({
        min: 8, max: 256, step: 4, value: grid.spacing || 64,
        format: (v) => `${Math.round(v)}px`,
        oninput: (v) => setGrid?.({ spacing: v, visible: true }),
      })),
      row('Grid opacity', slider({
        min: 0.1, max: 1, step: 0.05, value: grid.opacity ?? 0.5,
        oninput: (v) => setGrid?.({ opacity: v }),
      })),
      row('Grid snap', toggle({
        checked: !!grid.snap,
        onchange: (v) => setGrid?.({ snap: v }),
      })),
      el('div', { class: 'tp-section-label', text: 'App' }),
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
        html: 'Press <b>?</b> anytime for the full button & shortcut reference.<br>B brush · E eraser · A alchemy · M rect · L lasso · W wand · G fill · F fit · H flip view · Z zen · - / + zoom · [ ] size',
      }),
    );
  }

  renderTabs();
  renderContent();
  body.append(tabs, content);
}
