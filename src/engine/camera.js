// 2D camera: pan / zoom / rotate around the canvas. The camera owns a matrix
// mapping canvas space -> screen space (CSS pixels). worldContainer's
// transform is driven from it every frame it changes.
import { Matrix } from 'pixi.js';

export class Camera {
  constructor() {
    this.x = 0;          // screen-space translation of canvas origin (CSS px)
    this.y = 0;
    this.scale = 1;      // screen px per canvas px
    this.rotation = 0;   // radians
    this.flipX = false;  // non-destructive horizontal view mirror
    this.canvasW = 1;
    this.canvasH = 1;
    this.viewW = 1;
    this.viewH = 1;
    this._dirty = true;
    this._matrix = new Matrix();
    this._inverse = new Matrix();
    this.onChange = null; // set by engine to re-render
  }

  setViewport(viewW, viewH) {
    this.viewW = viewW;
    this.viewH = viewH;
    this._dirty = true;
  }

  setCanvasSize(w, h) {
    this.canvasW = w;
    this.canvasH = h;
    this._dirty = true;
  }

  /** Fit the whole canvas into the viewport, centered, no rotation.
   *  Margin defaults to 0 so the limiting dimension sits flush with the
   *  screen edge, per tpaint's edge-to-edge design. */
  fitToScreen(margin = 0) {
    const availW = Math.max(64, this.viewW - margin * 2);
    const availH = Math.max(64, this.viewH - margin * 2);
    const scale = Math.min(availW / this.canvasW, availH / this.canvasH);
    this.rotation = 0;
    this.scale = scale;
    // Center canvas in view: canvas center -> view center.
    this.x = this.viewW / 2 - (this.canvasW / 2) * scale;
    this.y = this.viewH / 2 - (this.canvasH / 2) * scale;
    this._dirty = true;
    this._notify();
  }

  /** Matrix mapping canvas coords -> screen coords (CSS px).
   *  Rotation is quantized to 5-degree steps HERE — at the output boundary —
   *  while this.rotation stays continuous internally. Quantizing only the
   *  output avoids the incremental-rounding trap where small per-frame
   *  deltas would individually round back to zero and never accumulate. */
  updateMatrix() {
    // Compose: translate * rotate * scale applied to canvas coords.
    const m = this._matrix;
    const rot = snapRotation(this.rotation);
    const cos = Math.cos(rot);
    const sin = Math.sin(rot);
    const s = this.scale;
    m.a = cos * s;
    m.b = sin * s;
    m.c = -sin * s;
    m.d = cos * s;
    m.tx = this.x;
    m.ty = this.y;
    if (this.flipX) {
      m.a = -m.a;
      m.c = -m.c;
      m.tx = this.viewW - m.tx;
    }
    this._inverse = m.clone().invert();
    this._dirty = false;
  }

  get matrix() {
    if (this._dirty) this.updateMatrix();
    return this._matrix;
  }

  get inverse() {
    if (this._dirty) this.updateMatrix();
    return this._inverse;
  }

  /** The rotation actually rendered: continuous rotation snapped to 5 deg. */
  get effectiveRotation() {
    return snapRotation(this.rotation);
  }

  screenToCanvas(sx, sy, out = { x: 0, y: 0 }) {
    const inv = this.inverse;
    const x = inv.a * sx + inv.c * sy + inv.tx;
    const y = inv.b * sx + inv.d * sy + inv.ty;
    out.x = x;
    out.y = y;
    return out;
  }

  canvasToScreen(cx, cy, out = { x: 0, y: 0 }) {
    const m = this.matrix;
    out.x = m.a * cx + m.c * cy + m.tx;
    out.y = m.b * cx + m.d * cy + m.ty;
    return out;
  }

  /** Apply camera transform to a pixi container. */
  applyTo(container) {
    const m = this.matrix;
    container.setFromMatrix(m);
  }

