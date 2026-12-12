// Virtual Stylus Router: when tablet calibration is enabled, pen input is
// aspect-remapped and native OS hit-testing no longer matches the visual
// cursor. We render a virtual cursor reticle at the remapped position and
// manually hit-test UI elements with elementsFromPoint, forwarding events
// to them synthetically. Touch bypasses remapping; mouse can opt in through
// the calibration panel's desktop test mode.
import {
  computeTabletTransform, mapNormalized, activeAreaRect, screenMmFromDiagonal,
  rotateInputNormalized,
} from './tabletMapper.js';
import { chooseShortcutBand, classifyShortcutPoint } from './tabletShortcuts.js';

export class StylusRouter {
  /**
   * @param {object} deps { root, uiStage, getTabletCfg, onShortcutTap, onShortcutSlider }
   */
  constructor({ root, uiStage, getTabletCfg, onShortcutTap = null, onShortcutSlider = null }) {
    this.root = root;
    this.uiStage = uiStage;
    this.getTabletCfg = getTabletCfg;
    this.onShortcutTap = onShortcutTap;
    this.onShortcutSlider = onShortcutSlider;
    this._transform = null;
    this._cursor = null;
    this._uiDragTarget = null;
    this._shortcutDrag = null;
    this._logicalScratch = { x: 0, y: 0 };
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

  /**
   * The OS cursor sits at the unmapped pen position and never aligns with
   * remapped input, so once pen input is genuinely routed on a touch device
   * (or a desktop mouse is impersonating the pen in test mode) the system
   * cursor is hidden app-wide — the virtual reticle is the only truthful
   * position. Desktop mice outside test mode are never routed, so they keep
   * their cursor. Released when calibration is switched off.
   */
  _syncSystemCursorHiding(pointerType) {
    const cfg = this.getTabletCfg();
    if (!cfg || !cfg.enabled) {
      document.body.classList.remove('tp-hide-sys-cursor');
      return;
    }
    if (!this.isActive(pointerType)) return;
    const touchDevice = (navigator.maxTouchPoints || 0) > 0;
    if (touchDevice || (pointerType === 'mouse' && cfg.mouseTestMode)) {
      document.body.classList.add('tp-hide-sys-cursor');
    }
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
      rotationDeg: cfg.rotationDeg,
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

  /** Raw screen position -> logical post-rotation normalized tablet point. */
  _logicalTabletPoint(clientX, clientY) {
    const t = this._getTransform();
    const xn = clientX / Math.max(1, window.innerWidth);
    const yn = clientY / Math.max(1, window.innerHeight);
    const logical = rotateInputNormalized(t.rotationDeg, xn, yn, this._logicalScratch);
    return { transform: t, u: logical.x, v: logical.y };
  }

  _shortcutHit(clientX, clientY) {
    const cfg = this.getTabletCfg();
    if (!cfg || !cfg.shortcutsEnabled) return null;
    const { transform, u, v } = this._logicalTabletPoint(clientX, clientY);
    const band = chooseShortcutBand(cfg, transform);
    const hit = classifyShortcutPoint(band, u, v);
    return hit ? { ...hit, band, transform, u, v } : null;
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

  /** pen/mouse pointerdown. Returns 'ui'/'shortcut' if consumed, else 'canvas'. */
  routeDown(e) {
    this._syncSystemCursorHiding(e.pointerType);
    if (!this.isActive(e.pointerType)) return 'canvas';

    // Shortcut bands live in physical tablet space and must be classified
    // before either screen remapping or UI hit-testing. They are intentionally
    // unreachable canvas/UI space once enabled.
    const shortcut = this._shortcutHit(e.clientX, e.clientY);
    if (shortcut) {
      this._shortcutDrag = {
        ...shortcut,
        startClientX: e.clientX,
        startClientY: e.clientY,
        moved: false,
      };
      this.hideCursor();
      return 'shortcut';
    }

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
    this._syncSystemCursorHiding(e.pointerType);
    if (!this.isActive(e.pointerType)) return;
    const p = this.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    this._moveCursor(p.x, p.y);
  }

  /** pen/mouse move during active UI or shortcut-band drag. */
  routeMoveDuringUiDrag(e) {
    if (this._shortcutDrag) {
      const drag = this._shortcutDrag;
      if (Math.hypot(e.clientX - drag.startClientX, e.clientY - drag.startClientY) > 6) {
        drag.moved = true;
      }
      if (drag.moved) {
        const { u, v } = this._logicalTabletPoint(e.clientX, e.clientY);
        const band = drag.band;
        const cu = Math.max(band.u0, Math.min(band.u1, u));
        const cv = Math.max(band.v0, Math.min(band.v1, v));
        const hit = classifyShortcutPoint(band, cu, cv);
        if (hit) {
          this.onShortcutSlider?.({
            side: drag.side,
            zone: drag.zone, // zone is locked at touchdown for the whole drag
            value: hit.along,
            across: hit.across,
            phase: 'move',
          });
        }
      }
      return;
    }
    if (!this._uiDragTarget) return;
    const p = this.remapScreenPoint(e.clientX, e.clientY, e.pointerType);
    this._moveCursor(p.x, p.y);
    this._forward(this._uiDragTarget, 'pointermove', e, p.x, p.y);
  }

  routeUp(e) {
    if (!this.isActive(e.pointerType)) return 'canvas';
    if (this._shortcutDrag) {
      const drag = this._shortcutDrag;
      this._shortcutDrag = null;
      if (!drag.moved) {
        this.onShortcutTap?.({ side: drag.side, zone: drag.zone });
      } else {
        const { u, v } = this._logicalTabletPoint(e.clientX, e.clientY);
        const band = drag.band;
        const cu = Math.max(band.u0, Math.min(band.u1, u));
        const cv = Math.max(band.v0, Math.min(band.v1, v));
        const hit = classifyShortcutPoint(band, cu, cv);
        this.onShortcutSlider?.({
          side: drag.side,
          zone: drag.zone,
          value: hit ? hit.along : 0,
          across: hit ? hit.across : 0,
          phase: 'end',
        });
      }
      return 'shortcut';
    }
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

  /** Whether a UI or shortcut-band drag is in progress. */
  get uiDragging() {
    return !!this._uiDragTarget || !!this._shortcutDrag;
  }

  /** Drop in-flight routed drag state without synthesizing pointerup/click. */
  reset() {
    this._uiDragTarget = null;
    this._shortcutDrag = null;
    this.hideCursor();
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
