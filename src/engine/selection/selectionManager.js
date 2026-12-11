// Selection state + 8-bit stencil mask in a RenderTexture.
//
// The mask texture is canvas-sized, single-channel semantics stored in R of
// an RGBA8 texture (255 = inside selection). Brushes/bake read it; the
// marching ants overlay visualizes its edge.
import { RenderTexture, Mesh, Geometry, Shader, GlProgram, Container, Texture, Sprite, BufferImageSource } from 'pixi.js';
import { floodFill, colorRange, invertMask, alphaToMask } from './magicWand.js';
import earcut from 'earcut';

// Solid-fill shader writing coverage into the mask texture.
const MASK_VERT = /* glsl */ `
#version 300 es
precision highp float;
in vec2 aPosition;
uniform vec2 uViewport;
void main(void) {
  vec2 clip = (aPosition / uViewport) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, clip.y, 0.0, 1.0);
}
`;
const MASK_FRAG = /* glsl */ `
#version 300 es
precision highp float;
out vec4 finalColor;
uniform vec4 uValue;
void main(void) {
  finalColor = uValue;
}
`;

export class SelectionManager {
  constructor({ renderer, width, height }) {
    this.renderer = renderer;
    this.width = width;
    this.height = height;
    this.texture = RenderTexture.create({ width, height, resolution: 1, antialias: false });
    this.active = false;
    this.onChange = null;
    this._empty = new Container();

    // full-canvas fill quad for uniform operations (fill/invert via shader)
    const geo = new Geometry({
      attributes: {
        aPosition: {
          buffer: new Float32Array([0, 0, width, 0, width, height, 0, height]),
          format: 'float32x2',
        },
      },
      indexBuffer: new Uint16Array([0, 1, 2, 0, 2, 3]),
    });
    this.maskShader = new Shader({
      glProgram: GlProgram.from({ vertex: MASK_VERT, fragment: MASK_FRAG, name: 'tpaint-mask-fill' }),
      resources: {
        maskUniforms: {
          uViewport: { value: [width, height], type: 'vec2<f32>' },
          uValue: { value: [1, 1, 1, 1], type: 'vec4<f32>' },
        },
      },
    });
    this.quad = new Mesh({ geometry: geo, shader: this.maskShader });
    this.quad.cullable = false;
    this.quad.eventMode = 'none';
    this._shapeContainer = new Container();
  }

  /** Texture to bind in bake shaders; null when no selection is active. */
  getMaskTexture() {
    return this.active ? this.texture : null;
  }

  _clearGpu() {
    this.renderer.render({ container: this._empty, target: this.texture, clear: true });
  }

  clear() {
    if (!this.active) return;
    this.active = false;
    this._clearGpu();
    this._notify();
  }

  selectAll() {
    this.active = true;
    const u = this.maskShader.resources.maskUniforms.uniforms;
    u.uValue[0] = 1;
    u.uValue[1] = 1;
    u.uValue[2] = 1;
    u.uValue[3] = 1;
    this.quad.blendMode = 'none';
    this.renderer.render({ container: this.quad, target: this.texture, clear: true });
    this._notify();
  }

