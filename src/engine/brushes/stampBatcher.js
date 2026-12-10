// Zero-GC instanced stamp batcher. One unit quad + instanced attributes;
// geometry.instanceCount controls how many stamps draw per flush — buffers
// are preallocated once and reused for the app's lifetime.
import { Mesh, Geometry, Buffer, BufferUsage } from 'pixi.js';

export const MAX_STAMPS = 512;
// Per-instance float layout:
// center(2) size(2) angle(1) color(4) grainUV(2) tipScale(2) = 14 floats
export const FLOATS_PER_INSTANCE = 14;

function buildUnitQuadGeometry(instanceBuffer) {
  const corners = new Float32Array([
    -1, -1,
    1, -1,
    1, 1,
    -1, 1,
  ]);
  const indices = new Uint16Array([0, 1, 2, 0, 2, 3]);

  const geometry = new Geometry({
    attributes: {
      aCorner: {
        buffer: corners,
        format: 'float32x2',
      },
      aCenter: {
        buffer: instanceBuffer,
        format: 'float32x2',
        stride: FLOATS_PER_INSTANCE * 4,
        offset: 0,
        instance: true,
      },
      aSize: {
        buffer: instanceBuffer,
        format: 'float32x2',
        stride: FLOATS_PER_INSTANCE * 4,
        offset: 2 * 4,
        instance: true,
      },
      aAngle: {
        buffer: instanceBuffer,
        format: 'float32',
        stride: FLOATS_PER_INSTANCE * 4,
        offset: 4 * 4,
        instance: true,
      },
      aColor: {
        buffer: instanceBuffer,
        format: 'float32x4',
        stride: FLOATS_PER_INSTANCE * 4,
        offset: 5 * 4,
        instance: true,
      },
      aGrainUV: {
        buffer: instanceBuffer,
        format: 'float32x2',
        stride: FLOATS_PER_INSTANCE * 4,
        offset: 9 * 4,
        instance: true,
      },
      aTipScale: {
        buffer: instanceBuffer,
        format: 'float32x2',
        stride: FLOATS_PER_INSTANCE * 4,
        offset: 11 * 4,
        instance: true,
      },
    },
    indexBuffer: indices,
  });
  return geometry;
}

export class StampBatcher {
  /**
   * @param {Shader} shader shared brush shader (uniforms reconfigured per brush)
   */
  constructor(shader) {
    this.instanceData = new Float32Array(MAX_STAMPS * FLOATS_PER_INSTANCE);
    this.instanceBuffer = new Buffer({
      data: this.instanceData,
      usage: BufferUsage.VERTEX | BufferUsage.COPY_DST,
      label: 'stamp-instances',
    });
    this.instanceBuffer.static = false;
    this.geometry = buildUnitQuadGeometry(this.instanceBuffer);
    this.mesh = new Mesh({ geometry: this.geometry, shader });
    this.mesh.cullable = false;
    this.mesh.eventMode = 'none';
    this.count = 0;
    // Reusable write cursor — avoids per-stamp allocations.
    this._offset = 0;
  }

  reset() {
    this.count = 0;
    this._offset = 0;
    this.geometry.instanceCount = 0;
  }

  get full() {
    return this.count >= MAX_STAMPS;
  }

  /**
   * Queue one stamp. Caller must flush() when full.
   * Color is premultiplied 0..1 floats.
   */
  stamp(cx, cy, w, h, angle, r, g, b, a, grainX, grainY, tipScaleX = 1, tipScaleY = 1) {
    if (this.count >= MAX_STAMPS) return false;
    const d = this.instanceData;
    let o = this.count * FLOATS_PER_INSTANCE;
    d[o] = cx;
    d[o + 1] = cy;
    d[o + 2] = w;
    d[o + 3] = h;
    d[o + 4] = angle;
    d[o + 5] = r;
    d[o + 6] = g;
    d[o + 7] = b;
    d[o + 8] = a;
    d[o + 9] = grainX;
    d[o + 10] = grainY;
    d[o + 11] = tipScaleX;
    d[o + 12] = tipScaleY;
    d[o + 13] = 0;
    this.count++;
    return true;
  }

  /** Upload instance data and set draw count. Rendering happens in engine. */
  commit() {
    this.geometry.instanceCount = this.count;
    if (this.count > 0) {
      this.instanceBuffer.update();
    }
  }
}
