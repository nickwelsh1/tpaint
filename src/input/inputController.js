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
    this.getPalmRejection = deps.getPalmRejection || (() => false);

    this._activeDrawPointer = null;
    this._touchCount = 0;
    // Touches that began on the canvas — the ONLY ones allowed to drive the
    // gesture recognizer. Touches landing on UI (buttons, sliders, sheets)
    // are button presses, not camera gestures: without this separation,
    // fat-fingering two small buttons at once registers a pinch whose
    // release snaps/pans the camera, and simultaneous two-finger button
    // taps fire accidental undos.
    this._gestureTouches = new Set();
    this._drawing = false;
    this._downPos = null;
    this._downTime = 0;
    this._moved = false;
    this._scratch = { x: 0, y: 0 };
    // Palm rejection: once a pen appears in the session, touch input stops
    // painting (when enabled in settings) — resting palms can't draw.
    this._penSeen = false;
    // Space-pan / middle-drag pan state.
    this._spacePan = false;
    this._panDrag = null; // { pointerId, x, y }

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
    this.root.addEventListener('wheel', (e) => this._onWheel(e), { passive: false });
  }

  setSpacePan(on) {
    this._spacePan = !!on;
    const canvas = this.root.querySelector('#tpaint-canvas');
    if (canvas) canvas.classList.toggle('tp-pan-cursor', !!on);
  }

  /** Drop all in-flight pointer/gesture state without firing stroke callbacks. */
  reset() {
    this._activeDrawPointer = null;
    this._gestureTouches.clear();
    this._touchCount = 0;
    this._drawing = false;
    this._downPos = null;
    this._moved = false;
    this._panDrag = null;
    this.stylusRouter.reset?.();
    this.gestures.reset?.();
  }

  _onWheel(e) {
    if (!this.enabled) return;
    if (e.target && e.target.id !== 'tpaint-canvas') return; // let UI panels scroll
    // Ctrl+wheel (trackpad pinch) zooms faster than a plain scroll tick.
    const factor = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022));
    const clamped = Math.min(2, Math.max(0.5, factor));
    this.camera.pinchAt(e.clientX, e.clientY, clamped, 0);
    e.preventDefault();
  }

  _isSynthetic(e) {
    return e.__tpSynthetic === true;
  }

  _onDown(e) {
    if (!this.enabled || this._isSynthetic(e)) return;
    if (e.pointerType === 'touch') {
      const onCanvas = e.target && e.target.id === 'tpaint-canvas';
      if (!onCanvas) return; // UI touches are button presses, never gestures
      this._gestureTouches.add(e.pointerId);
      this._touchCount = this._gestureTouches.size;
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

    // Mouse: only the primary button paints. Middle button drag pans the
    // camera; right-click is ignored entirely.
    if (e.pointerType === 'mouse' && e.button !== 0) {
      if (e.button === 1 && e.target && e.target.id === 'tpaint-canvas') {
        this._panDrag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
        e.preventDefault();
      }
      return;
    }

    if (e.pointerType === 'pen') this._penSeen = true;

    // Route pen/mouse through the stylus router (tablet remap + UI hit test)
    if (e.pointerType !== 'touch' || this._touchCount === 1) {
      const routed = this.stylusRouter.routeDown(e);
      if (routed === 'ui' || routed === 'shortcut') {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
    }

    // Never start a canvas stroke/selection when pointerdown hits a UI element.
    if (e.target && e.target.id !== 'tpaint-canvas') return;

    if (this._drawing) return;

    // Space-pan: pen/mouse drag moves the camera instead of painting.
    if (this._spacePan && e.pointerType !== 'touch') {
      this._panDrag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY };
      e.preventDefault();
      return;
    }

    // Palm rejection: with a pen in use, lone finger touches never paint —
    // they still feed the gesture recognizer above, so pinch zoom works.
    if (
      e.pointerType === 'touch' &&
      this._touchCount === 1 &&
      this._penSeen &&
      this.getPalmRejection()
    ) {
      e.preventDefault();
      return;
    }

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
    // Camera pan drag (space-pan or middle mouse) consumes movement.
    if (this._panDrag && e.pointerId === this._panDrag.pointerId) {
      const dx = e.clientX - this._panDrag.x;
      const dy = e.clientY - this._panDrag.y;
      this._panDrag.x = e.clientX;
      this._panDrag.y = e.clientY;
      this.camera.panBy(dx, dy);
      e.preventDefault();
      return;
    }
    // Active UI drag via remapped stylus consumes all movement.
    if (e.pointerType !== 'touch' && this.stylusRouter.uiDragging) {
      this.stylusRouter.routeMoveDuringUiDrag(e);
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (e.pointerType === 'touch') {
      if (!this._gestureTouches.has(e.pointerId)) return;
      this.gestures.pointerMove(e);
      if (this._touchCount >= 2) {
        e.preventDefault();
        return;
      }
    }

    if (!this._drawing || e.pointerId !== this._activeDrawPointer) {
      // hover routing for pen (virtual cursor tracking)
      if (e.pointerType === 'pen') {
        this._penSeen = true;
        this.stylusRouter.routeHover(e);
      }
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
    if (this._panDrag && e.pointerId === this._panDrag.pointerId) {
      this._panDrag = null;
      e.preventDefault();
      return;
    }
    if (e.pointerType === 'touch') {
      if (!this._gestureTouches.has(e.pointerId)) return;
      this._gestureTouches.delete(e.pointerId);
      this._touchCount = this._gestureTouches.size;
      this.gestures.pointerUp(e);
    }

    // Route pen/mouse up through stylus router for UI drag completion.
    if (e.pointerType !== 'touch') {
      const routed = this.stylusRouter.routeUp(e);
      if (routed === 'ui' || routed === 'shortcut') {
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
    if (this.onStrokeEnd) this.onStrokeEnd({ ...this._ctxFor(e), cancelled: false });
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
