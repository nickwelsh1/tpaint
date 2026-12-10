// Infinite procedural grid overlay: square, isometric, and 1/2-point
// perspective guides rendered in a screen-space-independent GLSL shader on
// a canvas-covering quad inside overlayContainer. Non-exporting by design.
import { Mesh, Geometry, Shader, GlProgram } from 'pixi.js';

const GRID_VERT = /* glsl */ `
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

const GRID_FRAG = /* glsl */ `
#version 300 es
precision highp float;
in vec2 vCanvasPos;
out vec4 finalColor;

uniform float uType;      // 0 square, 1 iso, 2 perspective
uniform float uSpacing;   // canvas px
uniform vec4 uColor;      // premultiplied rgba
uniform vec2 uVp1;        // perspective vanishing point 1 (canvas px)
uniform vec2 uVp2;        // vanishing point 2
uniform float uTwoPoint;  // 0/1
uniform vec2 uViewport;

float gridLine(float v, float spacing) {
  float g = abs(fract(v / spacing - 0.5) - 0.5) * spacing;
  float w = fwidth(v) * 1.2;
  return 1.0 - smoothstep(0.0, max(w, 0.75), g);
}

void main(void) {
  float line = 0.0;
  if (uType < 0.5) {
    line = max(gridLine(vCanvasPos.x, uSpacing), gridLine(vCanvasPos.y, uSpacing));
  } else if (uType < 1.5) {
    // isometric: three axis families rotated 0/60/120 degrees
    float rowH = uSpacing * 0.8660254;
    float a = gridLine(vCanvasPos.y, rowH);
    vec2 d1 = vec2(0.5, 0.8660254);
    vec2 d2 = vec2(-0.5, 0.8660254);
    float b = gridLine(dot(vCanvasPos, d1), uSpacing);
    float c = gridLine(dot(vCanvasPos, d2), uSpacing);
    line = max(a, max(b, c));
  } else {
    // perspective: radial lines from vp + concentric spacing rings
    vec2 d = vCanvasPos - uVp1;
    float ang = atan(d.y, d.x);
    float sectors = 24.0;
    float snapped = abs(fract(ang / 6.2831853 * sectors - 0.5) - 0.5) * 6.2831853 / sectors;
    float r = length(d);
    float angular = 1.0 - smoothstep(0.0, max(fwidth(ang) * 2.0, 0.002), snapped);
    float ring = gridLine(r, uSpacing);
    line = max(angular * 0.9, ring * 0.6);
    if (uTwoPoint > 0.5) {
      vec2 d2v = vCanvasPos - uVp2;
      float ang2 = atan(d2v.y, d2v.x);
      float snapped2 = abs(fract(ang2 / 6.2831853 * sectors - 0.5) - 0.5) * 6.2831853 / sectors;
      float angular2 = 1.0 - smoothstep(0.0, max(fwidth(ang2) * 2.0, 0.002), snapped2);
      line = max(line, angular2 * 0.9);
    }
  }
  if (line < 0.02) discard;
  finalColor = vec4(uColor.rgb * line, uColor.a * line);
}
`;

export class GridOverlay {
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
      glProgram: GlProgram.from({ vertex: GRID_VERT, fragment: GRID_FRAG, name: 'tpaint-grid' }),
      resources: {
        gridUniforms: {
          uType: { value: 0, type: 'f32' },
          uSpacing: { value: 64, type: 'f32' },
          uColor: { value: [0.2, 0.23, 0.3, 0.5], type: 'vec4<f32>' },
          uVp1: { value: [width / 2, height / 2], type: 'vec2<f32>' },
          uVp2: { value: [width / 2, height / 2], type: 'vec2<f32>' },
          uTwoPoint: { value: 0, type: 'f32' },
          uViewport: { value: [width, height], type: 'vec2<f32>' },
        },
      },
    });
    this.mesh = new Mesh({ geometry, shader: this.shader });
    this.mesh.cullable = false;
    this.mesh.eventMode = 'none';
    this.mesh.visible = false;
  }

  /** @param {object} grid { visible, type, spacing, color(hex), opacity, perspective } */
  configure(grid, canvasW, canvasH) {
    this.mesh.visible = !!grid.visible;
    if (!grid.visible) return;
    const u = this.shader.resources.gridUniforms.uniforms;
    u.uType = grid.type === 'iso' ? 1 : grid.type === 'perspective' ? 2 : 0;
    u.uSpacing = Math.max(4, grid.spacing || 64);
    const rgb = hexToRgb01(grid.color || '#3a4152');
    const a = grid.opacity ?? 0.5;
    u.uColor[0] = rgb[0] * a;
    u.uColor[1] = rgb[1] * a;
    u.uColor[2] = rgb[2] * a;
    u.uColor[3] = a;
    const p = grid.perspective || {};
    u.uVp1[0] = (p.vp1x ?? 0.5) * canvasW;
    u.uVp1[1] = (p.vp1y ?? 0.5) * canvasH;
    u.uVp2[0] = (p.vp2x ?? 0.5) * canvasW;
    u.uVp2[1] = (p.vp2y ?? 0.5) * canvasH;
    u.uTwoPoint = p.twoPoint ? 1 : 0;
  }
}

function hexToRgb01(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
