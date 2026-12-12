import { describe, it, expect } from 'vitest';
import { Camera } from '../../src/engine/camera.js';

function makeCamera(viewW = 390, viewH = 844, canvasW = 388, canvasH = 844) {
  const cam = new Camera();
  cam.setViewport(viewW, viewH);
  cam.setCanvasSize(canvasW, canvasH);
  cam.fitToScreen();
  return cam;
}

describe('camera fit + edge snapping', () => {
  it('fit uses zero margin: limiting dimension is flush with view edges', () => {
    const cam = makeCamera();
    // canvas 388x844 in 390x844 view: scale = min(390/388, 844/844) = 1
    // height exactly fills, width centered: left gap = (390-388)/2 = 1
    expect(cam.scale).toBeCloseTo(1, 5);
    expect(cam.y).toBeCloseTo(0, 5);
    expect(cam.x).toBeCloseTo(1, 5);
  });

  it('snaps a slightly offset canvas flush to left edge', () => {
    const cam = makeCamera(390, 844, 300, 600);
    cam.fitToScreen();
    // shift canvas so left edge is 12px inside the view (within threshold)
    cam.x = 12;
    cam.y = 100;
    const snapped = cam.snapToEdges(28);
    expect(snapped).toBe(true);
    expect(cam.x).toBeCloseTo(0, 4);
  });

  it('snaps right edge when close', () => {
    const cam = makeCamera(390, 844, 300, 600);
    cam.fitToScreen();
    cam.scale = 1;
    // place so right edge is viewW - 8
    cam.x = 390 - 300 - 8;
    cam.y = 100;
    cam.snapToEdges(28);
    expect(cam.x + 300).toBeCloseTo(390, 4);
  });

  it('centers when both horizontal edges are close (near-exact width match)', () => {
    const cam = makeCamera(390, 844, 380, 600);
    cam.fitToScreen();
    cam.scale = 1;
    cam.x = 12; // left gap 12, right gap = 390 - (12+380) = -2, both within 28
    cam.y = 400;
    cam.snapToEdges(28);
    // centered: left gap == right gap -> x = (390-380)/2 = 5
    expect(cam.x).toBeCloseTo(5, 4);
  });

  it('does not snap when edges are far from view edges', () => {
    const cam = makeCamera(390, 844, 300, 600);
    cam.fitToScreen();
    cam.scale = 0.5;
    cam.x = 100;
    cam.y = 200;
    const snapped = cam.snapToEdges(28);
    expect(snapped).toBe(false);
    expect(cam.x).toBeCloseTo(100, 4);
  });

  it('snap is rotation-aware via bounding box', () => {
    const cam = makeCamera(390, 844, 300, 600);
    cam.fitToScreen();
    cam.scale = 1;
    cam.rotation = Math.PI / 2; // rotated: effective AABB is 600 wide x 300 tall
    // rotating pi/2 about origin maps canvas into negative x: AABB x-range is
    // [tx - 600, tx], so tx = 606 puts AABB minX at 6 (within snap threshold)
    cam.x = 606;
    cam.y = 300;
    const snapped = cam.snapToEdges(28);
    expect(snapped).toBe(true);
    // after snap, aabb minX should be 0
    const m = cam.matrix;
    const xs = [0, 300, 600].map(() => 0); // recompute below
    // recompute corners
    const corners = [
      [m.tx, m.ty],
      [m.a * 300 + m.tx, m.b * 300 + m.ty],
      [m.a * 300 + m.c * 600 + m.tx, m.b * 300 + m.d * 600 + m.ty],
      [m.c * 600 + m.tx, m.d * 600 + m.ty],
    ];
    const minX = Math.min(...corners.map((c) => c[0]));
    expect(Math.abs(minX)).toBeLessThan(0.01);
  });
});

describe('rotation deadzone (gesture logic)', () => {
  // mirror of the recognizer math, tested without DOM pointers
  function simulate(angleDeltas, deadzone = 0.21) {
    let rotAccum = 0, rotApplied = 0, rotBaseline = 0, rotUnlocked = false;
    const applied = [];
    for (const d of angleDeltas) {
      rotAccum += d;
      if (!rotUnlocked && Math.abs(rotAccum) >= deadzone) {
        rotUnlocked = true;
        rotBaseline = rotAccum;
      }
      const rotTarget = rotUnlocked ? rotAccum - rotBaseline : 0;
      applied.push(rotTarget - rotApplied);
      rotApplied = rotTarget;
    }
    return applied;
  }

  it('small jitter produces zero rotation', () => {
    const applied = simulate([0.03, -0.02, 0.04, -0.03, 0.02]);
    expect(applied.every((d) => d === 0)).toBe(true);
  });

  it('crossing the deadzone unlocks rotation without a jump', () => {
    const applied = simulate([0.1, 0.1, 0.05, 0.05]);
    // first two frames: 0.1, 0.2 (< 0.21) -> zero
    expect(applied[0]).toBe(0);
    expect(applied[1]).toBe(0);
    // third frame: accum 0.25 >= 0.21 -> unlock, baseline 0.25 -> target 0 -> still no jump
    expect(applied[2]).toBeCloseTo(0, 6);
    // fourth frame: accum 0.30, target = 0.05 -> rotation flows
    expect(applied[3]).toBeCloseTo(0.05, 6);
  });

  it('rotation can return toward zero smoothly after unlock', () => {
    const applied = simulate([0.15, 0.15, -0.1, -0.1]);
    const total = applied.reduce((a, b) => a + b, 0);
    // net rotation = accum(0.1) - baseline(0.3)... wait: accum ends at 0.1, baseline 0.3 -> -0.2
    expect(total).toBeCloseTo(-0.2, 6);
  });
});

describe('rotation + flip snap regressions', () => {
  it('zoom-fit snap preserves a deliberate 90-degree rotation', () => {
    const cam = makeCamera(390, 844, 300, 600);
    cam.fitToScreen();
    cam.scale = 1;
    cam.rotation = Math.PI / 2; // deliberate quarter turn
    // position the rotated canvas near-exact-fit on one axis so the snap fires.
    // At 90 deg the AABB is the rotated rect: width = canvasH, height = canvasW.
    const bb = () => cam._screenAABB();
    // scale so the rotated width (600) nearly fills the view width (390):
    cam.scale = 390 / 600 * 1.02;
    const before = bb();
    const cx = (before.minX + before.maxX) / 2;
    const cy = (before.minY + before.maxY) / 2;
    cam.x += 390 / 2 - cx;
    cam.y += 844 / 2 - cy;
    const snapped = cam.snapZoomToFit();
    if (snapped) {
      expect(Math.abs(cam.rotation - Math.PI / 2)).toBeLessThan(0.001);
    } else {
      // if geometry did not land in the snap window the test is vacuous — fail loudly
      throw new Error('snap did not fire; adjust test geometry');
    }
  });

  it('edge snap moves a flipped canvas toward flush, not away', () => {
    const cam = makeCamera(390, 844, 300, 600);
    cam.fitToScreen();
    cam.scale = 1;
    cam.toggleFlipX();
    // left edge 12px inside view; correct snap closes the gap to zero
    cam.x = 390 - 12; // flipped: screen position mirrors around view width
    cam.y = 100;
    const before = cam._screenAABB();
    const gapBefore = Math.min(Math.abs(before.minX), Math.abs(390 - before.maxX));
    cam.snapToEdges(28);
    const after = cam._screenAABB();
    const gapAfter = Math.min(Math.abs(after.minX), Math.abs(390 - after.maxX));
    expect(gapAfter).toBeLessThanOrEqual(gapBefore);
  });
});