  /** Pan by screen-space delta. */
  panBy(dx, dy) {
    this.x += this.flipX ? -dx : dx;
    this.y += dy;
    this._dirty = true;
    this._notify();
  }

  /** Toggle horizontal view flip around viewport center. */
  toggleFlipX() {
    this.flipX = !this.flipX;
    this._dirty = true;
    this._notify();
    return this.flipX;
  }

  /**
   * Zoom/rotate about a screen-space pivot point, used by pinch gestures.
   * `scaleFactor` multiplies current scale; `deltaRot` adds rotation.
   */
  pinchAt(px, py, scaleFactor, deltaRot = 0) {
    // Canvas-space anchor under pivot before transform.
    const anchor = this.screenToCanvas(px, py);
    this.scale = clampScale(this.scale * scaleFactor);
    this.rotation += deltaRot;
    this._dirty = true;
    // After transform, recompute translation so the anchor stays under pivot.
    const m = this.matrix;
    const tx = px - (m.a * anchor.x + m.c * anchor.y);
    this.x = this.flipX ? this.viewW - tx : tx;
    this.y = py - (m.b * anchor.x + m.d * anchor.y);
    this._dirty = true;
    this._notify();
  }

  setRotation(rot) {
    this.rotation = rot;
    this._dirty = true;
    this._notify();
  }

  /** Screen-space axis-aligned bounding box of the four canvas corners. */
  _screenAABB() {
    const m = this.matrix;
    const w = this.canvasW;
    const h = this.canvasH;
    const x0 = m.tx;
    const x1 = m.a * w + m.tx;
    const x2 = m.a * w + m.c * h + m.tx;
    const x3 = m.c * h + m.tx;
    const y0 = m.ty;
    const y1 = m.b * w + m.ty;
    const y2 = m.b * w + m.d * h + m.ty;
    const y3 = m.d * h + m.ty;
    return {
      minX: Math.min(x0, x1, x2, x3),
      maxX: Math.max(x0, x1, x2, x3),
      minY: Math.min(y0, y1, y2, y3),
      maxY: Math.max(y0, y1, y2, y3),
    };
  }

  /**
   * Zoom-fit snap: when the canvas's bounding-box width or height is close
   * to the matching viewport dimension, adjust the scale so that axis fills
   * the screen exactly (no margin), then force that axis flush — for an
   * exactly fitting axis there is only one correct position.
   *
   * Closeness is proportional (`fraction` of the viewport dimension, floored
   * at `minPx`): pinch zoom is geometric, so even careful users release
   * several percent off target.
   *
   * Rotation interaction: fit is only geometrically neat at multiples of
   * 90 deg. A stray single-step tilt (5 deg) is zeroed when the snap fires —
   * a user reaching for screen fit never means it. Larger rotations are
   * deliberate: no zoom snap.
   *
   * If both axes are close, the axis needing the smaller scale change wins,
   * since a uniform scale cannot satisfy both. Apply BEFORE snapToEdges.
   * Returns true if a snap was applied.
   */
  snapZoomToFit(fraction = 0.15, minPx = 32) {
    const quarter = Math.PI / 2;
    const rot = this.effectiveRotation;
    const turns = rot / quarter;
    const offQuarter = Math.abs(turns - Math.round(turns)) * quarter;
    const oneStep = ROTATION_SNAP + 1e-9;
    if (offQuarter > oneStep) return false; // deliberate rotation: respect it

    // Measure at the nearest quarter turn, not zero: exact multiples of
    // 90 deg produce uninflated axis-aligned bounding boxes, so a deliberate
    // 90/180/270 rotation keeps its orientation instead of whipping upright.
    // Only the sub-step residual tilt (e.g. a stray 5 deg) is snapped away.
    const savedRotation = this.rotation;
    const targetRot = Math.round(turns) * quarter;
    if (this.rotation !== targetRot) {
      this.rotation = targetRot;
      this._dirty = true;
    }

    const { minX, maxX, minY, maxY } = this._screenAABB();
    const aabbW = maxX - minX;
    const aabbH = maxY - minY;
    if (aabbW < 1 || aabbH < 1) {
      this.rotation = savedRotation;
      this._dirty = true;
      return false;
    }

    const winX = Math.max(minPx, this.viewW * fraction);
    const winY = Math.max(minPx, this.viewH * fraction);
    const closeX = Math.abs(aabbW - this.viewW) <= winX;
    const closeY = Math.abs(aabbH - this.viewH) <= winY;
    if (!closeX && !closeY) {
      this.rotation = savedRotation;
      this._dirty = true;
      return false;
    }

    const fx = this.viewW / aabbW;
    const fy = this.viewH / aabbH;
    let factor;
    let snapX;
    if (closeX && closeY) {
      snapX = Math.abs(fx - 1) <= Math.abs(fy - 1);
    } else {
      snapX = closeX;
    }
    factor = snapX ? fx : fy;
    if (!Number.isFinite(factor) || Math.abs(factor - 1) < 0.0005) {
      this.rotation = savedRotation;
      this._dirty = true;
      return false;
    }

    // Commit: keep the zeroed tilt, scale about the view center, then force
    // the snapped axis flush (min edge exactly at the viewport edge).
    this.pinchAt(this.viewW / 2, this.viewH / 2, factor, 0);
    const bb = this._screenAABB();
    let dx = 0;
    let dy = 0;
    if (snapX) dx = -bb.minX;
    else dy = -bb.minY;
    if (dx !== 0 || dy !== 0) {
      this.x += this.flipX ? -dx : dx;
      this.y += dy;
      this._dirty = true;
      this._notify();
    }
    return true;
  }

