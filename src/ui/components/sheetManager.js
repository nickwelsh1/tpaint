// Sheet manager: mobile bottom sheets (<=35dvh) and desktop floating
// edge-snapping palettes share one shell component.
//
// Concurrency model: sheets dock to a screen edge (def.dock, default right).
// On wide containers each edge hosts at most one sheet — opening a sheet
// closes only its same-edge neighbour, so e.g. Brush (right) and Color
// (left) stay open together on desktop/tablet. On narrow containers sheets
// are full-width bottom sheets, so opening any sheet closes the rest.
import { el, iconBtn, makeDraggable } from '../dom.js';

const WIDE_BREAKPOINT = 900; // mirrors the @container (min-width: 900px) rule

export class SheetManager {
  constructor(uiStage) {
    this.stage = uiStage;
    this.openIds = new Set();
    this.sheets = new Map();

    // Crossing into the narrow layout with two panels open would stack two
    // full-width bottom sheets on top of each other — keep the most recent.
    if (typeof ResizeObserver !== 'undefined') {
      let wasWide = this._isWide();
      new ResizeObserver(() => {
        const wide = this._isWide();
        if (wasWide && !wide && this.openIds.size > 1) {
          const keep = [...this.openIds].pop();
          for (const openId of [...this.openIds]) { if (openId !== keep) this.close(openId); }
        }
        wasWide = wide;
      }).observe(uiStage);
    }
  }

  /**
   * Register a sheet.
   * @param {string} id
   * @param {object} def { title, build(bodyEl), onClose?, dock?: 'left'|'right' }
   */
  register(id, def) {
    const dock = def.dock === 'left' ? 'left' : 'right';
    const grip = el('div', { class: 'tp-sheet-grip' });
    const closeBtn = iconBtn('close', {
      title: 'Close',
      cls: 'tp-sheet__close-btn',
      onClick: () => this.close(id),
    });
    const head = el('div', { class: 'tp-sheet-head' }, [
      el('div', { class: 'tp-sheet-title', text: def.title }),
      closeBtn,
    ]);
    const body = el('div', { class: 'tp-sheet-body' });
    const sheet = el('div', { class: `tp-sheet tp-sheet--${id} tp-sheet--${dock}`, dataset: { sheet: id } }, [grip, head, body]);
    sheet.style.display = 'none';
    this.stage.append(sheet);
    this.sheets.set(id, { def, sheet, body, dock });

    // Grip drag down closes on mobile.
    makeDraggable(grip, {
      onmove: (dx, dy) => {
        if (dy > 60) this.close(id);
      },
    });
    return sheet;
  }

  _isWide() {
    return this.stage.clientWidth >= WIDE_BREAKPOINT;
  }

  open(id) {
    if (this.openIds.has(id)) {
      this.close(id);
      return false;
    }
    const entry = this.sheets.get(id);
    if (!entry) return false;
    // Evict occupants: everything on narrow screens, same-edge only on wide.
    for (const openId of [...this.openIds]) {
      const other = this.sheets.get(openId);
      if (!this._isWide() || other?.dock === entry.dock) this.close(openId);
    }
    entry.body.textContent = '';
    entry.def.build(entry.body, () => this.close(id));
    entry.sheet.style.display = '';
    requestAnimationFrame(() => entry.sheet.classList.add('open'));
    this.openIds.add(id);
    return true;
  }

  close(id = null) {
    const ids = id ? [id] : [...this.openIds];
    for (const closeId of ids) {
      if (!this.openIds.has(closeId)) continue;
      const entry = this.sheets.get(closeId);
      if (entry) {
        entry.sheet.classList.remove('open');
        const sheetEl = entry.sheet;
        setTimeout(() => {
          if (!sheetEl.classList.contains('open')) sheetEl.style.display = 'none';
        }, 280);
        entry.def.onClose?.();
      }
      this.openIds.delete(closeId);
    }
  }

  /**
   * Rebuild open sheets' bodies in place (no close/open toggle).
   * Used when state the sheet displays changes from OUTSIDE the sheet —
   * e.g. picking a brush from the pinned strip while the brush sheet is open
   * must refresh the Tip/Dynamics sliders to the new brush's values.
   * With no argument every open sheet refreshes; pass an id to target one.
   */
  refresh(id = null) {
    const ids = id ? [id] : [...this.openIds];
    for (const refreshId of ids) {
      if (!this.openIds.has(refreshId)) continue;
      const entry = this.sheets.get(refreshId);
      if (!entry) continue;
      entry.body.textContent = '';
      entry.def.build(entry.body, () => this.close(refreshId));
    }
  }

  isOpen(id) {
    return this.openIds.has(id);
  }
}