  /** Upload a CPU mask (w*h bytes, 0/1) into the stencil texture. */
  uploadMask(mask) {
    const rgba = new Uint8Array(this.width * this.height * 4);
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) {
        const i4 = i * 4;
        rgba[i4] = 255;
        rgba[i4 + 1] = 255;
        rgba[i4 + 2] = 255;
        rgba[i4 + 3] = 255;
      }
    }
    const source = new BufferImageSource({
      resource: rgba,
      width: this.width,
      height: this.height,
      alphaMode: 'premultiplied-alpha',
    });
    const tex = new Texture({ source });
    const sprite = new Sprite(tex);
    sprite.blendMode = 'none';
    sprite.eventMode = 'none';
    this._shapeContainer.removeChildren();
    this._shapeContainer.addChild(sprite);
    this.renderer.render({ container: this._shapeContainer, target: this.texture, clear: true });
    this._shapeContainer.removeChildren();
    sprite.destroy();
    tex.destroy(true);
    this.active = true;
    this._notify();
  }

  /** Rectangular marquee in canvas coords. */
  selectRect(x0, y0, x1, y1, { additive = false, subtractive = false, mode = null } = {}) {
    const x = Math.max(0, Math.min(x0, x1));
    const y = Math.max(0, Math.min(y0, y1));
    const w = Math.min(this.width, Math.max(x0, x1)) - x;
    const h = Math.min(this.height, Math.max(y0, y1)) - y;
    if (w < 1 || h < 1) return;
    this._fillPolygon(
      [
        { x, y },
        { x: x + w, y },
        { x: x + w, y: y + h },
        { x, y: y + h },
      ],
      { mode: normalizeSelectionMode({ additive, subtractive, mode }) },
    );
  }

  /** Freehand lasso: triangulated polygon fill. */
  selectLasso(points, { additive = false, subtractive = false, mode = null } = {}) {
    if (!points || points.length < 3) return;
    this._fillPolygon(points, { mode: normalizeSelectionMode({ additive, subtractive, mode }) });
  }

  _fillPolygon(points, { mode }) {
    const flat = [];
    for (const p of points) flat.push(p.x, p.y);
    const indices = earcut(flat);
    if (!indices || indices.length < 3) return;
    const geo = new Geometry({
      attributes: {
        aPosition: { buffer: new Float32Array(flat), format: 'float32x2' },
      },
      indexBuffer: new Uint32Array(indices),
    });
    const mesh = new Mesh({ geometry: geo, shader: this.maskShader });
    mesh.cullable = false;
    mesh.eventMode = 'none';
    mesh.blendMode = mode === 'add' ? 'max' : mode === 'subtract' ? 'min' : 'none';
    const u = this.maskShader.resources.maskUniforms.uniforms;
    const fill = mode === 'subtract' ? 0 : 1;
    u.uValue[0] = fill;
    u.uValue[1] = fill;
    u.uValue[2] = fill;
    u.uValue[3] = fill;
    this._shapeContainer.removeChildren();
    this._shapeContainer.addChild(mesh);
    this.renderer.render({ container: this._shapeContainer, target: this.texture, clear: mode === 'replace' });
    this._shapeContainer.removeChildren();
    mesh.destroy();
    geo.destroy(true);
    this.active = true;
    this._notify();
  }

  /** Magic wand / color range from layer pixels. pixels = full-layer RGBA. */
  selectWand(pixels, x, y, { tolerance = 32, contiguous = true, useAlpha = true } = {}) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const mask = contiguous
      ? floodFill(pixels, this.width, this.height, xi, yi, tolerance, useAlpha)
      : colorRange(pixels, this.width, this.height, xi, yi, tolerance, useAlpha);
    if (!mask) return false;
    this.uploadMask(mask);
    return true;
  }

  /** Select-from-Layer: derive mask from layer alpha channel pixels. */
  selectFromLayerPixels(pixels) {
    const mask = alphaToMask(pixels, this.width, this.height);
    this.uploadMask(mask);
    return true;
  }

  invert() {
    if (!this.active) return;
    const pixels = this.readMask();
    if (!pixels) return;
    const mask = new Uint8Array(this.width * this.height);
    for (let i = 0; i < mask.length; i++) mask[i] = pixels[i * 4] >= 128 ? 1 : 0;
    invertMask(mask);
    this.uploadMask(mask);
  }

  /** Read the GPU mask back to CPU (used by invert + tests). */
  readMask() {
    const gl = this.renderer.gl;
    const pixels = new Uint8Array(this.width * this.height * 4);
    const renderTarget = this.renderer.renderTarget.getRenderTarget(this.texture);
    const glTarget = this.renderer.renderTarget.getGpuRenderTarget(renderTarget);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glTarget.resolveTargetFramebuffer);
    gl.readPixels(0, 0, this.width, this.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return pixels;
  }

  _notify() {
    if (this.onChange) this.onChange(this.active);
  }

  destroy() {
    this.texture.destroy(true);
  }
}

function normalizeSelectionMode({ additive, subtractive, mode }) {
  if (mode === 'add' || mode === 'subtract' || mode === 'replace') return mode;
  if (subtractive) return 'subtract';
  if (additive) return 'add';
  return 'replace';
}
