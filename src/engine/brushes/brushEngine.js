// Stroke interpolation + stamp generation. Feels like Heavypaint: spacing-
// based stamping along the smoothed path, pressure curves, tilt elongation,
// azimuth rotation, HSV jitter and velocity bristle fanning.
//
// The engine writes stamps into a StampBatcher; a coordinator renders the
// batch into the wet RenderTexture once per pointermove frame.
import { createRng, hexToHsv, jitteredColor } from './colorMath.js';
import { configureBrushShader } from './brushShader.js';

const TWO_PI = Math.PI * 2;

export class BrushEngine {
  /**
   * @param {object} deps { batcher, shader, textures, wetLayer: {width,height} }
   */
  constructor({ batcher, shader, textures, canvasWidth, canvasHeight }) {
    this.batcher = batcher;
    this.shader = shader;
    this.textures = textures;
    this.canvasW = canvasWidth;
    this.canvasH = canvasHeight;
    this.active = false;
    this.brush = null;
    this._rng = createRng(1);
    this._color = { r: 0, g: 0, b: 0, a: 0 };
    this._hsv = { h: 0, s: 0, v: 0 };
    this._lastX = 0;
    this._lastY = 0;
    this._lastT = 0;
    this._distAccum = 0;
    this._speed = 0;
    this._hasLast = false;
    this._smoothX = 0;
    this._smoothY = 0;
    this._stampsQueued = 0;
    this.onStrokePoint = null; // (x, y, radius) -> void, for dirty rect tracking
  }

  /**
   * Begin a stroke.
   * @param {object} brush serialisable brush config (see defaults.js)
   * @param {string} hexColor base color
   * @param {object} p0 first point {x,y,pressure,tiltX,tiltY,altitudeAngle,azimuthAngle,twist,t}
   */
  beginStroke(brush, hexColor, p0) {
    this.brush = brush;
    this.active = true;
    this._rng = createRng((Math.random() * 0xffffffff) >>> 0);
    this._hsv = hexToHsv(hexColor);
    this._distAccum = 0;
    this._speed = 0;
    this._hasLast = false;
    this._stampsQueued = 0;

    configureBrushShader(this.shader, {
      tipTexture: this.textures.tips[brush.tip] || this.textures.tips.round,
      grainTexture: this.textures.grains[brush.grain] || this.textures.grains.paper,
      grainDepth: brush.grainDepth || 0,
      grainScale: brush.grainScale || 1,
      grainSize: this.textures.grainSize,
      useGrain: !!(brush.grain && brush.grain !== 'none' && brush.grainDepth > 0),
      hardness: brush.hardness ?? 0.7,
    });

    this.batcher.reset();
    this._emitPoint(p0, true);
  }

  /**
   * Stream a coalesced point. Points arrive in canvas coordinates already
   * remapped/snapped by the input layer.
   */
  moveTo(p) {
    if (!this.active) return;
    this._emitPoint(p, false);
  }

  /** End stroke; returns number of queued stamps still unflushed. */
  endStroke() {
    this.active = false;
    return this._stampsQueued;
  }

  _emitPoint(p, isFirst) {
    const brush = this.brush;
    // Smoothing: exponential chase of the raw pointer for organic lines.
    if (!this._hasLast) {
      this._smoothX = p.x;
      this._smoothY = p.y;
      this._hasLast = true;
      this._lastX = p.x;
      this._lastY = p.y;
      this._lastT = p.t || 0;
      this._stamp(p.x, p.y, p, 0);
      this._stampsQueued++;
      return;
    }

    const smoothing = Math.min(0.9, Math.max(0, brush.smoothing || 0));
    this._smoothX += (p.x - this._smoothX) * (1 - smoothing);
    this._smoothY += (p.y - this._smoothY) * (1 - smoothing);

    const dx = this._smoothX - this._lastX;
    const dy = this._smoothY - this._lastY;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.01) return;

    const nowT = p.t || 0;
    const dt = Math.max(1, nowT - this._lastT);
    const instSpeed = dist / dt; // px per ms
    this._speed += (instSpeed - this._speed) * 0.35;

    const size = this._sizeFor(p);
    const spacing = Math.max(0.5, size * (brush.spacing || 0.1));
    const angle = Math.atan2(dy, dx);

    this._distAccum += dist;
    while (this._distAccum >= spacing) {
      this._distAccum -= spacing;
      const t = 1 - this._distAccum / dist;
      const ix = this._smoothX - dx * (1 - t);
      const iy = this._smoothY - dy * (1 - t);
      const ip = lerpPressure(this._lastP || p, p, t);
      this._stamp(ix, iy, { ...p, pressure: ip }, angle);
      this._stampsQueued++;
    }

