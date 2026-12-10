// Multi-touch gesture recognition:
//   2-finger drag  -> pinch zoom + pan + rotate camera
//   2-finger tap   -> undo
//   3-finger tap   -> redo
//   4-finger tap   -> zen mode
//   long-press     -> eyedropper (single finger/stylus hold)
//
// Rotation is intent-gated: accumulated two-finger angle must exceed
// ROTATE_DEADZONE before any rotation is applied, so panning with slightly
// imperfect parallel fingers never rotates the canvas by accident. Once the
// user clearly commits to rotating, rotation continues smoothly from zero.
const ROTATE_DEADZONE = 0.21; // radians (~12 degrees)

function normalizeAngle(d) {
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class GestureRecognizer {
  constructor({ camera, onGestureChange }) {
    this.camera = camera;
    this.onUndo = null;
    this.onRedo = null;
    this.onZen = null;
    this.onEyedropper = null; // (screenX, screenY)
    this.onGestureChange = onGestureChange || (() => {});

    this._touches = new Map(); // pointerId -> {x, y, t0}
    this._pinch = null;
    this._tapCandidates = [];
    this._longPressTimer = null;
    this._gesturing = false;
  }

  get gesturing() {
    return this._gesturing;
  }

  pointerDown(e) {
    this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY, t0: e.timeStamp, moved: 0 });
    if (this._touches.size === 2) {
      // Begin pinch tracking.
      const [a, b] = [...this._touches.values()];
      this._pinch = {
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        angle: Math.atan2(a.y - b.y, a.x - b.x),
        rotAccum: 0,     // raw accumulated two-finger angle delta
        rotApplied: 0,   // rotation actually sent to the camera so far
        rotBaseline: 0,  // rotAccum value at the moment rotation unlocked
        rotUnlocked: false,
      };
      this._gesturing = true;
      this.onGestureChange(true);
      this._cancelLongPress();
    } else if (this._touches.size === 1) {
      this._armLongPress(e);
    }
  }

  trackDrawStart() {
    // First-finger draw start also arms long-press eyedropper.
  }

  pointerMove(e) {
    const t = this._touches.get(e.pointerId);
    if (!t) return;
    const dx = e.clientX - t.x;
    const dy = e.clientY - t.y;
    t.moved += Math.abs(dx) + Math.abs(dy);
    t.x = e.clientX;
    t.y = e.clientY;

    if (t.moved > 24) this._cancelLongPress();

    if (this._pinch && this._touches.size >= 2) {
      const [a, b] = [...this._touches.values()];
      const cx = (a.x + b.x) / 2;
      const cy = (a.y + b.y) / 2;
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const angle = Math.atan2(a.y - b.y, a.x - b.x);

      const scaleFactor = this._pinch.dist > 0 ? dist / this._pinch.dist : 1;

      // Intent-gated rotation: accumulate the raw angle but apply nothing
      // until the user exaggerates past the deadzone. After unlocking,
      // rotation continues smoothly from zero (no jump at the threshold).
      const p = this._pinch;
      p.rotAccum += normalizeAngle(angle - p.angle);
      if (!p.rotUnlocked && Math.abs(p.rotAccum) >= ROTATE_DEADZONE) {
        p.rotUnlocked = true;
        p.rotBaseline = p.rotAccum;
      }
      const rotTarget = p.rotUnlocked ? p.rotAccum - p.rotBaseline : 0;
      const deltaRot = rotTarget - p.rotApplied;
      p.rotApplied = rotTarget;

      // pan by midpoint delta, then zoom/rotate around current midpoint
      this.camera.panBy(cx - p.cx, cy - p.cy);
      if (Math.abs(scaleFactor - 1) > 0.0005 || Math.abs(deltaRot) > 0.0005) {
        this.camera.pinchAt(cx, cy, scaleFactor, deltaRot);
      }
      this._pinch.cx = cx;
      this._pinch.cy = cy;
      this._pinch.dist = dist;
      this._pinch.angle = angle;
    }
  }

  pointerUp(e) {
    const t = this._touches.get(e.pointerId);
    const count = this._touches.size;
    this._touches.delete(e.pointerId);
    this._cancelLongPress();

    if (this._pinch && this._touches.size < 2) {
      this._pinch = null;
      // Gesture finished: magnetically snap nearby canvas edges flush with
      // the viewport so casual positioning still ends up pixel-neat.
      if (this.onPinchEnd) this.onPinchEnd();
    }
    if (this._touches.size === 0) {
      // Evaluate tap gesture: all fingers released quickly with no movement.
      if (t && count >= 2 && count <= 4) {
        const quick = e.timeStamp - t.t0 < 320;
        const still = t.moved < 30;
        if (quick && still) {
          if (count === 2 && this.onUndo) this.onUndo();
          else if (count === 3 && this.onRedo) this.onRedo();
          else if (count === 4 && this.onZen) this.onZen();
        }
      }
      if (this._gesturing) {
        this._gesturing = false;
        this.onGestureChange(false);
      }
    }
  }

  _armLongPress(e) {
    this._cancelLongPress();
    const x = e.clientX;
    const y = e.clientY;
    this._longPressTimer = setTimeout(() => {
      if (this.onEyedropper) this.onEyedropper(x, y);
    }, 480);
  }

  _cancelLongPress() {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
  }
}
