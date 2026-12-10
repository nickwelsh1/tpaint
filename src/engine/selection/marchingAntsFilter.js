// Animated marching-ants selection edge overlay. A fullscreen canvas-space
// quad samples the selection mask and draws dashed animated edges where the
// mask transitions — rendered into overlayContainer (never exported).
import { Mesh, Geometry, Shader, GlProgram, Texture } from 'pixi.js';

const ANTS_VERT = /* glsl */ `
#version 300 es
precision highp float;
in vec2 aPosition;
out vec2 vCanvasPos;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;

void main(void) {
  vCanvasPos = aPosition;
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}
`;

const ANTS_FRAG = /* glsl */ `
#version 300 es
precision highp float;
in vec2 vCanvasPos;
out vec4 finalColor;

uniform sampler2D uMaskTex;
uniform vec2 uViewport;
uniform float uTime;
uniform float uScale;   // camera scale so dashes stay screen-space-ish

float maskAt(vec2 p) {
  vec2 uv = p / uViewport;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  return texture(uMaskTex, uv).r;
}

void main(void) {
  float c = maskAt(vCanvasPos);
  // edge = difference between inside/outside across a 1px stencil step
  float dx = maskAt(vCanvasPos + vec2(1.5, 0.0)) - c;
  float dy = maskAt(vCanvasPos + vec2(0.0, 1.5)) - c;
  float edge = clamp(abs(dx) + abs(dy), 0.0, 1.0);
  if (edge < 0.01) discard;

  // ant dashes along screen-space diagonal, animated over time
  float scale = max(uScale, 0.0001);
  float phase = (vCanvasPos.x + vCanvasPos.y) * scale / 8.0 - uTime * 2.0;
  float dash = step(0.5, fract(phase));
  vec3 col = mix(vec3(0.0), vec3(1.0), dash);
  finalColor = vec4(col * 0.85, 0.85);
}
`;

export class MarchingAntsOverlay {
  constructor({ width, height }) {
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
      glProgram: GlProgram.from({ vertex: ANTS_VERT, fragment: ANTS_FRAG, name: 'tpaint-ants' }),
      resources: {
        antsUniforms: {
          uViewport: { value: [width, height], type: 'vec2<f32>' },
          uTime: { value: 0, type: 'f32' },
          uScale: { value: 1, type: 'f32' },
        },
        uMaskTex: Texture.WHITE.source,
      },
    });
    this.mesh = new Mesh({ geometry, shader: this.shader });
    this.mesh.cullable = false;
    this.mesh.eventMode = 'none';
    this.mesh.visible = false;
    this._time = 0;
  }

  setMaskTexture(texture) {
    this.shader.resources.uMaskTex = (texture || Texture.WHITE).source;
  }

  /** Advance the animation; call in the render loop when visible. */
  tick(dtSeconds, cameraScale) {
    if (!this.mesh.visible) return;
    this._time += dtSeconds;
    const u = this.shader.resources.antsUniforms.uniforms;
    u.uTime = this._time % 1000;
    u.uScale = cameraScale;
  }

  setVisible(visible) {
    this.mesh.visible = visible;
  }
}
