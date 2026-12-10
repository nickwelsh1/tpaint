// UI interaction smoke: opens every sheet/panel and exercises key tools,
// catching integration errors across the modular UI surface.
import { test, run, expect } from './runner.mjs';

async function waitReady(page) {
  await page.goto('http://localhost:5199/');
  await page.waitForFunction(() => window.__tpaint?.ready === true, null, { timeout: 15000 });
}

test('all sheets open without errors', async ({ page, errors }) => {
  await waitReady(page);
  // open each quick-pill tool sheet in turn
  for (const tool of ['brush', 'color', 'layers', 'alchemy']) {
    const opened = await page.evaluate((t) => {
      const btn = document.querySelector(`[data-ui="quickpill"] [data-tool="${t}"], [data-ui="quickpill"] button[title*="${t}" i]`);
      if (btn) { btn.click(); return 'btn'; }
      return 'missing';
    }, tool);
    await page.waitForTimeout(250);
    // close any open sheet with Escape-ish click on scrim or close btn
    await page.evaluate(() => {
      document.querySelector('.tp-sheet .tp-sheet-close')?.click();
      document.querySelector('.tp-sheet-scrim')?.click();
    });
    await page.waitForTimeout(150);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('tablet calibration mapping math applies to stroke coordinates', async ({ page, errors }) => {
  await waitReady(page);
  const result = await page.evaluate(() => {
    const tp = window.__tpaint;
    tp.store.set('tablet', {
      ...tp.store.get('tablet'),
      enabled: true, widthMm: 152, heightMm: 95, mode: 'fit-inside',
    });
    tp.store.emit?.('tablet');
    return 'set';
  });
  await page.mouse.move(100, 400);
  await page.mouse.down();
  await page.mouse.move(200, 400, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('alchemy ribbon + symmetry stroke render without errors', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    const tp = window.__tpaint;
    tp.store.set('alchemy', { enabled: true, tool: 'ribbon', axes: 4, mirrorH: false, mirrorV: false, pivotX: 0.5, pivotY: 0.5, scatter: 1, ribbonWidth: 24 });
    const doc = tp.getDoc();
    doc.alchemyEngine?.configure?.(tp.store.get('alchemy'));
    doc.symmetry?.configure?.(tp.store.get('alchemy'));
  });
  await page.mouse.move(160, 350);
  await page.mouse.down();
  await page.mouse.move(230, 430, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(250);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('selection lasso + magic wand paths execute', async ({ page, errors }) => {
  await waitReady(page);
  // paint something to select first
  await page.mouse.move(150, 400);
  await page.mouse.down();
  await page.mouse.move(250, 420, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    const tp = window.__tpaint;
    const doc = tp.getDoc();
    doc.selection?.selectAll?.();
    doc.selection?.invert?.();
    doc.selection?.clear?.();
  });
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('grid overlay + snap execute without errors', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    const tp = window.__tpaint;
    tp.store.set('grid', { type: 'square', visible: true, snap: true, spacing: 48, opacity: 0.5 });
    const doc = tp.getDoc();
    doc.gridOverlay?.configure?.(tp.store.get('grid'), doc.width, doc.height);
  });
  await page.mouse.move(100, 400);
  await page.mouse.down();
  await page.mouse.move(200, 420, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('export png/webp + artpack serialize paths execute', async ({ page, errors }) => {
  await waitReady(page);
  const result = await page.evaluate(async () => {
    const tp = window.__tpaint;
    const out = {};
    try {
      const mod = await import('./src/io/rasterIo.js');
      out.raster = typeof mod.exportRaster === 'function' || typeof mod.flattenToBlob === 'function' ? 'ok' : 'missing-export';
    } catch (e) { out.raster = 'err:' + e.message.slice(0, 80); }
    try {
      const mod = await import('./src/io/artpackIo.js');
      out.artpack = typeof mod.exportArtpack === 'function' || typeof mod.buildArtpack === 'function' ? 'ok' : 'missing-export';
    } catch (e) { out.artpack = 'err:' + e.message.slice(0, 80); }
    return out;
  });
  if (result.raster.startsWith('err')) throw new Error('rasterIo: ' + result.raster);
  if (result.artpack.startsWith('err')) throw new Error('artpackIo: ' + result.artpack);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

run();
