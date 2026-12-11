// Top-left floating pill: menu/gallery, undo, redo, fit-to-screen.
// On wide layouts this is the persistent top header bar equivalent.
import { el, iconBtn } from '../dom.js';

export function createTopPill({ onGallery, onUndo, onRedo, onFit, onFlipView, onZen }) {
  const undoBtn = iconBtn('undo', { title: 'Undo (2-finger tap / Ctrl+Z)', cls: 'tp-btn--undo', onClick: () => onUndo?.() });
  const redoBtn = iconBtn('redo', { title: 'Redo (3-finger tap / Ctrl+Shift+Z)', cls: 'tp-btn--redo', onClick: () => onRedo?.() });
  const flipBtn = iconBtn('mirror', { title: 'Flip view horizontally (H)', cls: 'tp-btn--flip-view', onClick: () => onFlipView?.() });
  flipBtn.setAttribute('aria-pressed', 'false');
  const pill = el('div', { class: 'tp-pill tp-widget tp-top-pill' }, [
    iconBtn('gallery', { title: 'Gallery', cls: 'tp-btn--gallery', onClick: () => onGallery?.() }),
    undoBtn,
    redoBtn,
    iconBtn('fit-screen', { title: 'Fit to screen (F)', cls: 'tp-btn--fit-screen', onClick: () => onFit?.() }),
    flipBtn,
    iconBtn('zen', { title: 'Zen mode (Z)', cls: 'tp-btn--zen', onClick: () => onZen?.() }),
  ]);

  return {
    el: pill,
    setUndoRedo(canUndo, canRedo) {
      undoBtn.disabled = !canUndo;
      redoBtn.disabled = !canRedo;
    },
    setFlipped(active) {
      flipBtn.classList.toggle('is-active', !!active);
      flipBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    },
  };
}
