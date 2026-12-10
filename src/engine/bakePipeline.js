// Wet/dry baking pipeline.
//
// Fast path (normal blend, no alpha lock, no selection): render the wet
// sprite straight into the layer texture.
//
// Masked path (eraser / alpha lock / selection stencil): a single-pass GLSL
// shader reads (dry, wet, selectionMask) and writes into the shared scratch
// texture, then we swap layer.texture <-> scratch in O(1). This avoids GPU
// feedback loops (never sample and write the same texture in one pass).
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

// Full-canvas composite: out = bake(dry, wet) honoring erase / alpha lock /
// selection stencil in a single pass. All colors are premultiplied alpha.
const BAKE_FRAG = /* glsl */ `
#version 300 es
precision highp float;
in vec2 vUV;
out vec4 finalColor;

uniform sampler2D uDryTex;
uniform sampler2D uWetTex;
uniform sampler2D uSelTex;
uniform float uMode;       // 0 normal, 1 erase
uniform float uAlphaLock;  // 0/1
uniform float uUseSel;     // 0/1

vec4 over(vec4 src, vec4 dst) {
  float outA = src.a + dst.a * (1.0 - src.a);
  vec3 outRGB = src.rgb + dst.rgb * (1.0 - src.a);
  return vec4(outRGB, outA);
}

void main(void) {
  vec4 dry = texture(uDryTex, vUV);
  vec4 wet = texture(uWetTex, vUV);
  float sel = 1.0;
  if (uUseSel > 0.5) {
    sel = texture(uSelTex, vUV).r;
  }
  wet = vec4(wet.rgb * sel, wet.a * sel);

  vec4 outc;
  if (uMode > 0.5) {
    float keep = 1.0 - wet.a;
    outc = vec4(dry.rgb * keep, dry.a * keep);
  } else {
    outc = over(wet, dry);
  }

  if (uAlphaLock > 0.5) {
    // Resulting alpha may never exceed the alpha already on the layer.
    float a = min(outc.a, dry.a);
    float scale = outc.a > 0.0001 ? a / outc.a : 0.0;
    outc = vec4(outc.rgb * scale, a);
  }

  finalColor = outc;
}
`;

export class BakePipeline {
  /**
   * @param {object} deps { renderer, width, height, layersContainer }
   */
  constructor({ renderer, width, height, layersContainer }) {
    this.renderer = renderer;
    this.width = width;
    this.height = height;

    this.wetTexture = RenderTexture.create({ width, height, resolution: 1, antialias: false });
    this.scratchTexture = RenderTexture.create({ width, height, resolution: 1, antialias: false });

    // Wet sprite composited over layers during a live stroke.
    this.wetSprite = new Sprite(this.wetTexture);
    this.wetSprite.eventMode = 'none';
    this.wetSprite.visible = false;
    layersContainer.addChild(this.wetSprite);

    // Unparented sprite used for fast-path baking into layer.texture so it
    // never inherits worldContainer's camera transform.
    this._bakeSprite = new Sprite(this.wetTexture);
    this._bakeSprite.eventMode = 'none';

    // Injected by the engine: () => Texture | null
    this.getSelectionTexture = null;

    const geometry = new Geometry({
      attributes: {
        aPosition: {
          buffer: new Float32Array([0, 0, width, 0, width, height, 0, height]),
          format: 'float32x2',
        },
      },
      indexBuffer: new Uint16Array([0, 1, 2, 0, 2, 3]),
    });
    this.bakeShader = new Shader({
      glProgram: GlProgram.from({ vertex: QUAD_VERT, fragment: BAKE_FRAG, name: 'tpaint-bake' }),
      resources: {
        bakeUniforms: {
          uViewport: { value: [width, height], type: 'vec2<f32>' },
          uMode: { value: 0, type: 'f32' },
          uAlphaLock: { value: 0, type: 'f32' },
          uUseSel: { value: 0, type: 'f32' },
        },
        uDryTex: this.wetTexture.source, // placeholders, replaced per-bake
        uWetTex: this.wetTexture.source,
        uSelTex: Texture.WHITE.source,
      },
    });
    this.bakeMesh = new Mesh({ geometry, shader: this.bakeShader });
    this.bakeMesh.cullable = false;
    this.bakeMesh.eventMode = 'none';

    this._empty = new Container();
  }

  clearWet() {
    this.renderer.render({ container: this._empty, target: this.wetTexture, clear: true });
  }

  /**
   * Bake the wet buffer into the layer's texture.
   * @param {object} layer LayerManager layer
   * @param {object} opts { erase, alphaLock }
   */
  bake(layer, { erase = false, alphaLock = false } = {}) {
    const selTex = this.getSelectionTexture ? this.getSelectionTexture() : null;
    const useSelection = !!selTex;
    const needsShader = erase || alphaLock || useSelection;

    if (!needsShader) {
      this.renderer.render({ container: this._bakeSprite, target: layer.texture, clear: false });
    } else {
      const u = this.bakeShader.resources.bakeUniforms.uniforms;
      u.uMode = erase ? 1 : 0;
      u.uAlphaLock = alphaLock ? 1 : 0;
      u.uUseSel = useSelection ? 1 : 0;
      this.bakeShader.resources.uDryTex = layer.texture.source;
      this.bakeShader.resources.uWetTex = this.wetTexture.source;
      this.bakeShader.resources.uSelTex = (selTex || Texture.WHITE).source;

      this.renderer.render({ container: this.bakeMesh, target: this.scratchTexture, clear: true });

      // O(1) swap: scratch becomes the layer's texture; old texture is the
      // new scratch (contents irrelevant, we always clear before writing).
      const oldTex = layer.texture;
      layer.texture = this.scratchTexture;
      layer.sprite.texture = this.scratchTexture;
      this.scratchTexture = oldTex;
    }
    layer.dirtySinceSave = true;
    this.clearWet();
  }

  destroy() {
    this.wetTexture.destroy(true);
    this.scratchTexture.destroy(true);
  }
}
