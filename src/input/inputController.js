// Central pointer input pipeline. Capture-phase listener on the app root:
// extracts coalesced samples + stylus telemetry, separates touch gestures
// from drawing input, and delegates pen/mouse routing to the StylusRouter.
//
// Output callbacks (canvas-space, tablet-remapped, grid-snapped points):
//   onStrokeBegin(point, ctx) / onStrokeMove(points[], ctx) / onStrokeEnd(ctx)
//   onTapTool(point, ctx) — single-tap activation for wand/fill/eyedropper
// ctx = { pointerType, tool-ish modifiers }

export class InputController {
  /**
   * @param {object} deps { root, camera, tabletMapperState, stylusRouter, gestures, getCanvasSize, snapFn }
   */
  constructor(deps) {
    this.root = deps.root;
    this.camera = deps.camera;
    this.stylusRouter = deps.stylusRouter;
    this.gestures = deps.gestures;
    this.snapFn = deps.snapFn || ((x, y) => ({ x, y }));
    this.onStrokeBegin = null;
    this.onStrokeMove = null;
    this.onStrokeEnd = null;
    this.onTapTool = null;
    this.enabled = true;

    this._activeDrawPointer = null;
    this._touchCount = 0;
    this._drawing = false;
    this._downPos = null;
    this._downTime = 0;
    this._moved = false;
    this._scratch = { x: 0, y: 0 };

    this._bind();
  }

  _bind() {
    const opts = { capture: true, passive: false };
    this.root.addEventListener('pointerdown', (e) => this._onDown(e), opts);
    this.root.addEventListener('pointermove', (e) => this._onMove(e), opts);
    this.root.addEventListener('pointerup', (e) => this._onUp(e), opts);
    this.root.addEventListener('pointercancel', (e) => this._onUp(e), opts);
    this.root.addEventListener('contextmenu', (e) => {
      if (e.target && e.target.id === 'tpaint-canvas') e.preventDefault();
    }, opts);
  }

  _isSynthetic(e) {
    return e.__tpSynthetic === true;
  }

  _onDown(e) {
    if (!this.enabled || this._isSynthetic(e)) return;
    if (e.pointerType === 'touch') {
      this._touchCount++;
      this.gestures.pointerDown(e);
      if (this._touchCount >= 2) {
        // second finger down: cancel any active stroke drawing
        if (this._drawing) {
          this._drawing = false;
          if (this.onStrokeEnd) this.onStrokeEnd({ cancelled: true, pointerType: 'touch' });
        }
        this._activeDrawPointer = null;
        e.preventDefault();
        return;
      }
    }

    // Route pen/mouse through the stylus router (tablet remap + UI hit test)
    if (e.pointerType !== 'touch' || this._touchCount === 1) {
      const routed = this.stylusRouter.routeDown(e);
      if (routed === 'ui') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }

    // Never start a canvas stroke/selection when pointerdown hits a UI element.
    if (e.target && e.target.id !== 'tpaint-canvas') return;

    if (this._drawing) return;

    // Begin a potential stroke / tap.
    this._activeDrawPointer = e.pointerId;
    this._drawing = true;
    this._moved = false;
    this._downTime = e.timeStamp;
    this._downPos = { x: e.clientX, y: e.clientY };
    const p = this._toCanvasPoint(e);
    if (e.pointerType === 'touch') this.gestures.trackDrawStart(e);
    if (this.onStrokeBegin) this.onStrokeBegin(p, this._ctxFor(e));
    if (e.target && e.target.id === 'tpaint-canvas') {
      if (document.activeElement && document.activeElement !== document.body) {
        document.activeElement.blur?.();
      }
      e.preventDefault();
    }
  }

