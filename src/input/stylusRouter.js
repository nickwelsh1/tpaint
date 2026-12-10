// Virtual Stylus Router: when tablet calibration is enabled, pen input is
// aspect-remapped and native OS hit-testing no longer matches the visual
// cursor. We render a virtual cursor reticle at the remapped position and
// manually hit-test UI elements with elementsFromPoint, forwarding events
// to them synthetically. Mouse/touch bypass remapping entirely.
import { computeTabletTransform, mapNormalized, activeAreaRect, screenMmFromDiagonal } from './tabletMapper.js';

export class StylusRouter {
  /**
   * @param {object} deps { root, uiStage, getTabletCfg: () => tablet settings }
   */
  constructor({ root, uiStage, getTabletCfg }) {
    this.root = root;
    this.uiStage = uiStage;
    this.getTabletCfg = getTabletCfg;
    this._transform = null;
    this._cursor = null;
    this._uiDragTarget = null;
    this.onActiveAreaChange = null;
  }

  /** Lazily create the virtual cursor element. */
  _ensureCursor() {
    if (this._cursor) return this._cursor;
    const el = document.createElement('div');
    el.className = 'tp-cursor';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    this._cursor = el;
    return el;
  }

  isActive(pointerType) {
    const cfg = this.getTabletCfg();
    if (!cfg || !cfg.enabled) return false;
    if (pointerType === 'pen') return true;
    if (pointerType === 'mouse' && cfg.mouseTestMode) return true;
    return false;
  }

  _getTransform() {
    const cfg = this.getTabletCfg();
    const screenW = window.innerWidth;
    const screenH = window.innerHeight;
    const mm = screenMmFromDiagonal(cfg.screenDiagonalInches, screenW, screenH);
    return computeTabletTransform({
      widthMm: cfg.widthMm,
      heightMm: cfg.heightMm,
      screenW,
      screenH,
      screenWidthMm: mm.widthMm,
      screenHeightMm: mm.heightMm,
      mode: cfg.mode,
      alignX: cfg.alignX,
      alignY: cfg.alignY,
    });
  }

  /** Remap a screen point for stylus input. Non-stylus passes through. */
  remapScreenPoint(clientX, clientY, pointerType) {
    if (!this.isActive(pointerType)) return { x: clientX, y: clientY };
    const t = this._getTransform();
    const out = mapNormalized(t, clientX / window.innerWidth, clientY / window.innerHeight);
    return { x: out.x * window.innerWidth, y: out.y * window.innerHeight };
  }

  /** Active area rect in CSS px for overlays + UI constraining. */
  getActiveArea() {
    const cfg = this.getTabletCfg();
    if (!cfg || !cfg.enabled) return null;
    const t = this._getTransform();
    return activeAreaRect(t, window.innerWidth, window.innerHeight);
  }

  _hitTestUI(x, y) {
    if (!this.uiStage) return null;
    const els = document.elementsFromPoint(x, y);
    for (const el of els) {
      if (el.classList && (el.classList.contains('tp-cursor') || el.classList.contains('tp-calibration-guide'))) {
        continue;
      }
      if (this.uiStage.contains(el)) {
        // Find nearest interactive ancestor inside the UI.
        const target = el.closest('[data-ui], button, input, select, [role="slider"], .tp-clickable');
        if (target && this.uiStage.contains(target)) return target;
        return null; // hit UI backdrop but nothing interactive -> canvas gets it
      }
    }
    return null;
  }

  _forward(el, type, e, x, y) {
    const ev = new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: e.button,
      buttons: e.buttons,
      pointerType: e.pointerType,
      pointerId: e.pointerId,
      pressure: e.pressure,
      isPrimary: e.isPrimary,
    });
    ev.__tpSynthetic = true;
    el.dispatchEvent(ev);
  }

  /** pen/mouse pointerdown. Returns 'ui' if consumed by interface, else 'canvas'. */
  routeDown(e) {
    if (!this.isActive(e.pointerType)) return 'canvas';
    const p = this.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    this._moveCursor(p.x, p.y);
    const target = this._hitTestUI(p.x, p.y);
    if (target) {
      this._uiDragTarget = target;
      target.focus?.();
      this._forward(target, 'pointerdown', e, p.x, p.y);
      // click activation happens on up (matches native semantics)
      return 'ui';
    }
    return 'canvas';
  }

  /** pen hover (no buttons) — move virtual cursor. */
  routeHover(e) {
    if (!this.isActive(e.pointerType)) return;
    const p = this.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    this._moveCursor(p.x, p.y);
  }

  /** pen/mouse move during active UI drag; called by input controller. */
  routeMoveDuringUiDrag(e) {
    if (!this._uiDragTarget) return;
    const p = this.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    this._moveCursor(p.x, p.y);
    this._forward(this._uiDragTarget, 'pointermove', e, p.x, p.y);
  }

  routeUp(e) {
    if (!this.isActive(e.pointerType)) return 'canvas';
    const p = this.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    this._moveCursor(p.x, p.y);
    if (this._uiDragTarget) {
      const target = this._uiDragTarget;
      this._forward(target, 'pointerup', e, p.x, p.y);
      this._uiDragTarget = null;
      // click if released over the same control
      const now = this._hitTestUI(p.x, p.y);
      if (now === target || (now && target.contains(now))) {
        this._forward(target, 'click', e, p.x, p.y);
      }
      return 'ui';
    }
    return 'canvas';
  }

  /** Whether a UI drag is in progress (input controller queries per move). */
  get uiDragging() {
    return !!this._uiDragTarget;
  }

  _moveCursor(x, y) {
    const cfg = this.getTabletCfg();
    const el = this._ensureCursor();
    el.style.display = cfg && cfg.enabled ? 'block' : 'none';
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  }

  hideCursor() {
    if (this._cursor) this._cursor.style.display = 'none';
  }
}
