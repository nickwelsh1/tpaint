// PixiJS v8 GLSL ES 3.0 stamp shader for the brush engine.
// Per-quad vertex attributes carry position/size/rotation/uv/color so an
// entire stroke batch renders in ONE draw call into the wet texture.
import { Shader, GlProgram } from 'pixi.js';

const VERT = /* glsl */ `
#version 300 es
precision highp float;

in vec2 aCorner;      // -1..1 quad corner
in vec2 aCenter;      // canvas px
in vec2 aSize;        // width/height in canvas px
in float aAngle;      // radians
in vec4 aColor;       // premultiplied rgba 0..1
in vec2 aGrainUV;     // screen/stroke-space grain anchor
in vec2 aTipScale;    // elongation x/y multipliers

uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform vec2 uGrainTexel;  // 1/grainSize scaled by grainScale

out vec2 vTipUV;
out vec2 vGrainUV;
out vec4 vColor;

void main(void) {
  // corner -> tip uv 0..1
  vTipUV = aCorner * 0.5 + 0.5;

  // half-size with per-axis elongation
  vec2 half2 = aSize * 0.5 * aTipScale;
  vec2 local = aCorner * half2;

  float cs = cos(aAngle);
  float sn = sin(aAngle);
  vec2 rotated = vec2(
    local.x * cs - local.y * sn,
    local.x * sn + local.y * cs
  );
  vec2 canvasPos = aCenter + rotated;

  // grain anchored in canvas space so paper doesn't swim when panning stamps
  vGrainUV = (aGrainUV + rotated) * uGrainTexel;
  vColor = aColor;

  vec4 world = vec4((uWorldTransformMatrix * vec3(canvasPos, 1.0)).xy, 0.0, 1.0);
  gl_Position = vec4((uProjectionMatrix * vec3(world.xy, 1.0)).xy, 0.0, 1.0);
}
`;

const FRAG = /* glsl */ `
#version 300 es
precision highp float;

in vec2 vTipUV;
in vec2 vGrainUV;
in vec4 vColor;

uniform sampler2D uTipTex;
uniform sampler2D uGrainTex;
uniform float uGrainDepth;  // 0..1 how much grain carves the tip
uniform float uUseGrain;    // 0 or 1
uniform float uHardness;    // 0..1 tip edge hardness

out vec4 finalColor;

void main(void) {
  float rawTip = texture(uTipTex, vTipUV).a;
  // Shapes bake LINEAR falloff ramps, so this remap is exact: coverage is a
  // solid core out to radius fraction uHardness with a smooth falloff from
  // there to the rim. hardness=1 is solid ink all the way to the brush edge
  // (the 0.005 floor only guards the degenerate smoothstep range).
  float tip = smoothstep(0.0, max(0.005, 1.0 - uHardness), rawTip);
  float carve = 1.0;
  if (uUseGrain > 0.5) {
    float grain = texture(uGrainTex, vGrainUV).r;
    // Heavypaint-style dry-media carve: grain bites deeper where the tip is thin
    float bite = uGrainDepth * (1.0 - tip * 0.65);
    carve = clamp((grain - bite) / max(1.0 - bite, 0.0001), 0.0, 1.0);
    carve = mix(1.0, carve, step(0.001, uGrainDepth));
  }
  float mask = tip * carve;
  // vColor.rgb is premultiplied by the stamp alpha on the CPU; scale both
  // rgb and alpha by the tip/grain mask for correct premultiplied output.
  finalColor = vec4(vColor.rgb * mask, vColor.a * mask);
}
`;

export function createBrushShader(tipTexture, grainTexture) {
  const glProgram = GlProgram.from({
    vertex: VERT,
    fragment: FRAG,
    name: 'tpaint-brush-stamp',
  });

  const shader = new Shader({
    glProgram,
    resources: {
      uTipTex: tipTexture.source,
      uGrainTex: grainTexture.source,
      brushUniforms: {
        uGrainTexel: { value: [1 / 256, 1 / 256], type: 'vec2<f32>' },
        uGrainDepth: { value: 0, type: 'f32' },
        uUseGrain: { value: 0, type: 'f32' },
        uHardness: { value: 0.7, type: 'f32' },
      },
    },
  });
  return shader;
}

/** Update per-brush textures and uniforms on a shader. */
export function configureBrushShader(shader, {
  tipTexture = null,
  grainTexture = null,
  grainDepth = 0,
  grainScale = 1,
  grainSize = 256,
  useGrain = false,
  hardness = 0.7,
}) {
  if (tipTexture) shader.resources.uTipTex = tipTexture.source;
  if (grainTexture) shader.resources.uGrainTex = grainTexture.source;
  const u = shader.resources.brushUniforms.uniforms;
  u.uGrainDepth = grainDepth;
  u.uUseGrain = useGrain ? 1 : 0;
  u.uHardness = hardness;
  const s = 1 / (grainSize * Math.max(0.05, grainScale));
  u.uGrainTexel[0] = s;
  u.uGrainTexel[1] = s;
}
