import { describe, it, expect } from 'vitest';
import { Camera } from '../../src/engine/camera.js';

function makeCamera(viewW = 390, viewH = 844, canvasW = 388, canvasH = 844) {
  const cam = new Camera();
  cam.setViewport(viewW, viewH);
  cam.setCanvasSize(canvasW, canvasH);
  cam.fitToScreen();
  return cam;
}

function aabb(cam) {
  return cam._screenAABB();
}

describe('zoom-fit snapping', () => {
  it('zooms canvas width to exactly fill view when close', () => {
    const cam = makeCamera(390, 844, 388, 600);
    // shrink slightly: width becomes 370 (20px under view width), height
    // stays far from view height so only the width axis is close
    cam.fitToScreen();
    cam.scale = 370 / 388;
    cam.rotation = 0;
    cam.x = 10;
    cam.y = 50;
    cam._dirty = true;
    const snapped = cam.snapZoomToFit();
    expect(snapped).toBe(true);
    const bb = aabb(cam);
    expect(bb.maxX - bb.minX).toBeCloseTo(390, 3);
  });

  it('zooms canvas height to fill view when height is close', () => {
    const cam = makeCamera(390, 844, 200, 800);
    cam.fitToScreen();
    // scale so height is 820 (24 under view height, within 28); width far from 390
    cam.scale = 820 / 800;
    cam.rotation = 0;
    cam.x = 80;
    cam.y = 12;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(true);
    const bb = aabb(cam);
    expect(bb.maxY - bb.minY).toBeCloseTo(844, 3);
  });

  it('does not zoom when neither axis is close', () => {
    const cam = makeCamera(390, 844, 388, 844);
    cam.fitToScreen();
    cam.scale = 0.5; // width 194, height 422 — both far
    cam.rotation = 0;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(false);
  });

  it('does not zoom when zoomed far in (aabb much larger than view)', () => {
    const cam = makeCamera(390, 844, 388, 844);
    cam.fitToScreen();
    cam.scale = 3; // width 1164 — not close
    cam.rotation = 0;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(false);
  });

  it('picks the axis with the smaller scale change when both are close', () => {
    const cam = makeCamera(390, 844, 388, 844);
    cam.fitToScreen();
    // width factor needed: 390/385 = 1.013; height: 844/830 = 1.017 -> x wins
    cam.scale = 1;
    // canvas 388 wide: at scale s, width = 388s. want width 385 -> s = 385/388
    // height 844: want 830 -> same scale gives 830? 844*(385/388)=837.6 nope.
    // construct manually instead: scale = 385/388 puts width at 385 (close),
    // height at 844*385/388 = 837.5 (6.5 under, also within 28). fx = 390/385 = 1.013,
    // fy = 844/837.5 = 1.0078 -> y is smaller change, y wins.
    cam.scale = 385 / 388;
    cam.rotation = 0;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(true);
    const bb = aabb(cam);
    expect(bb.maxY - bb.minY).toBeCloseTo(844, 3);
  });

  it('combined zoom+edge snap ends with flush fitted canvas', () => {
    const cam = makeCamera(390, 844, 388, 600);
    cam.fitToScreen();
    // simulate: user slightly shrunk and offset the canvas (width close to
    // view width, height far -> width axis wins unambiguously)
    cam.scale = 370 / 388;
    cam.rotation = 0;
    cam.x = 20;
    cam.y = 40;
    cam._dirty = true;
    cam.snapZoomToFit();
    cam.snapToEdges(28);
    const bb = aabb(cam);
    expect(bb.maxX - bb.minX).toBeCloseTo(390, 3);
    // width exactly fits view -> snap force-flushes horizontally: minX ~ 0
    expect(Math.abs(bb.minX)).toBeLessThan(1.5);
  });

  it('a stray 5-degree tilt is zeroed when zoom snap fires', () => {
    const cam = makeCamera(390, 844, 388, 600);
    cam.fitToScreen();
    cam.scale = 370 / 388;
    cam.rotation = 5 * (Math.PI / 180); // exactly one quantized step
    cam.x = 20;
    cam.y = 40;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(true);
    expect(cam.effectiveRotation).toBe(0);
    const bb = aabb(cam);
    expect(bb.maxX - bb.minX).toBeCloseTo(390, 3);
  });

  it('deliberate rotation (10+ degrees) disables zoom snap', () => {
    const cam = makeCamera(390, 844, 388, 600);
    cam.fitToScreen();
    cam.scale = 370 / 388;
    cam.rotation = 10 * (Math.PI / 180);
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(false);
    expect(cam.effectiveRotation).toBeCloseTo(10 * (Math.PI / 180), 6);
  });

  it('proportional window catches realistic pinch misses (40-50px)', () => {
    const cam = makeCamera(390, 844, 388, 600);
    cam.fitToScreen();
    // width 342: 48px under view width — typical human pinch release miss
    cam.scale = 342 / 388;
    cam.rotation = 0;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(true);
    const bb = aabb(cam);
    expect(bb.maxX - bb.minX).toBeCloseTo(390, 3);
  });

  it('does not hijack a deliberate much-smaller zoom', () => {
    const cam = makeCamera(390, 844, 388, 600);
    cam.fitToScreen();
    cam.scale = 0.7; // width 271: 119px under — deliberate framing
    cam.rotation = 0;
    cam._dirty = true;
    expect(cam.snapZoomToFit()).toBe(false);
  });
});
