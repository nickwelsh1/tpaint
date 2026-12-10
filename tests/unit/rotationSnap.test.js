import { describe, it, expect } from 'vitest';
import { Camera, snapRotation, ROTATION_SNAP } from '../../src/engine/camera.js';

describe('rotation snapping', () => {
  it('snapRotation rounds to nearest 5 degrees', () => {
    const deg = Math.PI / 180;
    expect(snapRotation(0)).toBe(0);
    expect(snapRotation(2.4 * deg)).toBeCloseTo(0, 8);
    expect(snapRotation(2.6 * deg)).toBeCloseTo(5 * deg, 8);
    expect(snapRotation(7.4 * deg)).toBeCloseTo(5 * deg, 8);
    expect(snapRotation(43 * deg)).toBeCloseTo(45 * deg, 8);
    expect(snapRotation(-43 * deg)).toBeCloseTo(-45 * deg, 8);
    expect(snapRotation(180 * deg)).toBeCloseTo(180 * deg, 8);
  });

  it('small deltas accumulate internally while output rotation steps by 5 deg', () => {
    const cam = new Camera();
    cam.setViewport(390, 844);
    cam.setCanvasSize(388, 844);
    cam.fitToScreen();
    const deg = Math.PI / 180;
    // internal rotation accumulates continuously (no incremental rounding trap)
    for (let i = 0; i < 20; i++) cam.pinchAt(195, 422, 1, 0.02); // ~1.15 deg each, ~22.9 deg total
    expect(cam.rotation).toBeCloseTo(0.4, 5);
    // output rotation is quantized to nearest 5 deg (22.9 -> 25)
    expect(cam.effectiveRotation).toBeCloseTo(25 * deg, 6);
    // the render matrix uses the snapped value: extract angle from matrix
    const m = cam.matrix;
    const matrixAngle = Math.atan2(m.b, m.a);
    expect(matrixAngle).toBeCloseTo(25 * deg, 6);
  });

  it('sub-threshold rotation renders as zero but is not lost', () => {
    const cam = new Camera();
    cam.setViewport(390, 844);
    cam.setCanvasSize(388, 844);
    cam.fitToScreen();
    cam.pinchAt(195, 422, 1, 0.03); // 1.7 deg continuous
    expect(cam.effectiveRotation).toBe(0); // renders unrotated
    cam.pinchAt(195, 422, 1, 0.03); // 3.4 deg total continuous
    expect(cam.effectiveRotation).toBeCloseTo(5 * (Math.PI / 180), 6); // crosses into 5 deg step
  });

  it('setRotation stores continuous value; effective output is quantized', () => {
    const cam = new Camera();
    const deg = Math.PI / 180;
    cam.setRotation(13 * deg);
    expect(cam.rotation).toBeCloseTo(13 * deg, 8);
    expect(cam.effectiveRotation).toBeCloseTo(15 * deg, 8);
  });
});
