// Top-left floating pill: menu/gallery, undo, redo, fit-to-screen.
// On wide layouts this is the persistent top header bar equivalent.
import { el, iconBtn } from '../dom.js';

export function createTopPill({ onGallery, onUndo, onRedo, onFit, onFlipView, onZen }) {
  const undoBtn = iconBtn('undo', { title: 'Undo (2-finger tap / Ctrl+Z)', onClick: () => onUndo?.() });
  const redoBtn = iconBtn('redo', { title: 'Redo (3-finger tap / Ctrl+Shift+Z)', onClick: () => onRedo?.() });
  const flipBtn = iconBtn('mirror', { title: 'Flip view horizontally (H)', onClick: () => onFlipView?.() });
  const pill = el('div', { class: 'tp-pill tp-widget' }, [
    iconBtn('gallery', { title: 'Gallery', onClick: () => onGallery?.() }),
    undoBtn,
    redoBtn,
    iconBtn('fit-screen', { title: 'Fit to screen (F)', onClick: () => onFit?.() }),
    flipBtn,
    iconBtn('zen', { title: 'Zen mode (4-finger tap / Z)', onClick: () => onZen?.() }),
  ]);

  return {
    el: pill,
    setUndoRedo(canUndo, canRedo) {
      undoBtn.disabled = !canUndo;
      redoBtn.disabled = !canRedo;
    },
    setFlipped(active) {
      flipBtn.classList.toggle('is-active', !!active);
    },
  };
}
