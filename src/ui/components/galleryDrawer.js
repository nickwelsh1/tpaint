// Gallery drawer: artwork cards with thumbnails, new-artwork presets,
// duplicate/delete, plus export/import entry points.
import { el, icon, iconBtn } from '../dom.js';
import { CANVAS_PRESETS } from '../../state/defaults.js';

export function createGallery({ uiStage, onOpen, onNew, onDuplicate, onDelete, onRename, listArtworks, onClose }) {
  const drawer = el('div', { class: 'tp-gallery' });
  uiStage.append(drawer);
  let open = false;
  // thumb object URLs are created per listArtworks() call; revoke the
  // previous batch before rendering anew or the blob URLs leak forever.
  let liveThumbUrls = [];

  function revokeThumbs() {
    for (const url of liveThumbUrls) URL.revokeObjectURL(url);
    liveThumbUrls = [];
  }

  async function render() {
    revokeThumbs();
    drawer.textContent = '';
    const head = el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px' } }, [
      el('h2', { text: 'Gallery', style: { flex: '1', margin: '0', fontSize: '20px' } }),
      iconBtn('close', { title: 'Close gallery', cls: 'tp-btn--close-gallery', onClick: () => hide() }),
    ]);
    drawer.append(head);

    // New artwork presets
    drawer.append(el('div', { class: 'tp-section-label', text: 'New artwork' }));
    const presetRow = el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } });
    for (const preset of CANVAS_PRESETS) {
      const btn = el('button', {
        class: `tp-format-btn tp-format-btn--preset-${preset.id}`,
        type: 'button',
        style: { flex: '0 0 auto', padding: '9px 13px' },
        'data-ui': 'button',
      }, [icon('new-artwork'), el('span', { text: preset.name })]);
      btn.addEventListener('click', async () => {
        if (preset.id === 'custom') {
          const w = Number(prompt('Width px', '2048'));
          const h = Number(prompt('Height px', '2048'));
          if (w > 0 && h > 0) onNew?.({ width: w, height: h, name: `Custom ${w}×${h}` });
        } else {
          onNew?.(preset);
        }
        hide();
      });
      presetRow.append(btn);
    }
    drawer.append(presetRow);

    drawer.append(el('div', { class: 'tp-section-label', text: 'Artworks' }));
    const grid = el('div', { class: 'tp-gallery-grid' });
    const artworks = await listArtworks();
    if (!artworks.length) {
      grid.append(el('p', { text: 'No saved artworks yet — just start painting.', style: { color: 'var(--tp-text-dim)' } }));
    }
    for (const art of artworks.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))) {
      const img = el('img', { alt: art.name });
      if (art.thumbUrl) {
        img.src = art.thumbUrl;
        liveThumbUrls.push(art.thumbUrl);
      }
      const titleEl = el('div', { text: art.name || 'Untitled' });
      const card = el('div', { class: 'tp-art-card', role: 'button', tabIndex: 0, 'data-ui': 'button' }, [
        img,
        el('div', { class: 'tp-art-meta' }, [
          titleEl,
          el('div', { class: 'tp-art-dims', text: `${art.width} × ${art.height}` }),
        ]),
        el('div', { class: 'tp-art-actions' }, [
          smallAction('pencil', 'Rename artwork', (e) => {
            e.stopPropagation();
            startArtworkRename(art, titleEl);
          }, 'tp-btn--rename-artwork'),
          smallAction('copy', 'Duplicate', (e) => {
            e.stopPropagation();
            onDuplicate?.(art.id);
          }, 'tp-btn--duplicate-artwork'),
          smallAction('trash', 'Delete', (e) => {
            e.stopPropagation();
            if (confirm(`Delete "${art.name}"?`)) {
              onDelete?.(art.id);
              render();
            }
          }, 'tp-btn--delete-artwork'),
        ]),
      ]);
      const openCard = () => {
        onOpen?.(art.id);
        hide();
      };
      card.addEventListener('click', openCard);
      card.addEventListener('keydown', (e) => {
        if (e.target !== card) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openCard();
        }
      });
      grid.append(card);
    }
    drawer.append(grid);
  }

  function startArtworkRename(art, titleEl) {
    const input = el('input', {
      class: 'tp-text-input tp-art-rename',
      value: art.name || 'Untitled',
      maxlength: 80,
      'data-ui': 'input',
    });
    titleEl.replaceWith(input);
    input.focus();
    input.select();
    let settled = false;
    const commit = async () => {
      if (settled) return;
      settled = true;
      const name = input.value.trim();
      if (name && name !== art.name) await onRename?.(art.id, name);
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

  function smallAction(iconId, title, onClick, cls = '') {
    const btn = iconBtn(iconId, { title, onClick, cls });
    btn.style.width = '30px';
    btn.style.height = '30px';
    return btn;
  }

  function show() {
    open = true;
    render();
    requestAnimationFrame(() => drawer.classList.add('open'));
  }

  function hide() {
    open = false;
    drawer.classList.remove('open');
    onClose?.();
  }

  return {
    show,
    hide,
    refresh: render,
    get isOpen() { return open; },
  };
}
