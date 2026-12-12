// Alchemy generative engine coordinator. Intercepts stroke samples when
// Generative Mode is on and renders procedural geometry (ribbon strips,
// auto-fill lasso hulls, scatter primitives) into the wet texture.
// Blind Contour mode hides the wet sprite during the stroke.
import { Mesh, Geometry, Shader, GlProgram, Buffer, BufferUsage } from 'pixi.js';
import { hexToRgb, createRng } from '../brushes/colorMath.js';
import {
  buildRibbonStrip,
  ribbonIndices,
  triangulateLasso,
  scatterShapes,
  tessellateScatter,
  mirrorPoints,
  xshapeStrips,
  displacePoints,
} from './alchemyShapes.js';

const MAX_VERTS = 16384;

const FILL_VERT = /* glsl */ `
#version 300 es
precision highp float;
in vec2 aPosition;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec4 uBBox; // minx, miny, 1/w, 1/h
out vec2 vUV;

void main(void) {
  vUV = (aPosition - uBBox.xy) * uBBox.zw;
  vec4 world = vec4((uWorldTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  gl_Position = vec4((uProjectionMatrix * vec3(world.xy, 1.0)).xy, 0.0, 1.0);
}
`;

const FILL_FRAG = /* glsl */ `
#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;
uniform vec4 uColorA;  // premultiplied
uniform vec4 uColorB;  // premultiplied
uniform float uGradient; // 0 flat, 1 linear gradient

void main(void) {
  vec4 c = mix(uColorA, uColorB, clamp(vUV.y, 0.0, 1.0) * uGradient);
  finalColor = c;
}
`;

export class AlchemyEngine {
  constructor({ renderer, canvasWidth, canvasHeight }) {
    this.renderer = renderer;
    this.canvasW = canvasWidth;
    this.canvasH = canvasHeight;

    this.positions = new Float32Array(MAX_VERTS * 2);
    this.posBuffer = new Buffer({
      data: this.positions,
      usage: BufferUsage.VERTEX | BufferUsage.COPY_DST,
      label: 'alchemy-positions',
    });
    this.posBuffer.static = false;
    this.indices = new Uint16Array(MAX_VERTS * 3);
    this.indexBuffer = new Buffer({
      data: this.indices,
      usage: BufferUsage.INDEX | BufferUsage.COPY_DST,
      label: 'alchemy-indices',
    });
    this.indexBuffer.static = false;

    this.geometry = new Geometry({
      attributes: {
        aPosition: { buffer: this.posBuffer, format: 'float32x2' },
      },
      indexBuffer: this.indexBuffer,
    });

    this.shader = new Shader({
      glProgram: GlProgram.from({ vertex: FILL_VERT, fragment: FILL_FRAG, name: 'tpaint-alchemy-fill' }),
      resources: {
        fillUniforms: {
          uBBox: { value: [0, 0, 1, 1], type: 'vec4<f32>' },
          uColorA: { value: [0, 0, 0, 1], type: 'vec4<f32>' },
          uColorB: { value: [1, 1, 1, 1], type: 'vec4<f32>' },
          uGradient: { value: 0, type: 'f32' },
        },
      },
    });

    this.mesh = new Mesh({ geometry: this.geometry, shader: this.shader });
    this.mesh.cullable = false;
    this.mesh.eventMode = 'none';

    this.points = [];
    this.active = false;
    this._stripScratch = [];
    this._strokeContainer = null; // injected by engine host
    this._sym = null;
    this._canvasSize = { width: canvasWidth, height: canvasHeight };
    this.onStrokePoint = null;
  }

  setSymmetry(sym) {
    this._sym = sym;
  }