  /**
   * Friendly edge snap: if any edge of the canvas's screen-space bounding
   * box lies within `threshold` CSS px of the matching viewport edge, shift
   * the camera so they sit flush. When both opposing edges are close (canvas
   * nearly matches the viewport on that axis), center on that axis instead.
   * Returns true if a snap was applied.
   */
  snapToEdges(threshold = 28) {
    const { minX, maxX, minY, maxY } = this._screenAABB();

    let dx = 0;
    let dy = 0;

    const leftGap = minX;
    const rightGap = this.viewW - maxX;
    if (Math.abs(leftGap) <= threshold && Math.abs(rightGap) <= threshold) {
      dx = this.viewW / 2 - (minX + maxX) / 2;
    } else if (Math.abs(leftGap) <= threshold) {
      dx = -leftGap;
    } else if (Math.abs(rightGap) <= threshold) {
      dx = rightGap;
    }

    const topGap = minY;
    const bottomGap = this.viewH - maxY;
    if (Math.abs(topGap) <= threshold && Math.abs(bottomGap) <= threshold) {
      dy = this.viewH / 2 - (minY + maxY) / 2;
    } else if (Math.abs(topGap) <= threshold) {
      dy = -topGap;
    } else if (Math.abs(bottomGap) <= threshold) {
      dy = bottomGap;
    }

    if (dx !== 0 || dy !== 0) {
      this.x += this.flipX ? -dx : dx;
      this.y += dy;
      this._dirty = true;
      this._notify();
      return true;
    }
    return false;
  }

  _notify() {
    if (this.onChange) this.onChange();
  }
}

export function clampScale(s) {
  return Math.min(16, Math.max(0.05, s));
}

// Rotation quantizes to 5-degree steps: fine rotation has no practical use
// in tpaint, and snapping makes intentional rotations land on clean angles.
// Because the snap is absolute (applied to the total, not the delta) there
// is no cumulative rounding drift.
export const ROTATION_SNAP = Math.PI / 36; // 5 degrees in radians

export function snapRotation(rot) {
  return Math.round(rot / ROTATION_SNAP) * ROTATION_SNAP;
}
