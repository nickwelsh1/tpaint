// Multi-touch gesture recognition:
//   2-finger drag  -> pinch zoom + pan + rotate camera
//   2-finger tap   -> undo
//   3-finger tap   -> redo
//   long-press     -> eyedropper (single finger/stylus hold)
//
// Tap vs pinch disambiguation is sequence-scoped: the recognizer never has
// to decide what a touch sequence IS until the last finger lifts. Camera
// movement is applied live during the sequence; a tap fires only if the
// whole sequence stayed within tap bounds. The two outcomes are mutually
// exclusive by construction:
//   - quick:   last-down -> last-up inside TAP_MAX_DURATION
//   - synced:  all fingers landed within TAP_MAX_STAGGER of each other
//     (rules out "was drawing with one finger, second finger joined late")
//   - still:   every finger moved less than TAP_MAX_MOVE px
//   - no pinch: finger-to-finger distance never changed beyond TAP_MAX_PINCH
//   - camera untouched: input-side wobble thresholds alone can't tell a small
//     intentional zoom from tap wobble (finger distance compounding makes a
//     5px pinch a visible scale change), so the decisive check is the camera
//     itself: scale may not drift beyond CAM_SCALE_EPSILON, pan beyond
//     CAM_PAN_EPSILON px, and rotation must never unlock.
// Rotation is intent-gated: accumulated two-finger angle must exceed
// ROTATE_DEADZONE before any rotation is applied, so panning with slightly
// imperfect parallel fingers never rotates the canvas by accident. Once the
// user clearly commits to rotating, rotation continues smoothly from zero.
const ROTATE_DEADZONE = 0.21; // radians (~12 degrees)
const LONG_PRESS_MS = 800; // touch hold delay before the eyedropper fires
const TAP_MAX_DURATION = 400; // ms, last finger down -> last finger up
const TAP_MAX_STAGGER = 250;  // ms, first finger down -> last finger down
const TAP_MAX_MOVE = 24;      // px per finger
const TAP_MAX_PINCH = 20;     // px change in finger-to-finger distance
const CAM_SCALE_EPSILON = 0.02;  // relative scale drift that disqualifies a tap
const CAM_PAN_EPSILON = 15;      // px of camera pan that disqualifies a tap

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
    this.onEyedropper = null; // (screenX, screenY)
    this.onGestureChange = onGestureChange || (() => {});

    this._touches = new Map(); // pointerId -> {x, y}
    this._pinch = null;

    // Sequence-scoped tap/pinch disambiguation state. A sequence runs from
    // the first finger landing (0 -> 1) until the last finger lifts (-> 0).
    this._seqActive = false;
    this._peakCount = 0;
    this._seqStartTime = 0;   // first finger down
    this._lastDownTime = 0;   // most recent finger down
    this._lastUpTime = 0;     // most recent finger up
    this._maxMoved = 0;       // max per-finger movement across the sequence
    this._pinchDist0 = 0;     // finger distance when the 2nd finger landed
    this._maxPinchDelta = 0;  // max |dist - dist0| during the sequence
    this._pinchEndPending = false;
    this._camStart = null;    // camera snapshot at sequence start
    this._rotEverUnlocked = false;

    this._longPressTimer = null;
    this._gesturing = false;
  }

  get gesturing() {
    return this._gesturing;
  }

  /** Drop all in-flight touch state without emitting tap/pinch callbacks. */
  reset() {
    this._touches.clear();
    this._pinch = null;
    this._seqActive = false;
    this._peakCount = 0;
    this._maxMoved = 0;
    this._maxPinchDelta = 0;
    this._pinchEndPending = false;
    this._camStart = null;
    this._rotEverUnlocked = false;
    this._cancelLongPress();
    if (this._gesturing) {
      this._gesturing = false;
      this.onGestureChange(false);
    }
  }

  _now(e) {
    return e.timeStamp || performance.now();
  }

  pointerDown(e) {
    const t = this._now(e);
    this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY, moved: 0 });

    if (this._touches.size === 1) {
      // New sequence.
      this._seqActive = true;
      this._peakCount = 1;
      this._seqStartTime = t;
      this._maxMoved = 0;
      this._maxPinchDelta = 0;
      this._rotEverUnlocked = false;
      this._camStart = { x: this.camera.x, y: this.camera.y, scale: this.camera.scale };
      this._armLongPress(e);
    } else {
      if (this._touches.size > this._peakCount) this._peakCount = this._touches.size;
      this._cancelLongPress();
    }
    this._lastDownTime = t;

    if (this._touches.size === 2) {
      // Begin pinch tracking.
      const [a, b] = [...this._touches.values()];
      this._pinchDist0 = Math.hypot(a.x - b.x, a.y - b.y);
      this._pinch = {
        cx: (a.x + b.x) / 2,
        cy: (a.y + b.y) / 2,
        dist: this._pinchDist0,
        angle: Math.atan2(a.y - b.y, a.x - b.x),
        rotAccum: 0,     // raw accumulated two-finger angle delta
        rotApplied: 0,   // rotation actually sent to the camera so far
        rotBaseline: 0,  // rotAccum value at the moment rotation unlocked
        rotUnlocked: false,
      };
      this._gesturing = true;
      this.onGestureChange(true);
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
    if (t.moved > this._maxMoved) this._maxMoved = t.moved;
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
      const pinchDelta = Math.abs(dist - this._pinchDist0);
      if (pinchDelta > this._maxPinchDelta) this._maxPinchDelta = pinchDelta;

      // Intent-gated rotation: accumulate the raw angle but apply nothing
      // until the user exaggerates past the deadzone. After unlocking,
      // rotation continues smoothly from zero (no jump at the threshold).
      const p = this._pinch;
      p.rotAccum += normalizeAngle(angle - p.angle);
      if (!p.rotUnlocked && Math.abs(p.rotAccum) >= ROTATE_DEADZONE) {
        p.rotUnlocked = true;
        p.rotBaseline = p.rotAccum;
        this._rotEverUnlocked = true;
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
    this._touches.delete(e.pointerId);
    this._cancelLongPress();
    const upTime = this._now(e);
    this._lastUpTime = upTime;
    if (t && t.moved > this._maxMoved) this._maxMoved = t.moved;

    if (this._pinch && this._touches.size < 2) {
      this._pinch = null;
      // Don't snap yet: if the sequence resolves as a tap (undo/redo) the
      // camera must stay exactly where it is — snapping on an undo tap is
      // jarring. Deferred to the sequence-end evaluation below.
      this._pinchEndPending = true;
    }

    if (this._touches.size === 0 && this._seqActive) {
      // Sequence over: a tap fires ONLY if the entire sequence stayed within
      // tap bounds. Any real pinch fails at least one bound (duration,
      // movement, or finger-distance change), so the two gestures can never
      // both fire on the same input.
      const count = this._peakCount;
      const quick = upTime - this._lastDownTime < TAP_MAX_DURATION;
      const synced = this._lastDownTime - this._seqStartTime < TAP_MAX_STAGGER;
      const still = this._maxMoved < TAP_MAX_MOVE;
      const noPinch = this._maxPinchDelta < TAP_MAX_PINCH;
      const cam = this._camStart;
      const cameraUntouched = !!cam && !this._rotEverUnlocked &&
        Math.abs(this.camera.scale / cam.scale - 1) <= CAM_SCALE_EPSILON &&
        Math.hypot(this.camera.x - cam.x, this.camera.y - cam.y) <= CAM_PAN_EPSILON;
      const isTap = (count === 2 || count === 3) && quick && synced && still && noPinch && cameraUntouched;
      if (isTap) {
        if (count === 2 && this.onUndo) this.onUndo();
        else if (count === 3 && this.onRedo) this.onRedo();
      } else if (this._pinchEndPending && this.onPinchEnd) {
        // Gesture finished as a real camera move: magnetically snap nearby
        // canvas edges flush so casual positioning ends up pixel-neat.
        this.onPinchEnd();
      }
      this._pinchEndPending = false;
      this._seqActive = false;
      this._peakCount = 0;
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
    }, LONG_PRESS_MS);
  }

  _cancelLongPress() {
    if (this._longPressTimer) {
      clearTimeout(this._longPressTimer);
      this._longPressTimer = null;
    }
  }
}
