// Paint smearing engine: advects the layer's dry texture along the stroke
// path while a smearing brush moves, like a rake dragged through wet paint.
//
// Model (per user spec):
//  - Pixels matching the background colour are DRY: they never move, but
//    wet paint can be smeared onto them.
//  - Every other colour is wet and advects along the drag direction.
//  - Travel distance is limited by dilution: each advection substep blends
//    the carried colour with whatever it lands on, so carried paint fades
//    geometrically over distance instead of smearing forever.
//
// GPU constraints: a texture cannot be sampled and written in one pass, so
// advection ping-pongs through a dedicated scratch texture using the same
// O(1) swap pattern as the bake pipeline (ownership of the texture objects
// floats between this pipeline and the layer — all identical size/format).
//
// Undo integration: because smearing writes to the layer texture DURING the
// stroke (unlike stamps, which sit in the wet buffer until bake), the lazy
// before-capture at stroke end would read already-smeared bytes. Instead the
// pristine layer is GPU-copied into a backup texture at stroke begin — pure
// GPU work, no readback stall — and the undo manager reads its before-patch
// from that backup. Cancelling the stroke copies the backup back.
import { RenderTexture, Sprite, Shader, GlProgram, Mesh, Geometry, Texture, Container } from 'pixi.js';

const QUAD_VERT = /* glsl */ `
#version 300 es
precision highp float;
in vec2 aPosition;
out vec2 vUV;
uniform vec2 uViewport;

void main(void) {
  vUV = aPosition / uViewport;
  vec2 clip = (aPosition / uViewport) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, clip.y, 0.0, 1.0);
}
`;

// One advection substep. Pixels inside the soft circular kernel gather their
// new value from upstream (position minus the pull vector). The source pixel
// only contributes when it is wet (far enough from the background colour,
// compared in unpremultiplied space) and was itself inside the kernel at the
// substep start. Selection stencils scale the movement per-pixel.
const ADVECT_FRAG = /* glsl */ `
#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uTex;
uniform sampler2D uSelTex;
uniform vec2 uViewport;
uniform vec2 uCenter;    // substep end position, px
uniform vec2 uPull;      // displacement of this substep, px
uniform float uRadius;
uniform float uStrength;
uniform vec3 uBg;
uniform float uUseSel;

// Paint couples to the brush only fractionally: it slips backwards relative
// to the stroke, exits the kernel after ~1-2 brush radii of travel and is
// deposited there. This is what makes smearing a finite-distance effect
// rather than unlimited paint transport.
const float CARRY = 0.9;

void main(void) {
  vec2 px = vUV * uViewport;
  vec4 dstC = texture(uTex, vUV);
  float d = length(px - uCenter);
  float kernel = 1.0 - smoothstep(uRadius * 0.72, uRadius, d);
  if (kernel <= 0.001) {
    finalColor = dstC;
    return;
  }

  vec2 srcPx = px - uPull * CARRY;
  float sd = length(srcPx - (uCenter - uPull));
  float srcIn = 1.0 - smoothstep(uRadius * 0.72, uRadius, sd);
  vec4 srcC = texture(uTex, srcPx / uViewport);

  // Wetness: unpremultiplied distance from the background colour. Fully
  // transparent source pixels count as dry — nothing there to carry.
  vec3 srcRgb = srcC.a > 0.004 ? srcC.rgb / srcC.a : uBg;
  float wet = srcC.a > 0.004 ? smoothstep(0.05, 0.16, distance(srcRgb, uBg)) : 0.0;

  float sel = 1.0;
  if (uUseSel > 0.5) sel = texture(uSelTex, vUV).r;

  float move = kernel * srcIn * wet * uStrength * sel;
  finalColor = mix(dstC, srcC, move);
}
`;

const MAX_PASSES_PER_FLUSH = 8;

export class SmearPipeline {
  /**
   * @param {object} deps { renderer, width, height }
   */
  constructor({ renderer, width, height }) {
    this.renderer = renderer;
    this.width = width;
    this.height = height;

    this.pingTexture = null;    // allocated lazily on first smearing stroke
    this.backupTexture = null;  // pristine layer copy for undo/cancel

    this._copySprite = new Sprite(Texture.EMPTY);
    this._copySprite.eventMode = 'none';
    this._copySprite.blendMode = 'none'; // exact byte copy
    this._copyContainer = new Container();
    this._copyContainer.addChild(this._copySprite);

    const geometry = new Geometry({
      attributes: {
        aPosition: {
          buffer: new Float32Array([0, 0, width, 0, width, height, 0, height]),
          format: 'float32x2',
        },
      },
      indexBuffer: new Uint16Array([0, 1, 2, 0, 2, 3]),
    });
    this.shader = new Shader({
      glProgram: GlProgram.from({ vertex: QUAD_VERT, fragment: ADVECT_FRAG, name: 'tpaint-smear' }),
      resources: {
        smearUniforms: {
          uViewport: { value: [width, height], type: 'vec2<f32>' },
          uCenter: { value: [0, 0], type: 'vec2<f32>' },
          uPull: { value: [0, 0], type: 'vec2<f32>' },
          uRadius: { value: 10, type: 'f32' },
          uStrength: { value: 0, type: 'f32' },
          uBg: { value: [1, 1, 1], type: 'vec3<f32>' },
          uUseSel: { value: 0, type: 'f32' },
        },
        uTex: Texture.WHITE.source,
        uSelTex: Texture.WHITE.source,
      },
    });
    this.mesh = new Mesh({ geometry, shader: this.shader });
    this.mesh.cullable = false;
    this.mesh.eventMode = 'none';
    this.mesh.blendMode = 'none'; // exact overwrite — no compositing
    this._meshContainer = new Container();
    this._meshContainer.addChild(this.mesh);

    this.active = false;
    this._points = [];   // queued path points in canvas coords
    this._cx = 0;        // walk cursor: last consumed position
    this._cy = 0;
    this._hasCursor = false;
    this._sinceLastPass = 0; // distance walked since the last emitted pass
  }

