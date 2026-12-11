// Layers panel: thumbnails, reorder, blend modes, alpha lock, clipping,
// select-from-layer, merge, duplicate, delete.
import { el, icon, iconBtn, row, slider } from '../dom.js';
import { LAYER_BLEND_MODES } from '../../engine/layerManager.js';

export function buildLayersPanel(body, ctx) {
  const {
    layerManager, thumbnails, onSelectFromLayer, refreshThumbnails,
  } = ctx;
  const list = el('div', { class: 'tp-layer-list' });

  function render() {
    list.textContent = '';
    // Display top layer first: iterate reversed (layers[0] is bottom).
    for (let i = layerManager.layers.length - 1; i >= 0; i--) {
      const layer = layerManager.layers[i];
      list.append(renderRow(layer, i));
    }
  }

  function renderRow(layer, index) {
    const thumb = el('canvas', { class: 'tp-layer-thumb', width: 44, height: 44 });
    paintThumb(thumb, layer);

    const visBtn = iconBtn(layer.visible ? 'eye' : 'eye-off', {
      title: 'Toggle visibility',
      cls: 'tp-layers-panel__vis-btn',
      onClick: () => {
        layerManager.setLayerProps(layer.id, { visible: !layer.visible });
        render();
      },
    });
    visBtn.classList.toggle('is-on', layer.visible);

    const alphaLockBtn = iconBtn('alpha-lock', {
      title: 'Alpha lock',
      cls: 'tp-layers-panel__alpha-lock-btn',
      onClick: () => {
        layerManager.setLayerProps(layer.id, { alphaLock: !layer.alphaLock });
        render();
      },
    });
    alphaLockBtn.classList.toggle('is-on', layer.alphaLock);

    const clipBtn = iconBtn('clipping-mask', {
      title: 'Clipping mask',
      cls: 'tp-layers-panel__clip-btn',
      onClick: () => {
        layerManager.setLayerProps(layer.id, { clipping: !layer.clipping });
        render();
      },
    });
    clipBtn.classList.toggle('is-on', layer.clipping);

    const nameEl = el('div', { class: 'tp-layer-name', text: layer.name });
    const renameBtn = iconBtn('pencil', {
      title: 'Rename layer',
      cls: 'tp-layer-rename',
      onClick: () => startLayerRename(layer, nameEl),
    });
    const rowEl = el('div', {
      class: `tp-layer-row${layer.id === layerManager.activeLayerId ? ' is-active' : ''}`,
    }, [
      el('span', { class: 'tp-layer-drag', dataset: { ui: 'drag-handle' } }, [icon('drag-handle')]),
      thumb,
      el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('div', { class: 'tp-layer-name-row' }, [nameEl, renameBtn]),
        renderLayerControls(layer),
      ]),
      visBtn,
      alphaLockBtn,
      clipBtn,
    ]);

    rowEl.addEventListener('click', (e) => {
      if (e.target.closest('.tp-btn') || e.target.closest('.tp-layer-drag') || e.target.closest('select')) return;
      if ((e.ctrlKey || e.metaKey)) {
        onSelectFromLayer?.(layer.id);
        return;
      }
      layerManager.setActive(layer.id);
      render();
    });

    // Reorder via drag handle.
    const dragHandle = rowEl.querySelector('.tp-layer-drag');
    dragHandle.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const startY = e.clientY;
      const startIndex = layerManager.indexOf(layer.id);
      const rowH = rowEl.getBoundingClientRect().height + 6;
      const move = (ev) => {
        const rows = Math.round((ev.clientY - startY) / rowH);
        // list displays reversed: dragging up visually = higher index
        const target = Math.max(0, Math.min(layerManager.layers.length - 1, startIndex - rows));
        if (target !== layerManager.indexOf(layer.id)) {
          layerManager.reorderLayer(layer.id, target);
          render();
        }
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });

    return rowEl;
  }

  function startLayerRename(layer, nameEl) {
    const input = el('input', {
      class: 'tp-text-input tp-layer-rename-input',
      value: layer.name,
      maxlength: 64,
      'data-ui': 'input',
    });
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let settled = false;
    const commit = () => {
      if (settled) return;
      settled = true;
      const name = input.value.trim();
      if (name && name !== layer.name) layerManager.setLayerProps(layer.id, { name });
      render();
    };
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') {
        settled = true;
        render();
      }
    });
    input.addEventListener('blur', commit);
  }

  function renderLayerControls(layer) {
    const wrap = el('div', { style: { display: 'flex', gap: '6px', marginTop: '4px', alignItems: 'center' } });
    const blend = el('select', { class: 'tp-select', style: { flex: '0 0 92px', fontSize: '11px' } });
    for (const mode of LAYER_BLEND_MODES) {
      const opt = el('option', { value: mode, text: mode });
      if (layer.blendMode === mode) opt.selected = true;
      blend.append(opt);
    }
    blend.addEventListener('change', () => {
      layerManager.setLayerProps(layer.id, { blendMode: blend.value });
    });
    blend.addEventListener('pointerdown', (e) => e.stopPropagation());
    const opa = slider({
      min: 0, max: 1, step: 0.01, value: layer.opacity,
      oninput: (v) => layerManager.setLayerProps(layer.id, { opacity: v }),
    });
    opa.style.maxWidth = '130px';
    wrap.append(blend, opa);
    return wrap;
  }

  function paintThumb(canvas, layer) {
    const thumb = thumbnails?.get(layer.id);
    const ctx2d = canvas.getContext('2d');
    ctx2d.clearRect(0, 0, 44, 44);
    if (thumb) {
      ctx2d.drawImage(thumb, 0, 0, 44, 44);
    }
  }

  // Toolbar row: add / duplicate / merge / delete / select-from-layer
  const toolbar = el('div', { class: 'tp-row', style: { gap: '4px' } }, [
    iconBtn('plus', {
      title: 'Add layer',
      cls: 'tp-btn--layer-add',
      onClick: () => { layerManager.addLayer(); render(); refreshThumbnails?.(); },
    }),
    iconBtn('copy', {
      title: 'Duplicate layer',
      cls: 'tp-btn--layer-duplicate',
      onClick: () => { layerManager.duplicateLayer(layerManager.activeLayerId); render(); },
    }),
    iconBtn('layer-merge', {
      title: 'Merge down',
      cls: 'tp-btn--layer-merge',
      onClick: () => { layerManager.mergeDown(layerManager.activeLayerId); render(); },
    }),
    iconBtn('marching-ants', {
      title: 'Select from layer alpha (or Ctrl+Click layer)',
      cls: 'tp-btn--select-from-layer',
      onClick: () => onSelectFromLayer?.(layerManager.activeLayerId),
    }),
    iconBtn('trash', {
      title: 'Delete layer',
      cls: 'tp-btn--layer-delete',
      onClick: () => { layerManager.deleteLayer(layerManager.activeLayerId); render(); },
    }),
  ]);

  body.append(toolbar, list);
  render();
}
