// Real-input repro at 1100px: paint low, click pinned brushes with real mouse,
// compare screenshots. Also watch camera state after each click.
import { chromium } from '@playwright/test';

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto('http://localhost:5199/');
await page.waitForFunction(() => window.__tpaint?.ready === true, null, { timeout: 15000 });
await page.evaluate(() => {
  const g = document.querySelector('.tp-gallery.open');
  if (g) { g.classList.remove('open'); g.style.display = 'none'; }
});
await page.waitForTimeout(300);

// paint a distinctive mark low on the canvas with real mouse input
await page.mouse.move(300, 550);
await page.mouse.down();
await page.mouse.move(450, 550, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(300);
await page.mouse.move(30, 400); // park cursor away
await page.waitForTimeout(150);

const shotBefore = await page.screenshot({ clip: { x: 150, y: 380, width: 600, height: 270 } });
console.log('camera before:', JSON.stringify(await page.evaluate(() => window.__tpaint.cameraState())));

// real click on the pinned Eraser button
const pos = await page.evaluate(() => {
  const strip = document.querySelector('[data-ui="pinned"]');
  if (!strip || getComputedStyle(strip).display === 'none') return null;
  const eraser = [...strip.querySelectorAll('button')].find((b) => b.title === 'Eraser');
  const r = eraser.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
console.log('pinned eraser at:', JSON.stringify(pos));
if (!pos) {
  console.log('PINNED STRIP NOT VISIBLE at 1100px');
} else {
  await page.mouse.click(pos.x, pos.y);
  await page.waitForTimeout(350);
  console.log('camera after eraser click:', JSON.stringify(await page.evaluate(() => window.__tpaint.cameraState())));
  const shotAfter = await page.screenshot({ clip: { x: 150, y: 380, width: 600, height: 270 } });
  console.log('canvas visuals changed by eraser click:', Buffer.compare(shotBefore, shotAfter) !== 0);

  // click pencil pinned brush
  const pos2 = await page.evaluate(() => {
    const strip = document.querySelector('[data-ui="pinned"]');
    const b = [...strip.querySelectorAll('button')].find((x) => x.title === 'Pencil');
    const r = b.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await page.mouse.click(pos2.x, pos2.y);
  await page.waitForTimeout(350);
  console.log('camera after pencil click:', JSON.stringify(await page.evaluate(() => window.__tpaint.cameraState())));
  const shotAfter2 = await page.screenshot({ clip: { x: 150, y: 380, width: 600, height: 270 } });
  console.log('canvas visuals changed by pencil click:', Buffer.compare(shotAfter, shotAfter2) !== 0);
}
await browser.close();
