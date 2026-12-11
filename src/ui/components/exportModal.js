// Export / import sheet: PNG, JPEG, WebP, .artpack in/out, lazy PSD.
import { el, icon } from '../dom.js';

export function buildExportPanel(body, ctx) {
  const { onExportRaster, onExportArtpack, onImportArtpack, onExportPsd, onImportImage } = ctx;

  body.append(el('div', { class: 'tp-section-label', text: 'Export' }));
  const grid = el('div', { class: 'tp-format-grid' });

  const formats = [
    { id: 'png', icon: 'file-image', label: 'PNG', desc: 'Lossless + alpha' },
    { id: 'jpeg', icon: 'file-image', label: 'JPEG', desc: 'Small, white bg' },
    { id: 'webp', icon: 'file-image', label: 'WebP', desc: 'Modern compact' },
    { id: 'artpack', icon: 'file-zip', label: '.artpack', desc: 'Layers project' },
    { id: 'psd', icon: 'file-zip', label: 'PSD', desc: 'Photoshop layers' },
  ];
  for (const f of formats) {
    const btn = el('button', { class: `tp-format-btn tp-format-btn--${f.id}`, type: 'button', 'data-ui': 'button' }, [
      icon(f.icon),
      el('span', {}, [f.label, el('small', { text: f.desc })]),
    ]);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        if (f.id === 'artpack') await onExportArtpack?.();
        else if (f.id === 'psd') await onExportPsd?.();
        else await onExportRaster?.(f.id);
      } finally {
        btn.disabled = false;
      }
    });
    grid.append(btn);
  }
  body.append(grid);

  body.append(el('div', { class: 'tp-section-label', text: 'Import' }));
  const importGrid = el('div', { class: 'tp-format-grid' });
  const artpackBtn = el('button', { class: 'tp-format-btn tp-format-btn--import-artpack', type: 'button', 'data-ui': 'button' }, [
    icon('file-zip'),
    el('span', {}, ['Open .artpack', el('small', { text: 'Restore project' })]),
  ]);
  artpackBtn.addEventListener('click', () => pickFile('.artpack,.zip', async (file) => {
    await onImportArtpack?.(file);
  }));
  const imageBtn = el('button', { class: 'tp-format-btn tp-format-btn--import-image', type: 'button', 'data-ui': 'button' }, [
    icon('file-image'),
    el('span', {}, ['Import image', el('small', { text: 'Onto new layer' })]),
  ]);
  imageBtn.addEventListener('click', () => pickFile('image/png,image/jpeg,image/webp', async (file) => {
    await onImportImage?.(file);
  }));
  importGrid.append(artpackBtn, imageBtn);
  body.append(importGrid);
}

function pickFile(accept, onFile) {
  const input = el('input', { type: 'file', accept, style: { display: 'none' } });
  document.body.append(input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (file) await onFile(file);
  });
  input.click();
}
