// Sheet manager: mobile bottom sheets (<=35dvh) and desktop floating
// edge-snapping palettes share one shell component.
import { el, iconBtn, makeDraggable } from '../dom.js';

export class SheetManager {
  constructor(uiStage) {
    this.stage = uiStage;
    this.current = null;
    this.sheets = new Map();
  }

  /**
   * Register a sheet.
   * @param {string} id
   * @param {object} def { title, build(bodyEl), onClose? }
   */
  register(id, def) {
    const grip = el('div', { class: 'tp-sheet-grip' });
    const closeBtn = iconBtn('close', {
      title: 'Close',
      onClick: () => this.close(),
    });
    const head = el('div', { class: 'tp-sheet-head' }, [
      el('div', { class: 'tp-sheet-title', text: def.title }),
      closeBtn,
    ]);
    const body = el('div', { class: 'tp-sheet-body' });
    const sheet = el('div', { class: 'tp-sheet', dataset: { sheet: id } }, [grip, head, body]);
    sheet.style.display = 'none';
    this.stage.append(sheet);
    this.sheets.set(id, { def, sheet, body });

    // Grip drag down closes on mobile.
    makeDraggable(grip, {
      onmove: (dx, dy) => {
        if (dy > 60) this.close();
      },
    });
    return sheet;
  }

  open(id) {
    if (this.current === id) {
      this.close();
      return false;
    }
    this.close();
    const entry = this.sheets.get(id);
    if (!entry) return false;
    entry.body.textContent = '';
    entry.def.build(entry.body, () => this.close());
    entry.sheet.style.display = '';
    requestAnimationFrame(() => entry.sheet.classList.add('open'));
    this.current = id;
    return true;
  }

  close() {
    if (!this.current) return;
    const entry = this.sheets.get(this.current);
    if (entry) {
      entry.sheet.classList.remove('open');
      const sheetEl = entry.sheet;
      setTimeout(() => {
        if (!sheetEl.classList.contains('open')) sheetEl.style.display = 'none';
      }, 280);
      entry.def.onClose?.();
    }
    this.current = null;
  }

  /**
   * Rebuild the currently open sheet's body in place (no close/open toggle).
   * Used when state the sheet displays changes from OUTSIDE the sheet —
   * e.g. picking a brush from the pinned strip while the brush sheet is open
   * must refresh the Tip/Dynamics sliders to the new brush's values.
   */
  refresh() {
    if (!this.current) return;
    const entry = this.sheets.get(this.current);
    if (!entry) return;
    entry.body.textContent = '';
    entry.def.build(entry.body, () => this.close());
  }

  isOpen(id) {
    return this.current === id;
  }
}
