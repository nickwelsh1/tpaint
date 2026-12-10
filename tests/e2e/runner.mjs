// Minimal e2e runner driving the Playwright library API directly.
// @playwright/test's runner hangs on Node 26's module.register deprecation,
// so tests are plain async functions executed sequentially here.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';

async function ensureServer() {
  try {
    const res = await fetch('http://localhost:5199/');
    if (res.ok) return null;
  } catch {}
  const child = spawn('pnpm', ['dev', '--port', '5199', '--strictPort'], { shell: true, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const res = await fetch('http://localhost:5199/');
      if (res.ok) return child;
    } catch {}
  }
  throw new Error('dev server did not start');
}

const tests = [];
export function test(name, fn) { tests.push({ name, fn }); }
export function expect(actual) {
  return {
    toBe: (exp) => { if (actual !== exp) throw new Error(`expected ${JSON.stringify(exp)}, got ${JSON.stringify(actual)}`); },
    toBeGreaterThan: (exp) => { if (!(actual > exp)) throw new Error(`expected ${actual} > ${exp}`); },
    toBeLessThanOrEqual: (exp) => { if (!(actual <= exp)) throw new Error(`expected ${actual} <= ${exp}`); },
    toBeGreaterThanOrEqual: (exp) => { if (!(actual >= exp)) throw new Error(`expected ${actual} >= ${exp}`); },
    toEqual: (exp) => { if (JSON.stringify(actual) !== JSON.stringify(exp)) throw new Error(`expected ${JSON.stringify(exp)}, got ${JSON.stringify(actual)}`); },
    toBeTruthy: () => { if (!actual) throw new Error(`expected truthy, got ${JSON.stringify(actual)}`); },
  };
}

export async function run() {
  const server = await ensureServer();
  const browser = await chromium.launch({ channel: 'chrome', headless: false });
  let passed = 0, failed = 0;
  for (const { name, fn } of tests) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, baseURL: 'http://localhost:5199' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
    page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
    try {
      await fn({ page, errors, expect });
      passed++;
      console.log(`PASS ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n  ${(e.stack || e.message).split('\n').slice(0, 4).join('\n  ')}`);
      if (errors.length) console.log('  page errors: ' + errors.slice(0, 3).join(' | '));
    }
    await context.close();
  }
  await browser.close();
  server?.kill();
  console.log(`\n${passed} passed, ${failed} failed, ${tests.length} total`);
  process.exit(failed ? 1 : 0);
}
