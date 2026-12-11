// Procedural brush tip + paper grain textures. Everything is generated with
// OffscreenCanvas/Canvas2D at startup — zero network assets, tiny GPU upload.
import { Texture } from 'pixi.js';

// 256 (not 128): brush sizes scale to ~1024px on large screens, and 8x
// linear upscale of hard-edged tips reads as pixel mud. 4x at worst now.
const TIP_SIZE = 256;
const GRAIN_SIZE = 256;

function makeCanvas(size) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size, size);
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function radialTip(ctx, size, hardness) {
  // Alpha ramp: hard edge for hardness=1, fully soft for hardness=0.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half + 0.5) / half;
      const dy = (y - half + 0.5) / half;
      const d = Math.sqrt(dx * dx + dy * dy);
      // smoothstep edge controlled by hardness; hardness 1 -> step at rim
      const edge0 = Math.min(0.999, hardness * 0.999);
      let a;
      if (d <= edge0) a = 1;
      else if (d >= 1) a = 0;
      else {
        const t = (d - edge0) / (1 - edge0);
        a = 1 - t * t * (3 - 2 * t);
      }
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function softAirbrushTip(ctx, size) {
  // True Gaussian-like airbrush mist bell curve: dense in the very center,
  // feathered exponentially to zero at the edge with no hard halo rim.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half + 0.5) / half;
      const dy = (y - half + 0.5) / half;
      const d = Math.sqrt(dx * dx + dy * dy);
      let a = 0;
      if (d < 1) {
        const gauss = Math.exp(-4.8 * d * d);
        const edgeFade = 1 - d * d;
        a = gauss * edgeFade;
      }
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function blockTip(ctx, size) {
  // Rounded-square block: flat center, slight edge falloff — Heavypaint-ish.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - half + 0.5) / half;
      const dy = Math.abs(y - half + 0.5) / half;
      const d = Math.max(dx, dy); // square metric
      let a;
      if (d <= 0.72) a = 1;
      else if (d >= 0.98) a = 0;
      else {
        const t = (d - 0.72) / 0.26;
        a = 1 - t * t * (3 - 2 * t);
      }
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function chiselTip(ctx, size) {
  // Diagonal flat nib: bright along one diagonal band.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x - half + 0.5) / half;
      const ny = (y - half + 0.5) / half;
      // Rotate 45deg: nib is a band along the anti-diagonal.
      const u = (nx + ny) / Math.SQRT2;
      const v = (ny - nx) / Math.SQRT2;
      const du = Math.abs(u);
      const dv = Math.abs(v);
      let a = 1;
      // Narrow in u, long in v with clipped ends.
      if (du > 0.42 || dv > 0.95) a = 0;
      else {
        const tu = du / 0.42;
        const tv = dv / 0.95;
        const falloff = Math.max(tu * tu, tv * tv * tv * tv);
        a = 1 - falloff * 0.4;
      }
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function pencilTip(ctx, size, rng) {
  // Gritty graphite core: soft circular falloff modulated by fine grain
  // so strokes read as dry pencil at every brush size.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half + 0.5) / half;
      const dy = (y - half + 0.5) / half;
      // Slightly oval graphite nib
      const d = Math.sqrt(dx * dx * 0.9 + dy * dy * 1.15);
      let a = 0;
      if (d < 1) {
        const core = 1 - d * d;
        const grit = 0.45 + 0.55 * rng();
        // Grit bites harder near the outer rim, leaving a firmer graphite core
        const edgeMix = Math.min(1, d * 1.15);
        a = core * (1 - edgeMix + edgeMix * grit);
        // Micro-speckle cutouts near the rim
        if (d > 0.55 && rng() < (d - 0.55) * 1.1) a *= 0.25;
      }
      const i = (y * size + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 255;
      data[i + 3] = Math.round(Math.max(0, Math.min(1, a)) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

function sprayTip(ctx, size, rng) {
  // Dense stochastic pastel/chalk speckle inside a soft circular envelope.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size / 2;
  const dots = 900;
  for (let n = 0; n < dots; n++) {
    const ang = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * half * 0.94;
    const x = Math.round(half + Math.cos(ang) * rad);
    const y = Math.round(half + Math.sin(ang) * rad);
    const r = 1.4 + rng() * 3.0;
    const falloff = 1 - (rad / half) * 0.45;
    for (let yy = Math.max(0, y - 3); yy < Math.min(size, y + 4); yy++) {
      for (let xx = Math.max(0, x - 3); xx < Math.min(size, x + 4); xx++) {
        const d = Math.hypot(xx - x, yy - y);
        if (d > r) continue;
        const i = (yy * size + xx) * 4;
        data[i] = data[i + 1] = data[i + 2] = 255;
        data[i + 3] = Math.min(255, data[i + 3] + Math.round((1 - d / r) * 190 * falloff));
      }
    }
  }
  ctx.putImageData(img, 0, 0);
}

function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function grainTexture(ctx, size, kind) {
  // Tileable noise: value noise at two octaves, mirrored wrap for seamlessness.
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const rng = mulberry(kind === 'paper' ? 7 : kind === 'canvas' ? 23 : kind === 'impasto' ? 51 : 99);
  const grid = 16;
  const vals = new Float32Array((grid + 1) * (grid + 1));
  for (let i = 0; i < vals.length; i++) vals[i] = rng();
  const sample = (fx, fy) => {
    const gx = Math.floor(fx) % grid;
    const gy = Math.floor(fy) % grid;
    const tx = fx - Math.floor(fx);
    const ty = fy - Math.floor(fy);
    const g2x = (gx + 1) % grid;
    const g2y = (gy + 1) % grid;
    const v00 = vals[gy * (grid + 1) + gx];
    const v10 = vals[gy * (grid + 1) + g2x];
    const v01 = vals[g2y * (grid + 1) + gx];
    const v11 = vals[g2y * (grid + 1) + g2x];
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    const a = v00 + (v10 - v00) * sx;
    const b = v01 + (v11 - v01) * sx;
    return a + (b - a) * sy;
  };
  const freqBase = kind === 'impasto' ? 3 : kind === 'canvas' ? 5 : 7;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let v;
      if (kind === 'paper') {
        // Fine-tooth drawing paper: crisp pixel grain + subtle paper fiber bumps
        const fine = rng();
        const med = sample((x / size) * grid * 6, (y / size) * grid * 6);
        const coarse = sample((x / size) * grid * 2, (y / size) * grid * 2);
        v = fine * 0.55 + med * 0.3 + coarse * 0.15;
      } else if (kind === 'noise') {
        v = rng(); // pure white noise
      } else if (kind === 'canvas') {
        // Woven canvas: thread crosshatch + fine tooth
        const n = sample((x / size) * grid * freqBase, (y / size) * grid * freqBase);
        const wx = Math.sin((x / size) * Math.PI * 52) * 0.5 + 0.5;
        const wy = Math.sin((y / size) * Math.PI * 52) * 0.5 + 0.5;
        v = n * 0.35 + (wx * 0.5 + wy * 0.5) * 0.35 + rng() * 0.3;
      } else {
        // impasto: painterly oil bristle streaks + thick paint ridges
        const streak = sample((x / size) * grid * 2, (y / size) * grid * 10);
        const body = sample((x / size) * grid * 3, (y / size) * grid * 3);
        v = Math.pow(streak * 0.65 + body * 0.35, 0.8);
      }
      const lum = Math.round(Math.max(0, Math.min(1, v)) * 255);
      const i = (y * size + x) * 4;
      data[i] = lum;
      data[i + 1] = lum;
      data[i + 2] = lum;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/**
 * Build and upload all procedural textures once.
 * Returns { tips: {round,soft,block,chisel,spray}, grains: {paper,canvas,noise,impasto} }.
 */
export function createProceduralTextures() {
  const tips = {};
  const grains = {};

  const mk = (size, draw) => {
    const canvas = makeCanvas(size);
    const ctx = canvas.getContext('2d');
    draw(ctx, size);
    const tex = Texture.from(canvas);
    tex.source.style.addressMode = 'clamp-to-edge';
    tex.source.scaleMode = 'linear';
    return tex;
  };

  tips.round = mk(TIP_SIZE, (c, s) => radialTip(c, s, 0.0));
  tips.soft = mk(TIP_SIZE, (c, s) => softAirbrushTip(c, s));
  tips.pencil = mk(TIP_SIZE, (c, s) => pencilTip(c, s, mulberry(4321)));
  tips.block = mk(TIP_SIZE, (c, s) => blockTip(c, s));
  tips.chisel = mk(TIP_SIZE, (c, s) => chiselTip(c, s));
  tips.spray = mk(TIP_SIZE, (c, s) => sprayTip(c, s, mulberry(1234)));

  for (const kind of ['paper', 'canvas', 'noise', 'impasto']) {
    const tex = mk(GRAIN_SIZE, (c, s) => grainTexture(c, s, kind));
    tex.source.style.addressMode = 'repeat';
    grains[kind] = tex;
  }

  return { tips, grains, tipSize: TIP_SIZE, grainSize: GRAIN_SIZE };
}
