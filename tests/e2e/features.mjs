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

test('structural undo/redo bouncing never crashes and stays consistent', async ({ page, errors }) => {
  await waitReady(page);
  // add -> delete -> undo -> redo -> undo -> redo cycles. Before the undo
  // manager fix, the second undo of a delete/merge hit null snapshots and
  // threw; layer-add redo dropped all layer meta.
  const result = await page.evaluate(() => {
    const tp = window.__tpaint;
    const doc = tp.getDoc();
    const lm = doc.layerManager;
    const log = [];
    const count = () => lm.layers.length;
    try {
      const base = count();
      // layer add bounce
      const layer = lm.addLayer('Bounce');
      log.push(['add', count()]);
      tp.undo(); log.push(['undo-add', count()]);
      tp.redo(); log.push(['redo-add', count()]);
      tp.undo(); log.push(['undo-add-2', count()]);
      tp.redo(); log.push(['redo-add-2', count()]);
      if (count() !== base + 1) return { ok: false, log, why: 'add bounce count wrong' };
      // meta must survive the add/redo cycle
      const restored = lm.getLayer(layer.id);
      if (!restored || restored.name !== 'Bounce') {
        return { ok: false, log, why: `meta lost: ${restored?.name}` };
      }
      // layer delete bounce
      lm.deleteLayer(layer.id);
      log.push(['delete', count()]);
      for (let i = 0; i < 3; i++) {
        tp.undo(); log.push([`undo-del-${i}`, count()]);
        tp.redo(); log.push([`redo-del-${i}`, count()]);
      }
      if (count() !== base) return { ok: false, log, why: 'delete bounce count wrong' };
      // merge bounce
      const a = lm.addLayer('MergeA');
      lm.addLayer('MergeB');
      lm.deleteLayer(a.id); // keep stack small; delete+undo covered above
      tp.undo();
      lm.mergeDown(lm.activeLayerId);
      log.push(['merge', count()]);
      for (let i = 0; i < 2; i++) {
        tp.undo(); log.push([`undo-merge-${i}`, count()]);
        tp.redo(); log.push([`redo-merge-${i}`, count()]);
      }
      return { ok: true, log };
    } catch (err) {
      return { ok: false, log, why: `threw: ${err.message}` };
    }
  });
  if (!result.ok) {
    throw new Error(`${result.why} — log: ${JSON.stringify(result.log)}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('undo/redo triggers canvas repaint wiring without errors', async ({ page, errors }) => {
  await waitReady(page);
  // paint, undo, redo — exercises undoManager.onChange -> requestRender and
  // autosave scheduling paths end to end
  await page.mouse.move(150, 400);
  await page.mouse.down();
  await page.mouse.move(260, 420, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(150);
  await page.evaluate(() => {
    window.__tpaint.undo();
    window.__tpaint.redo();
    window.__tpaint.undo();
  });
  await page.waitForTimeout(300);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('zen mode hides widgets but floating exit button stays clickable', async ({ page, errors }) => {
  await waitReady(page);
  // close boot gallery
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
  });
  await page.waitForTimeout(150);
  const result = await page.evaluate(async () => {
    const out = {};
    const zenBtn = document.querySelector('.tp-pill [title*="Zen" i]');
    if (!zenBtn) return { fail: 'zen toggle button not found' };
    zenBtn.click();
    await new Promise((r) => setTimeout(r, 60));
    const stage = document.getElementById('ui-stage');
    out.zenActive = stage.classList.contains('zen');
    const exitBtn = document.querySelector('.tp-zen-exit');
    out.exitExists = !!exitBtn;
    if (exitBtn) {
      const cs = getComputedStyle(exitBtn);
      out.exitVisible = cs.display !== 'none' && cs.pointerEvents !== 'none';
      // widgets must be non-interactive, exit button must not be
      out.widgetPointerEvents = getComputedStyle(document.querySelector('.tp-pill')).pointerEvents;
      out.exitPointerEvents = cs.pointerEvents;
    }
    // click the exit button -> zen mode off
    exitBtn?.click();
    await new Promise((r) => setTimeout(r, 60));
    out.zenCleared = !stage.classList.contains('zen');
    return out;
  });
  if (result.fail) throw new Error(result.fail);
  if (!result.zenActive) throw new Error('zen class never applied');
  if (!result.exitExists || !result.exitVisible) {
    throw new Error(`exit button missing/invisible in zen: ${JSON.stringify(result)}`);
  }
  if (result.exitPointerEvents === 'none') {
    throw new Error('exit button is pointer-events:none in zen — touch users trapped');
  }
  if (!result.zenCleared) throw new Error('clicking exit button did not leave zen mode');
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('selection add and subtract modes update the stencil mask', async ({ page, errors }) => {
  await waitReady(page);
  const result = await page.evaluate(() => {
    const tp = window.__tpaint;
    const doc = tp.getDoc();
    const sel = doc.selection;
    const sample = (x, y) => sel.readMask()[(y * doc.width + x) * 4];
    sel.selectRect(10, 10, 30, 30, { mode: 'replace' });
    const replaceInside = sample(15, 15);
    const replaceOutside = sample(35, 15);
    sel.selectRect(25, 10, 45, 30, { mode: 'add' });
    const addKept = sample(15, 15);
    const addNew = sample(35, 15);
    sel.selectRect(10, 10, 30, 30, { mode: 'subtract' });
    const subRemoved = sample(15, 15);
    const subKept = sample(35, 15);
    sel.clear();
    return { replaceInside, replaceOutside, addKept, addNew, subRemoved, subKept };
  });
  const expected = { replaceInside: 255, replaceOutside: 0, addKept: 255, addNew: 255, subRemoved: 0, subKept: 255 };
  if (JSON.stringify(result) !== JSON.stringify(expected)) {
    throw new Error(`selection mask mismatch: ${JSON.stringify(result)}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('selection tool exposes replace/add/subtract controls in phone layout', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
  });
  const result = await page.evaluate(async () => {
    document.querySelector('[data-ui="quickpill"] button[title*="Rectangle select" i]')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const bar = document.querySelector('.tp-selbar');
    const rect = bar?.getBoundingClientRect();
    return {
      display: bar ? getComputedStyle(bar).display : 'missing',
      modes: [...document.querySelectorAll('.tp-selmode-btn')].map((b) => b.getAttribute('aria-label')),
      left: rect?.left,
      right: rect?.right,
      viewport: window.innerWidth,
      overflowing: bar ? bar.scrollWidth > bar.clientWidth : true,
    };
  });
  if (result.display === 'missing' || result.display === 'none') {
    throw new Error(`selection bar not contextually visible: ${JSON.stringify(result)}`);
  }
  if (result.modes.length !== 3 || !result.modes.some((x) => x.includes('Subtract'))) {
    throw new Error(`selection mode controls missing: ${JSON.stringify(result)}`);
  }
  if (result.overflowing || result.left < 0 || result.right > result.viewport) {
    throw new Error(`selection bar overflows phone viewport: ${JSON.stringify(result)}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('marquee shift and alt modifiers add and subtract interactively', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
    document.querySelector('[data-ui="quickpill"] button[title*="Rectangle select" i]')?.click();
  });
  await page.waitForTimeout(80);
  const sample = (x, y) => page.evaluate(([px, py]) => {
    const doc = window.__tpaint.getDoc();
    return doc.selection.readMask()[(py * doc.width + px) * 4];
  }, [x, y]);
  const drag = async (x0, y0, x1, y1) => {
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(80);
  };

  await drag(100, 400, 150, 450);
  if (await sample(120, 420) !== 255) throw new Error('replace marquee did not select');
  await page.keyboard.down('Shift');
  await drag(140, 400, 180, 450);
  await page.keyboard.up('Shift');
  const added = { kept: await sample(120, 420), added: await sample(170, 420) };
  if (added.kept !== 255 || added.added !== 255) {
    throw new Error(`shift marquee did not add: ${JSON.stringify(added)}`);
  }
  await page.keyboard.down('Alt');
  await drag(100, 400, 150, 450);
  await page.keyboard.up('Alt');
  const subtracted = { removed: await sample(120, 420), kept: await sample(170, 420) };
  if (subtracted.removed !== 0 || subtracted.kept !== 255) {
    throw new Error(`alt marquee did not subtract: ${JSON.stringify(subtracted)}`);
  }
  await page.evaluate(() => window.__tpaint.getDoc().selection.clear());
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('duplicate layer copies raw pixels without opacity or visibility baking', async ({ page, errors }) => {
  await waitReady(page);
  const result = await page.evaluate(() => {
    const tp = window.__tpaint;
    const doc = tp.getDoc();
    const lm = doc.layerManager;
    const layer = lm.activeLayer;
    doc.undoManager.writePatch(layer, { x: 0, y: 0, w: 1, h: 1 }, new Uint8Array([128, 0, 0, 128]));
    lm.setLayerProps(layer.id, { opacity: 0.5, visible: false }, { recordUndo: false });
    const copy = lm.duplicateLayer(layer.id, { recordUndo: false });
    const gl = tp.renderer.gl;
    const rt = tp.renderer.renderTarget.getRenderTarget(copy.texture);
    const glt = tp.renderer.renderTarget.getGpuRenderTarget(rt);
    const px = new Uint8Array(4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, glt.resolveTargetFramebuffer);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { alpha: px[3], red: px[0], copyVisible: copy.visible, copyOpacity: copy.opacity };
  });
  if (result.alpha !== 128 || result.red !== 128) {
    throw new Error(`duplicate baked visibility/opacity into pixels: ${JSON.stringify(result)}`);
  }
  if (result.copyVisible !== false || result.copyOpacity !== 0.5) {
    throw new Error(`duplicate did not preserve layer meta: ${JSON.stringify(result)}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('layers and artworks can be renamed inline', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
  });

  const layerResult = await page.evaluate(async () => {
    document.querySelector('[data-ui="quickpill"] button[title="Layers"]')?.click();
    await new Promise((r) => setTimeout(r, 120));
    document.querySelector('.tp-layer-rename')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const input = document.querySelector('.tp-layer-rename-input');
    if (!input) return { fail: 'layer rename input missing' };
    input.value = 'Hero inks';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    return {
      name: window.__tpaint.getDoc().layerManager.activeLayer.name,
      dom: [...document.querySelectorAll('.tp-layer-name')].map((x) => x.textContent),
    };
  });
  if (layerResult.fail) throw new Error(layerResult.fail);
  if (layerResult.name !== 'Hero inks' || !layerResult.dom.includes('Hero inks')) {
    throw new Error(`layer rename failed: ${JSON.stringify(layerResult)}`);
  }

  const artResult = await page.evaluate(async () => {
    document.querySelector('.tp-sheet-head button[title="Close"]')?.click();
    document.querySelector('.tp-pill button[title="Gallery"]')?.click();
    for (let i = 0; i < 20 && !document.querySelector('.tp-art-card'); i++) {
      await new Promise((r) => setTimeout(r, 100));
    }
    const card = document.querySelector('.tp-art-card');
    if (!card) return { fail: 'artwork card missing' };
    card.querySelector('button[title="Rename artwork"]')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const input = document.querySelector('.tp-art-rename');
    if (!input) return { fail: 'artwork rename input missing' };
    input.value = 'Renamed artwork';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const names = [...document.querySelectorAll('.tp-art-meta div:first-child')].map((x) => x.textContent);
      if (names.includes('Renamed artwork')) return { names };
    }
    return { fail: 'artwork rename did not render', names: [...document.querySelectorAll('.tp-art-meta div:first-child')].map((x) => x.textContent) };
  });
  if (artResult.fail) throw new Error(`${artResult.fail}: ${JSON.stringify(artResult)}`);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('color picker accepts hex, exposes HSL sliders, and syncs external colors', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
  });
  const result = await page.evaluate(async () => {
    document.querySelector('[data-ui="quickpill"] button[title*="Color picker" i]')?.click();
    await new Promise((r) => setTimeout(r, 120));
    const hex = document.querySelector('.tp-hex-input');
    const channels = document.querySelectorAll('.tp-color-channel').length;
    if (!hex) return { fail: 'hex input missing', channels };
    hex.value = '#00ff00';
    hex.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 40));
    const afterHex = hex.value;
    window.__tpaint.setColor('#112233');
    await new Promise((r) => setTimeout(r, 40));
    return { afterHex, syncedHex: hex.value, channels };
  });
  if (result.fail) throw new Error(result.fail);
  if (result.channels !== 3) throw new Error(`expected 3 HSL sliders: ${JSON.stringify(result)}`);
  if (result.afterHex !== '#00ff00') throw new Error(`hex input did not apply: ${JSON.stringify(result)}`);
  if (result.syncedHex !== '#112233') throw new Error(`open picker did not sync external color: ${JSON.stringify(result)}`);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('tablet shortcut band taps and slider drags are consumed before painting', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
  });
  const setup = await page.evaluate(async () => {
    const tp = window.__tpaint;
    const mapper = await import('/src/input/tabletMapper.js');
    const shortcuts = await import('/src/input/tabletShortcuts.js');
    const cfg = {
      ...tp.store.get('tablet'),
      enabled: true,
      mouseTestMode: true,
      shortcutsEnabled: true,
      widthMm: 320,
      heightMm: 200,
      rotationDeg: 90,
      mode: 'fit-height',
      alignX: 0,
      alignY: 0.5,
      shortcutBand: 'auto',
      shortcutZones: [
        { tap: 'size-up', slider: 'brush-size' },
        { tap: 'redo', slider: 'brush-opacity' },
        { tap: 'fit-screen', slider: 'color-saturation' },
      ],
    };
    tp.store.set('tablet', cfg);
    const t = mapper.computeTabletTransform({
      widthMm: cfg.widthMm,
      heightMm: cfg.heightMm,
      screenW: window.innerWidth,
      screenH: window.innerHeight,
      screenWidthMm: 0,
      screenHeightMm: 0,
      mode: cfg.mode,
      alignX: cfg.alignX,
      alignY: cfg.alignY,
      rotationDeg: cfg.rotationDeg,
    });
    const band = shortcuts.chooseShortcutBand(cfg, t);
    if (!band) return { fail: 'no shortcut band detected' };
    const point = (u, v) => {
      const raw = mapper.unrotateInputNormalized(cfg.rotationDeg, u, v);
      return { x: raw.x * window.innerWidth, y: raw.y * window.innerHeight };
    };
    const u = (band.u0 + band.u1) / 2;
    return {
      side: band.side,
      start: point(u, 1 / 6), // centre of zone 0 along a left/right band
      end: point(u, 0.8),
    };
  });
  if (setup.fail) throw new Error(setup.fail);
  if (setup.side !== 'right') throw new Error(`expected auto right band, got ${setup.side}`);

  const sizeText = () => page.evaluate(() => document.querySelector('.tp-vslider.size .tp-vslider-val')?.textContent || '');
  const before = parseInt(await sizeText(), 10);
  await page.mouse.move(setup.start.x, setup.start.y);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(100);
  const afterTap = parseInt(await sizeText(), 10);
  if (!(afterTap > before)) throw new Error(`shortcut tap did not increase size: ${before} -> ${afterTap}`);

  await page.mouse.move(setup.start.x, setup.start.y);
  await page.mouse.down();
  await page.mouse.move(setup.end.x, setup.end.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(120);
  const result = await page.evaluate(() => {
    const tp = window.__tpaint;
    const doc = tp.getDoc();
    const layer = doc.layerManager.activeLayer;
    const px = doc.undoManager.readFullLayer(layer);
    // Layers start paper-white: "painted" means differs from the white ground.
    let painted = 0;
    for (let i = 0; i < px.length; i += 4) {
      if (!(px[i] === 255 && px[i + 1] === 255 && px[i + 2] === 255) && px[i + 3] > 0) painted++;
    }
    return {
      painted,
      sizeText: document.querySelector('.tp-vslider.size .tp-vslider-val')?.textContent || '',
    };
  });
  if (result.painted !== 0) throw new Error(`shortcut-band input painted ${result.painted} pixels`);
  const afterDrag = parseInt(result.sizeText, 10);
  if (!(afterDrag > before)) throw new Error(`shortcut slider did not change size: ${before} -> ${afterDrag}`);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('tablet panel exposes presets, unit conversion, rotation, and shortcut configuration', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
  });
  const result = await page.evaluate(async () => {
    document.querySelector('[data-ui="quickpill"] button[title="Settings"]')?.click();
    await new Promise((r) => setTimeout(r, 120));
    [...document.querySelectorAll('.tp-tab')].find((b) => b.textContent === 'Tablet')?.click();
    await new Promise((r) => setTimeout(r, 120));
    const preset = [...document.querySelectorAll('.tp-sheet select')].find((s) => [...s.options].some((o) => o.textContent.includes('Wacom')));
    const rowControl = (label) => [...document.querySelectorAll('.tp-sheet[data-sheet="settings"] .tp-row')]
      .find((r) => r.textContent.startsWith(label));
    const widthMmBefore = rowControl('Width')?.querySelector('input')?.value;
    [...rowControl('Units')?.querySelectorAll('.tp-seg-btn') || []].find((b) => b.textContent === 'inches')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const widthInches = rowControl('Width')?.querySelector('input')?.value;
    [...rowControl('Units')?.querySelectorAll('.tp-seg-btn') || []].find((b) => b.textContent === 'mm')?.click();
    await new Promise((r) => setTimeout(r, 80));
    const widthMmAfter = rowControl('Width')?.querySelector('input')?.value;
    const text = document.querySelector('.tp-sheet[data-sheet="settings"]')?.textContent || '';
    return {
      presetCount: preset ? preset.options.length : 0,
      hasMiniMap: !!document.querySelector('.tp-tablet-diagram'),
      hasUnits: [...document.querySelectorAll('.tp-seg-btn')].some((b) => b.textContent === 'inches'),
      hasRotation: [...document.querySelectorAll('.tp-seg-btn')].some((b) => b.textContent === '270°'),
      hasShortcutControls: text.includes('Shortcut band') && text.includes('Drag slider'),
      widthMmBefore,
      widthInches,
      widthMmAfter,
    };
  });
  if (result.presetCount !== 17) throw new Error(`expected custom + 16 tablet presets: ${JSON.stringify(result)}`);
  if (!result.hasMiniMap || !result.hasUnits || !result.hasRotation || !result.hasShortcutControls) {
    throw new Error(`tablet panel incomplete: ${JSON.stringify(result)}`);
  }
  const inches = Number(result.widthInches);
  if (!(inches > 5.9 && inches < 6.1) || result.widthMmBefore !== result.widthMmAfter) {
    throw new Error(`tablet unit conversion failed: ${JSON.stringify(result)}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});


test('brush presets avoid nested buttons and expose keyboard/ARIA activation', async ({ page, errors }) => {
  await waitReady(page);
  const result = await page.evaluate(async () => {
    await window.__tpaint.saveNow();
    document.querySelector('.tp-pill button[title="Gallery"]')?.click();
    for (let i = 0; i < 20 && !document.querySelector('.tp-art-card'); i++) {
      await new Promise((r) => setTimeout(r, 80));
    }
    const galleryRole = document.querySelector('.tp-art-card')?.getAttribute('role') || 'missing';
    const galleryAction = document.querySelector('.tp-art-card .tp-art-actions button');
    galleryAction?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const galleryStillOpen = !!document.querySelector('.tp-gallery.open');
    document.querySelector('.tp-gallery.open .tp-icon-btn[title="Close gallery"]')?.click();
    document.querySelector('[data-ui="quickpill"] button[title*="Brush" i]')?.click();
    await new Promise((r) => setTimeout(r, 140));
    const second = document.querySelectorAll('.tp-brush-cell')[1];
    if (!second) return { fail: 'brush preset cell missing' };
    const beforeActive = window.__tpaint.store.get('settings').activeBrushId;
    second.querySelector('button')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    const pinDidNotActivate = window.__tpaint.store.get('settings').activeBrushId === beforeActive;
    second.focus();
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await new Promise((r) => setTimeout(r, 80));
    return {
      cellTag: second.tagName,
      nestedBrushButtons: [...document.querySelectorAll('.tp-brush-cell')]
        .filter((c) => c.tagName === 'BUTTON' && c.querySelector('button')).length,
      nestedGalleryButtons: [...document.querySelectorAll('.tp-art-card')]
        .filter((c) => c.tagName === 'BUTTON' && c.querySelector('button')).length,
      pressedCount: document.querySelectorAll('.tp-brush-cell[aria-pressed="true"]').length,
      selectedTab: document.querySelectorAll('.tp-tab[aria-selected="true"]').length,
      beforeActive,
      afterActive: window.__tpaint.store.get('settings').activeBrushId,
      pinDidNotActivate,
      galleryStillOpen,
      galleryRole,
    };
  });
  if (result.fail) throw new Error(result.fail);
  if (result.cellTag === 'BUTTON' || result.nestedBrushButtons !== 0 || result.nestedGalleryButtons !== 0) {
    throw new Error(`invalid nested button structure: ${JSON.stringify(result)}`);
  }
  if (result.pressedCount !== 1 || result.selectedTab !== 1 || result.galleryRole !== 'button'
    || result.beforeActive === result.afterActive || !result.pinDidNotActivate || !result.galleryStillOpen) {
    throw new Error(`ARIA activation state incorrect: ${JSON.stringify(result)}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('layer thumbnails are regenerated through a 44px GPU readback', async ({ page, errors }) => {
  await waitReady(page);
  await page.evaluate(() => {
    document.querySelector('.tp-gallery.open')?.classList.remove('open');
    const gl = window.__tpaint.renderer.gl;
    window.__thumbReads = [];
    const orig = gl.readPixels.bind(gl);
    gl.readPixels = (x, y, w, h, format, type, pixels) => {
      window.__thumbReads.push([w, h]);
      return orig(x, y, w, h, format, type, pixels);
    };
  });
  await page.mouse.move(140, 420);
  await page.mouse.down();
  await page.mouse.move(245, 430, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1150);
  const result = await page.evaluate(async () => {
    document.querySelector('[data-ui="quickpill"] button[title="Layers"]')?.click();
    await new Promise((r) => setTimeout(r, 160));
    const canvas = document.querySelector('.tp-layer-thumb');
    let painted = 0;
    if (canvas) {
      const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) if (data[i] > 0) painted++;
    }
    return {
      reads: window.__thumbReads,
      thumbSize: canvas ? [canvas.width, canvas.height] : null,
      painted,
    };
  });
  if (!result.reads.some(([w, h]) => w === 44 && h === 44)) {
    throw new Error(`no 44x44 thumbnail readback observed: ${JSON.stringify(result.reads.slice(-12))}`);
  }
  if (!result.thumbSize || result.thumbSize[0] !== 44 || result.thumbSize[1] !== 44 || result.painted <= 0) {
    throw new Error(`layer thumbnail did not repaint: ${JSON.stringify({ ...result, reads: result.reads.length })}`);
  }
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});

test('webgl context loss pauses input and restores the last autosave', async ({ page, errors }) => {
  await waitReady(page);
  const setup = await page.evaluate(async () => {
    const tp = window.__tpaint;
    const doc = tp.getDoc();
    const layer = doc.layerManager.activeLayer;
    const size = 24;
    const pixels = new Uint8Array(size * size * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 255;
      pixels[i + 3] = 255;
    }
    const x = Math.floor(doc.width / 2 - size / 2);
    const y = Math.floor(doc.height / 2 - size / 2);
    doc.undoManager.writePatch(layer, { x, y, w: size, h: size }, pixels);
    layer.dirtySinceSave = true;
    await tp.saveNow();
    const before = tp.probePaintedPixels();
    const ext = tp.renderer.gl.getExtension('WEBGL_lose_context');
    if (!ext) return { supported: false, before };
    window.__tpLoseContext = ext;
    ext.loseContext();
    return { supported: true, before };
  });
  if (!setup.supported) return;
  if (setup.before <= 0) throw new Error(`painted fixture missing before context loss: ${JSON.stringify(setup)}`);
  await page.waitForFunction(() => {
    const banner = document.querySelector('.tp-context-banner');
    return banner && !banner.hidden && window.__tpaint.inputEnabled() === false;
  }, null, { timeout: 3000 });
  await page.evaluate(() => window.__tpLoseContext.restoreContext());
  await page.waitForFunction(() => {
    const btn = document.querySelector('.tp-context-banner button');
    return btn && !btn.disabled;
  }, null, { timeout: 3000 });
  await page.click('.tp-context-banner button');
  await page.waitForFunction(() => {
    const banner = document.querySelector('.tp-context-banner');
    return banner?.hidden && window.__tpaint.inputEnabled() === true;
  }, null, { timeout: 8000 });
  const after = await page.evaluate(() => window.__tpaint.probePaintedPixels());
  if (after < setup.before) throw new Error(`autosave restore lost pixels: before=${setup.before} after=${after}`);
  const fatal = errors.filter((e) => !e.includes('favicon'));
  expect(fatal).toEqual([]);
});


test('gallery fast-reopen of current artwork never erases pixels (race regression)', async ({ page, errors }) => {
  await waitReady(page);
  // close the boot gallery
  await page.evaluate(() => document.querySelector('.tp-gallery.open')?.classList.remove('open'));
  // paint a stroke
  await page.evaluate(() => new Promise((res) => {
    const canvas = document.querySelector('canvas');
    const r = canvas.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const opts = { bubbles: true, pointerType: 'mouse', button: 0, pressure: 0.5, isPrimary: true, pointerId: 1 };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...opts, clientX: cx - 100, clientY: cy }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: cx + 100, clientY: cy, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...opts, clientX: cx + 100, clientY: cy }));
    setTimeout(res, 250);
  }));
  const painted = await page.evaluate(() => window.__tpaint.probePaintedPixels());
  expect(painted).toBeGreaterThan(100);
  // Flush once so the artwork EXISTS in the gallery index, then paint a
  // second stroke so a fresh autosave is still pending at click time —
  // the exact user-reported race, but deterministic.
  await page.evaluate(() => window.__tpaint.saveNow());
  await page.waitForTimeout(500);
  await page.evaluate(() => new Promise((res) => {
    const canvas = document.querySelector('canvas');
    const r = canvas.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2 - 80;
    const opts = { bubbles: true, pointerType: 'mouse', button: 0, pressure: 0.5, isPrimary: true, pointerId: 1 };
    canvas.dispatchEvent(new PointerEvent('pointerdown', { ...opts, clientX: cx - 100, clientY: cy }));
    canvas.dispatchEvent(new PointerEvent('pointermove', { ...opts, clientX: cx + 100, clientY: cy, buttons: 1 }));
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...opts, clientX: cx + 100, clientY: cy }));
    setTimeout(res, 250);
  }));
  const paintedMore = await page.evaluate(() => window.__tpaint.probePaintedPixels());
  expect(paintedMore).toBeGreaterThan(painted);
  await page.evaluate(() => { document.querySelector('.tp-btn--gallery')?.click(); });
  await page.waitForTimeout(500);
  const cardCount = await page.evaluate(() => document.querySelectorAll('.tp-gallery [role="button"]').length);
  expect(cardCount).toBeGreaterThanOrEqual(1);
  await page.evaluate(() => { document.querySelectorAll('.tp-gallery [role="button"]')[0]?.click(); });
  await page.waitForTimeout(700);
  const after = await page.evaluate(() => window.__tpaint.probePaintedPixels());
  expect(after).toBeGreaterThanOrEqual(paintedMore);
});

run();