    this._lastX = this._smoothX;
    this._lastY = this._smoothY;
    this._lastT = nowT;
    this._lastP = p;
  }

  _sizeFor(p) {
    const brush = this.brush;
    const base = brush.size;
    const pressureAmt = brush.pressureSize ?? 1;
    const pressure = p.pressure ?? 0.5;
    const scale = 1 - pressureAmt + pressureAmt * pressure;
    return Math.max(0.5, base * scale);
  }

  _stamp(x, y, p, moveAngle) {
    const brush = this.brush;
    const size = this._sizeFor(p);

    // --- tilt & azimuth dynamics ---
    let elongX = 1;
    let elongY = 1;
    let angle = moveAngle;
    const tiltMag = tiltMagnitude(p);
    if (brush.tiltElongation > 0 && tiltMag > 0.02) {
      const stretch = 1 + brush.tiltElongation * tiltMag;
      elongX = stretch;
      elongY = 1 / Math.sqrt(stretch); // preserve-ish area
    }
    // Static squash: flatten the along-travel axis so round/block become
    // flat nibs (chisel-like) whose orientation follows the stroke/azimuth.
    if (brush.squash > 0) {
      elongX *= Math.max(0.1, 1 - brush.squash);
    }
    if (brush.azimuthRotate) {
      const az = p.azimuthAngle;
      if (az && isFinite(az) && (tiltMag > 0.02 || brush.tiltElongation > 0)) {
        angle = az;
      }
      // else fall back to stroke direction
    }

    // --- color jitter (premultiplied by stamp alpha) ---
    const pressureAlpha = (1 - (brush.pressureOpacity ?? 0)) + (brush.pressureOpacity ?? 0) * (p.pressure ?? 0.5);
    const alpha = Math.max(0, Math.min(1, (brush.opacity ?? 1) * pressureAlpha));
    jitteredColor(this._hsv, brush.jitterH || 0, brush.jitterS || 0, brush.jitterV || 0, this._rng, alpha, this._color);

    if (brush.tip === 'spray' || brush.tip === 'pencil') {
      angle = this._rng() * TWO_PI;
    }

    // --- velocity bristle fanning ---
    const bristles = brush.bristles | 0;
    const fan = (brush.velocityFan || 0) * Math.min(1.6, this._speed * 3);
    const perpX = -Math.sin(angle);
    const perpY = Math.cos(angle);

    if (bristles > 0) {
      // Rake: the bristles ARE the stroke — stamping a full-size center dab
      // as well merges everything into a solid line. Prongs are thin and
      // evenly spaced; width derives from the inter-prong gap so distinct
      // separated marks survive at any bristle count.
      const width = size * (1 + fan * 0.5);
      const half = width * 0.5;
      const gap = bristles === 1 ? width : width / (bristles - 1);
      const prongSize = Math.max(1.5, Math.min(size * 0.3, gap * 0.55));
      for (let i = 0; i < bristles; i++) {
        const t = bristles === 1 ? 0 : (i / (bristles - 1)) * 2 - 1;
        const ox = perpX * t * half + (this._rng() - 0.5) * 1.2;
        const oy = perpY * t * half + (this._rng() - 0.5) * 1.2;
        this._queueOne(x + ox, y + oy, prongSize, elongX, elongY, angle, p);
      }
    } else {
      this._queueOne(x, y, size, elongX, elongY, angle, p);
    }

    if (bristles === 0 && fan > 0.05) {
      // subtle width fanning without discrete bristles
      const n = 1 + Math.round(fan * 2);
      for (let i = 1; i <= n; i++) {
        const t = (i / n) * 2 - 1;
        const ox = perpX * t * size * 0.4 * fan;
        const oy = perpY * t * size * 0.4 * fan;
        this._queueOne(x + ox, y + oy, size * 0.5, elongX, elongY, angle, p);
      }
    }

    if (this.onStrokePoint) {
      this.onStrokePoint(x, y, size * Math.max(elongX, elongY) * 0.5 + 2);
    }
  }

  _queueOne(x, y, size, elongX, elongY, angle, p) {
    const ok = this.batcher.stamp(
      x, y, size, size, angle,
      this._color.r, this._color.g, this._color.b, this._color.a,
      x, y, elongX, elongY,
    );
    if (!ok && this.onBatchFull) this.onBatchFull();
  }

  /** Render any queued stamps and reset the batcher. Called once per frame. */
  flush(renderer, strokeContainer, targetTexture) {
    if (this.batcher.count === 0) return 0;
    this.batcher.commit();
    renderer.render({
      container: strokeContainer,
      target: targetTexture,
      clear: false,
    });
    const n = this.batcher.count;
    this.batcher.count = 0;
    this._stampsQueued = 0;
    return n;
  }
}

function tiltMagnitude(p) {
  // altitudeAngle: PI/2 = perpendicular. tiltX/tiltY in -90..90 degrees.
  if (p.altitudeAngle !== undefined && p.altitudeAngle > 0) {
    return clamp01(1 - p.altitudeAngle / (Math.PI / 2));
  }
  const tx = p.tiltX || 0;
  const ty = p.tiltY || 0;
  return clamp01(Math.hypot(tx, ty) / 90);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerpPressure(a, b, t) {
  const pa = a.pressure ?? 0.5;
  const pb = b.pressure ?? 0.5;
  return pa + (pb - pa) * t;
}