  _onMove(e) {
    if (this._isSynthetic(e)) return;
    // Active UI drag via remapped stylus consumes all movement.
    if (e.pointerType !== 'touch' && this.stylusRouter.uiDragging) {
      this.stylusRouter.routeMoveDuringUiDrag(e);
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.pointerType === 'touch') {
      this.gestures.pointerMove(e);
      if (this._touchCount >= 2) {
        e.preventDefault();
        return;
      }
    }

    if (!this._drawing || e.pointerId !== this._activeDrawPointer) {
      // hover routing for pen (virtual cursor tracking)
      if (e.pointerType === 'pen') this.stylusRouter.routeHover(e);
      return;
    }

    if (this._downPos && Math.hypot(e.clientX - this._downPos.x, e.clientY - this._downPos.y) > 6) {
      this._moved = true;
    }

    // High-frequency sampling: unpack every coalesced sub-frame event.
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const list = events && events.length ? events : [e];
    const points = [];
    for (const ev of list) {
      points.push(this._toCanvasPoint(ev, e));
    }
    if (this.onStrokeMove && points.length) this.onStrokeMove(points, this._ctxFor(e));
    if (e.target && e.target.id === 'tpaint-canvas') e.preventDefault();
  }

  _onUp(e) {
    if (this._isSynthetic(e)) return;
    if (e.pointerType === 'touch') {
      this._touchCount = Math.max(0, this._touchCount - 1);
      this.gestures.pointerUp(e);
    }

    // Route pen/mouse up through stylus router for UI drag completion.
    if (e.pointerType !== 'touch') {
      const routed = this.stylusRouter.routeUp(e);
      if (routed === 'ui') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }

    if (!this._drawing || e.pointerId !== this._activeDrawPointer) return;
    this._drawing = false;
    this._activeDrawPointer = null;

    const duration = e.timeStamp - this._downTime;
    const isTap = !this._moved && duration < 350;
    if (isTap && this.onTapTool) {
      const p = this._toCanvasPoint(e);
      this.onTapTool(p, this._ctxFor(e));
    }
    if (this.onStrokeEnd) this.onStrokeEnd({ cancelled: false, pointerType: e.pointerType });
    if (e.target && e.target.id === 'tpaint-canvas') e.preventDefault();
  }

  _ctxFor(e) {
    return {
      pointerType: e.pointerType,
      altKey: !!e.altKey,
      ctrlKey: !!(e.ctrlKey || e.metaKey),
      shiftKey: !!e.shiftKey,
      button: e.button,
      buttons: e.buttons,
    };
  }

  /**
   * Convert a DOM event to a canvas-space stroke point with telemetry.
   * Coalesced events lack some properties, so fall back to the parent `base`.
   */
  _toCanvasPoint(ev, base) {
    const src = base || ev;
    // 1. tablet remap (screen space)
    const remapped = this.stylusRouter.remapScreenPoint(ev.clientX, ev.clientY, src.pointerType);
    // 2. normalize against actual canvas bounding rect so DevTools / mobile
    //    virtual keyboard / browser zoom resizes never offset pointer vs mark
    let sx = remapped.x;
    let sy = remapped.y;
    const canvasEl = this.root.querySelector('#tpaint-canvas');
    if (canvasEl) {
      const rect = canvasEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        sx = (remapped.x - rect.left) * (this.camera.viewW / rect.width);
        sy = (remapped.y - rect.top) * (this.camera.viewH / rect.height);
      }
    }
    // 3. camera inverse
    const c = this.camera.screenToCanvas(sx, sy, this._scratch);
    // 4. grid snap
    const snapped = this.snapFn(c.x, c.y);
    return {
      x: snapped.x,
      y: snapped.y,
      pressure: ev.pressure !== undefined && ev.pressure !== 0 ? ev.pressure : (src.buttons ? 0.5 : 0.5),
      tiltX: ev.tiltX ?? src.tiltX ?? 0,
      tiltY: ev.tiltY ?? src.tiltY ?? 0,
      altitudeAngle: ev.altitudeAngle ?? src.altitudeAngle,
      azimuthAngle: ev.azimuthAngle ?? src.azimuthAngle,
      twist: ev.twist ?? src.twist ?? 0,
      t: ev.timeStamp ?? src.timeStamp ?? performance.now(),
    };
  }
}