  beginStroke(cfg, colors, p0, { sizeScale = 1, opacityScale = 1 } = {}) {
    this.cfg = cfg;
    this.active = true;
    this.points.length = 0;
    this.indices.fill(0);
    this._prevIdxCount = 0;
    this._sizeScale = sizeScale;
    this._scatterCaches = [];
    // Seeded per stroke: scatter shapes are generated exactly once per point
    // (never per frame), so accumulation is stable and nothing strobes.
    this._scatterRng = createRng((Math.random() * 0xffffffff) >>> 0);
    // Accepts either a hex string (legacy) or { fg, bg }. When invert is on,
    // strokes alternate foreground/background so overlaps punch out — the
    // Alchemy black/white interplay generalized to any two colors.
    const pair = typeof colors === 'string' ? { fg: colors, bg: colors } : colors;
    this._strokeIndex = (this._strokeIndex || 0) + 1;
    const inverted = cfg.invert && this._strokeIndex % 2 === 0;
    const rgb = hexToRgb(inverted ? pair.bg : pair.fg);
    const rgbB = hexToRgb(inverted ? pair.fg : pair.bg);
    const a = (cfg.opacity ?? 0.9) * opacityScale;
    const u = this.shader.resources.fillUniforms.uniforms;
    u.uColorA[0] = (rgb.r / 255) * a;
    u.uColorA[1] = (rgb.g / 255) * a;
    u.uColorA[2] = (rgb.b / 255) * a;
    u.uColorA[3] = a;
    // gradient target: the counterpart color (bg normally, fg when inverted)
    u.uColorB[0] = (rgbB.r / 255) * a;
    u.uColorB[1] = (rgbB.g / 255) * a;
    u.uColorB[2] = (rgbB.b / 255) * a;
    u.uColorB[3] = a;
    u.uGradient = cfg.fillMode === 'gradient' ? 1 : 0;
    this._addPoint(p0);
  }

  moveTo(p) {
    if (!this.active) return;
    this._addPoint(p);
  }

  _addPoint(p) {
    const last = this.points[this.points.length - 1];
    if (last) {
      const d = Math.hypot(p.x - last.x, p.y - last.y);
      if (d < 1.5) return;
      const dt = Math.max(1, (p.t || 0) - (last.t || 0));
      p = { ...p, speed: d / dt };
    } else {
      p = { ...p, speed: 0.4 };
    }
    this.points.push(p);
    if (this.points.length > 1200) this.points.splice(0, 200);
  }

  endStroke() {
    this.active = false;
  }

  get blind() {
    return this.cfg?.mode === 'blind';
  }

  /** Rebuild procedural geometry and render it into the wet texture. */
  render(strokeContainer, targetTexture) {
    if (!this.active || this.points.length < 2) return 0;
    const cfg = this.cfg;
    this._vertCount = 0;
    this._idxCount = 0;
    this._minx = Infinity;
    this._miny = Infinity;
    this._maxx = -Infinity;
    this._maxy = -Infinity;

    // Displace applies to the raw stroke before symmetry expansion so all
    // mirrored copies share one coherent noise field.
    const source = displacePoints(this.points, cfg.displace || 0, this._strokeIndex || 0);
    const copies = mirrorPoints(this._sym, this._canvasSize, source);
    for (const pts of copies) {
      if (cfg.mode === 'ribbon' || cfg.mode === 'blind') {
        this._appendRibbon(pts, cfg);
      } else if (cfg.mode === 'autofill') {
        this._appendLasso(pts);
      } else if (cfg.mode === 'xshapes') {
        this._appendXShapes(pts, cfg);
      } else if (cfg.mode === 'scatter') {
        this._appendScatter(pts, cfg, copies.indexOf(pts));
      }
    }

    if (this._idxCount > 0) {
      // Zero-fill the tail beyond this frame's indices: those entries form
      // degenerate triangles (index 0,0,0) which rasterize nothing. This
      // keeps the GL index buffer at a fixed size — no per-frame realloc.
      const fillTo = Math.max(this._idxCount, this._prevIdxCount || 0);
      for (let i = this._idxCount; i < fillTo; i++) this.indices[i] = 0;
      this._prevIdxCount = this._idxCount;
      this.posBuffer.update();
      this.indexBuffer.update();
      const u = this.shader.resources.fillUniforms.uniforms;
      u.uBBox[0] = this._minx;
      u.uBBox[1] = this._miny;
      u.uBBox[2] = 1 / Math.max(1, this._maxx - this._minx);
      u.uBBox[3] = 1 / Math.max(1, this._maxy - this._miny);
      this._drawCount = this._idxCount;
      if (this.onStrokePoint && Number.isFinite(this._minx)) {
        const cx = (this._minx + this._maxx) * 0.5;
        const cy = (this._miny + this._maxy) * 0.5;
        const r = Math.hypot(this._maxx - this._minx, this._maxy - this._miny) * 0.5 + 8;
        this.onStrokePoint(cx, cy, r);
      }
      this.renderer.render({ container: strokeContainer, target: targetTexture, clear: true });
      return this._idxCount / 3;
    }
    return 0;
  }

