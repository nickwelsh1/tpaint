// E2E smoke suite driven by tests/e2e/runner.mjs (Playwright library API).
import { test, run, expect } from './runner.mjs';

async function waitReady(page) {
  await page.goto('http://localhost:5199/');
  await page.waitForFunction(() => window.__tpaint?.ready === true, null, { timeout: 15000 });
  // Gallery drawer auto-opens on boot; close it before interacting with canvas.
  const closeGallery = page.locator('.tp-gallery button[title="Close gallery"]');
  if (await closeGallery.isVisible()) {
    await closeGallery.click();
    await page.waitForTimeout(300);
  }
}

test('app boots with clean console, canvas + UI visible', async ({ page, errors }) => {
  await waitReady(page);
  const state = await page.evaluate(() => ({
    canvas: !!document.querySelector('canvas#tpaint-canvas'),
    pills: document.querySelectorAll('.tp-pill').length,
    quickpill: !!document.querySelector('[data-ui="quickpill"]'),
    gl: window.__tpaint.renderer.gl.getError(),
  }));
  if (!state.canvas) throw new Error('no canvas');
  if (state.pills < 2) throw new Error(`expected >=2 pills, got ${state.pills}`);
  if (!state.quickpill) throw new Error('quick pill missing');
  if (state.gl !== 0) throw new Error('GL error ' + state.gl);
  expect(errors.filter((e) => !e.includes('favicon'))).toEqual([]);
});

test('stroke commits pixels; undo removes them byte-exactly; redo restores', async ({ page, errors }) => {
  await waitReady(page);
  const probe = () => page.evaluate(() => window.__tpaint.probePaintedPixels());
  const before = await probe();
  await page.mouse.move(100, 400);
  await page.mouse.down();
  await page.mouse.move(280, 420, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const after = await probe();
  if (!(after > before)) throw new Error(`stroke painted nothing: before=${before} after=${after}`);

  await page.evaluate(() => window.__tpaint.undo());
  await page.waitForTimeout(200);
  const undone = await probe();
  if (undone !== before) throw new Error(`undo not byte-exact: undone=${undone} before=${before}`);

  await page.evaluate(() => window.__tpaint.redo());
  await page.waitForTimeout(200);
  const redone = await probe();
  if (redone !== after) throw new Error(`redo mismatch: redone=${redone} after=${after}`);
  expect(errors.filter((e) => !e.includes('favicon'))).toEqual([]);
});

test('layers panel add-layer increments stack', async ({ page }) => {
  await waitReady(page);
  const count = await page.evaluate(() => window.__tpaint.layerCount());
  await page.evaluate(() => window.__tpaint.addLayer());
  const after = await page.evaluate(() => window.__tpaint.layerCount());
  if (after !== count + 1) throw new Error(`layers ${count} -> ${after}`);
});

test('indexeddb persistence survives reload', async ({ page }) => {
  await waitReady(page);
  await page.mouse.move(120, 400);
  await page.mouse.down();
  await page.mouse.move(260, 420, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await page.evaluate(() => window.__tpaint.saveNow());
  await page.waitForTimeout(400);
  const paintedBefore = await page.evaluate(() => window.__tpaint.probePaintedPixels());
  await page.reload();
  await page.waitForFunction(() => window.__tpaint?.ready === true, null, { timeout: 15000 });
  await page.waitForTimeout(600);
  const paintedAfter = await page.evaluate(() => window.__tpaint.probePaintedPixels());
  if (paintedBefore === 0) throw new Error('nothing painted pre-save — stroke broken');
  if (paintedAfter < paintedBefore * 0.9) throw new Error(`persistence lost pixels: ${paintedBefore} -> ${paintedAfter}`);
});

run();