  _ensureTextures() {
    if (!this.pingTexture) {
      this.pingTexture = RenderTexture.create({ width: this.width, height: this.height, resolution: 1, antialias: false });
    }
    if (!this.backupTexture) {
      this.backupTexture = RenderTexture.create({ width: this.width, height: this.height, resolution: 1, antialias: false });
    }
  }

  /**
   * Begin a smearing stroke: snapshot the pristine layer into the backup
   * texture (GPU-to-GPU copy, no readback) and reset path tracking.
   * @param {object} layer
   * @param {object} bg { r, g, b } floats 0..1 — the dry/paper colour
   */
  beginStroke(layer, bg) {
    this._ensureTextures();
    this.active = true;
    this._points.length = 0;
    this._hasCursor = false;
    this._sinceLastPass = 0;
    this.shader.resources.smearUniforms.uniforms.uBg = [bg.r, bg.g, bg.b];

    this._copySprite.texture = layer.texture;
    this.renderer.render({ container: this._copyContainer, target: this.backupTexture, clear: true });
  }

  /** Queue a stroke path point (canvas coords). */
  addPoint(x, y) {
    if (!this.active) return;
    if (!this._hasCursor) {
      this._cx = x;
      this._cy = y;
      this._hasCursor = true;
      return;
    }
    this._points.push({ x, y });
  }

  /**
   * Consume queued points as advection substeps. Each pass reads the layer
   * texture and writes the ping texture, then swaps them O(1).
   * @returns {object|null} dirty footprint { x, y, radius } for undo tracking
   */
  flush(layer, { radius, strength, selTex = null } = {}) {
    if (!this.active || !this._hasCursor || !this._points.length) return null;

    const pts = this._points;
    let totalLen = 0;
    let px = this._cx;
    let py = this._cy;
    for (const p of pts) {
      totalLen += Math.hypot(p.x - px, p.y - py);
      px = p.x;
      py = p.y;
    }
    if (totalLen < 0.5) {
      // Not enough new path to matter yet — keep the points queued.
      return null;
    }

    // Adaptive step: small steps smear smoothly, but cap the pass count —
    // fast strokes take coarser steps rather than stalling the frame.
    const idealStep = Math.max(1.5, radius * 0.3);
    const step = Math.max(idealStep, totalLen / MAX_PASSES_PER_FLUSH);

    const u = this.shader.resources.smearUniforms.uniforms;
    u.uRadius = radius;
    u.uStrength = Math.max(0, Math.min(1, strength));
    u.uUseSel = selTex ? 1 : 0;
    this.shader.resources.uSelTex = (selTex || Texture.WHITE).source;

    // Walk the polyline in step increments, one advection pass per landing.
    // Invariant: the cursor is always the exact position of the last emitted
    // pass (or the stroke start), so the pull vector is simply the emit
    // position minus the cursor. `sincePass` carries sub-step distance
    // across flushes — slow strokes accumulate it instead of stalling.
    let cx = this._cx;
    let cy = this._cy;
    let sincePass = this._sinceLastPass;
    let segIdx = 0;
    let passes = 0;
    const anchorX = cx;
    const anchorY = cy;
    let dirtyR = 0;

    while (segIdx < pts.length && passes < MAX_PASSES_PER_FLUSH) {
      const tx = pts[segIdx].x;
      const ty = pts[segIdx].y;
      const segLen = Math.hypot(tx - cx, ty - cy);
      if (sincePass + segLen < step) {
        // Whole segment consumed without reaching the next step.
        sincePass += segLen;
        cx = tx;
        cy = ty;
        segIdx++;
        continue;
      }
      const need = step - sincePass;
      const t = need / segLen;
      const nx = cx + (tx - cx) * t;
      const ny = cy + (ty - cy) * t;
      const pullX = nx - cx;
      const pullY = ny - cy;

      u.uCenter = [nx, ny];
      u.uPull = [pullX, pullY];
      this.shader.resources.uTex = layer.texture.source;

      this.renderer.render({ container: this._meshContainer, target: this.pingTexture, clear: false });

      // O(1) swap: ping becomes the layer texture, old texture is next ping.
      const oldTex = layer.texture;
      layer.texture = this.pingTexture;
      layer.sprite.texture = this.pingTexture;
      this.pingTexture = oldTex;

      const reach = Math.hypot(nx - anchorX, ny - anchorY) + radius + Math.hypot(pullX, pullY);
      if (reach > dirtyR) dirtyR = reach;
      cx = nx;
      cy = ny;
      sincePass = 0;
      passes++;
    }

    this._cx = cx;
    this._cy = cy;
    this._sinceLastPass = sincePass;
    this._points = pts.slice(segIdx);

    if (passes === 0) return null;
    layer.dirtySinceSave = true;
    return { x: anchorX, y: anchorY, radius: dirtyR + 2 };
  }

  /** End the stroke. The backup texture stays valid for the undo capture. */
  endStroke() {
    this.active = false;
    this._points.length = 0;
  }

  /** Restore the layer from the pristine backup (stroke cancellation). */
  restoreFromBackup(layer) {
    if (!this.backupTexture) return;
    this._copySprite.texture = this.backupTexture;
    this.renderer.render({ container: this._copyContainer, target: layer.texture, clear: true });
    layer.dirtySinceSave = true;
  }

  destroy() {
    this.pingTexture?.destroy(true);
    this.backupTexture?.destroy(true);
  }
}
