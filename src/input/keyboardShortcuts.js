// Desktop keyboard shortcuts. B/E/L/G/S/M select tools, [ ] brush size,
// Ctrl/Cmd+Z / Ctrl/Cmd+Shift+Z undo/redo, Space temporary pan, Alt eyedropper.
export class KeyboardShortcuts {
  constructor() {
    this.onTool = null;       // (toolId)
    this.onUndo = null;
    this.onRedo = null;
    this.onBrushSize = null;  // (delta)
    this.onSpacePan = null;   // (active)
    this.onAltEyedropper = null; // (active)
    this.onZen = null;
    this.onFit = null;
    this.onZoom = null;       // (factor)
    this.onFlipView = null;
    this.onHelp = null;
    this.onEscape = null;
    this.onDeleteLayer = null;
    this.onNewLayer = null;
    this.onDeselect = null;
    this.onSelectAll = null;
    this._spaceDown = false;
    this._altDown = false;

    window.addEventListener('keydown', (e) => this._down(e));
    window.addEventListener('keyup', (e) => this._up(e));
    window.addEventListener('blur', () => this._reset());
  }

  _typing(e) {
    const t = e.target;
    if (!t) return false;
    if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
    if (t.tagName === 'INPUT') {
      const nonText = ['checkbox', 'radio', 'range', 'button', 'submit', 'reset', 'color'];
      return !nonText.includes((t.type || 'text').toLowerCase());
    }
    return false;
  }

  _down(e) {
    if (this._typing(e)) return;
    const mod = e.ctrlKey || e.metaKey;

    if (e.code === 'Space' && !this._spaceDown) {
      this._spaceDown = true;
      if (this.onSpacePan) this.onSpacePan(true);
      e.preventDefault();
      return;
    }
    if (e.key === 'Alt' && !this._altDown) {
      this._altDown = true;
      if (this.onAltEyedropper) this.onAltEyedropper(true);
      e.preventDefault();
      return;
    }

    if (mod && e.code === 'KeyZ') {
      if (e.shiftKey) {
        if (this.onRedo) this.onRedo();
      } else if (this.onUndo) this.onUndo();
      e.preventDefault();
      return;
    }
    if (mod && e.code === 'KeyY') {
      if (this.onRedo) this.onRedo();
      e.preventDefault();
      return;
    }
    if (mod && e.code === 'KeyA') {
      if (this.onSelectAll) this.onSelectAll();
      e.preventDefault();
      return;
    }
    if (mod && e.code === 'KeyD') {
      if (this.onDeselect) this.onDeselect();
      e.preventDefault();
      return;
    }
    if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-' || e.key === '_') {
      this.onZoom?.(1 / 1.25);
      e.preventDefault();
      return;
    }
    if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+' || e.key === '=') {
      this.onZoom?.(1.25);
      e.preventDefault();
      return;
    }
    if (mod) return;

    if (e.key === '?') {
      this.onHelp?.();
      e.preventDefault();
      return;
    }

    switch (e.code) {
      case 'KeyB': this.onTool?.('brush'); break;
      case 'KeyE': this.onTool?.('eraser'); break;
      case 'KeyL': this.onTool?.('select-lasso'); break;
      case 'KeyM': this.onTool?.('select-rect'); break;
      case 'KeyW': this.onTool?.('wand'); break;
      case 'KeyG': this.onTool?.('fill'); break;
      case 'KeyI': this.onTool?.('eyedropper'); break;
      case 'KeyX': this.onSwapColors?.(); break;
      case 'KeyA': this.onTool?.('alchemy'); break;
      case 'KeyF': this.onFit?.(); break;
      case 'KeyH': this.onFlipView?.(); break;
      case 'KeyZ': if (!mod) this.onZen?.(); break;
      case 'BracketLeft': this.onBrushSize?.(-1); break;
      case 'BracketRight': this.onBrushSize?.(1); break;
      case 'Escape': this.onEscape?.(); break;
      case 'Delete':
      case 'Backspace': this.onDeleteLayer?.(); break;
      default: break;
    }
  }

  _up(e) {
    if (e.code === 'Space') {
      this._spaceDown = false;
      if (this.onSpacePan) this.onSpacePan(false);
    }
    if (e.key === 'Alt') {
      this._altDown = false;
      if (this.onAltEyedropper) this.onAltEyedropper(false);
    }
  }

  _reset() {
    this._spaceDown = false;
    this._altDown = false;
    if (this.onSpacePan) this.onSpacePan(false);
    if (this.onAltEyedropper) this.onAltEyedropper(false);
  }
}