  /** Append vertices+indices into shared buffers; returns false when full. */
  _appendMesh(vertices, indices) {
    const vCount = vertices.length / 2;
    if (this._vertCount + vCount > MAX_VERTS) return false;
    if (this._idxCount + indices.length > this.indices.length) return false;
    const vBase = this._vertCount;
    this.positions.set(vertices, this._vertCount * 2);
    for (let i = 0; i < indices.length; i++) {
      this.indices[this._idxCount + i] = indices[i] + vBase;
    }
    for (let i = 0; i < vertices.length; i += 2) {
      if (vertices[i] < this._minx) this._minx = vertices[i];
      if (vertices[i] > this._maxx) this._maxx = vertices[i];
      if (vertices[i + 1] < this._miny) this._miny = vertices[i + 1];
      if (vertices[i + 1] > this._maxy) this._maxy = vertices[i + 1];
    }
    this._vertCount += vCount;
    this._idxCount += indices.length;
    return true;
  }

  _appendRibbon(pts, cfg) {
    const strip = buildRibbonStrip(pts, (cfg.ribbonWidth || 22) * (this._sizeScale || 1), this._stripScratch);
    const pairs = strip.length / 4;
    if (pairs < 2) return 0;
    // strip layout is pairs (left,right); flatten directly
    const idx = ribbonIndices(pairs);
    return this._appendMesh(strip, idx);
  }

  _appendLasso(pts) {
    const tri = triangulateLasso(pts);
    if (!tri) return 0;
    return this._appendMesh(tri.vertices, tri.indices);
  }

  _appendXShapes(pts, cfg) {
    const mesh = xshapeStrips(pts, (cfg.ribbonWidth || 22) * (this._sizeScale || 1), 2);
    if (!mesh) return 0;
    return this._appendMesh(mesh.vertices, mesh.indices);
  }

  _appendScatter(pts, cfg, copyIndex = 0) {
    // Generate shapes exactly once per point and accumulate them for the
    // whole stroke. The old per-frame regeneration strobed every shape each
    // render, and the slice(-40) window erased the stroke's own tail.
    const cache = this._scatterCaches[copyIndex] || (this._scatterCaches[copyIndex] = { count: 0, shapes: [] });
    const amount = cfg.scatterAmount || 5;
    const shape = cfg.scatterShape || 'polygon';
    const scale = this._sizeScale || 1;
    for (let i = cache.count; i < pts.length; i++) {
      const generated = scatterShapes([pts[i]], { amount, shape, rng: this._scatterRng });
      if (scale !== 1) {
        for (const s of generated) s.r *= scale;
      }
      cache.shapes.push(...generated);
    }
    cache.count = Math.max(cache.count, pts.length);
    const mesh = tessellateScatter(cache.shapes);
    if (!mesh.indices.length) return 0;
    return this._appendMesh(mesh.vertices, mesh.indices);
  }
}
