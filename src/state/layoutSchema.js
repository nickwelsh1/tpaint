import { LAYOUT_PRESETS } from './defaults.js';

export const LAYOUT_SCHEMA_VERSION = 1;

const DOCKS = ['bottom-center', 'left', 'right', 'top'];
const EDGES = ['left', 'right'];
const HANDS = ['left', 'right'];

export function validateLayout(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  out.id = typeof input.id === 'string' && input.id ? input.id.slice(0, 48) : 'custom';
  out.name = typeof input.name === 'string' && input.name ? input.name.slice(0, 48) : 'Custom Layout';
  out.builtin = input.builtin === true;
  out.dockPosition = DOCKS.includes(input.dockPosition) ? input.dockPosition : 'bottom-center';
  out.sliderEdge = EDGES.includes(input.sliderEdge) ? input.sliderEdge : 'left';
  out.handedness = HANDS.includes(input.handedness) ? input.handedness : 'right';
  out.scaleFactor = clampNum(input.scaleFactor, 0.75, 1.6, 1.0);
  out.autoFadeSliders = input.autoFadeSliders !== false;
  out.floatingPalettes = input.floatingPalettes === true;
  const vw = input.visibleWidgets && typeof input.visibleWidgets === 'object' ? input.visibleWidgets : {};
  out.visibleWidgets = {
    topPill: vw.topPill !== false,
    quickPill: vw.quickPill !== false,
    edgeSliders: vw.edgeSliders !== false,
    // pinnedBrushes defaults ON: layouts saved before the strip existed lack
    // the key entirely, and hiding quick brush switching on desktop is a
    // worse default than showing it. Explicit false (user toggled it off in
    // layout settings, or the phone-thumb builtin) still hides it.
    pinnedBrushes: vw.pinnedBrushes !== false,
    selectionGridBar: vw.selectionGridBar === true,
    navigator: vw.navigator === true,
  };
  out.pinnedBrushes = Array.isArray(input.pinnedBrushes)
    ? input.pinnedBrushes.filter((x) => typeof x === 'string').slice(0, 8)
    : [];
  out.schemaVersion = LAYOUT_SCHEMA_VERSION;
  return out;
}

function clampNum(v, min, max, dflt) {
  const n = Number(v);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

export function getBuiltinLayout(id) {
  const found = LAYOUT_PRESETS.find((p) => p.id === id);
  return found ? validateLayout({ ...found }) : validateLayout({ ...LAYOUT_PRESETS[0] });
}

export function migrateLayout(input) {
  if (!input || typeof input !== 'object') return null;
  // v1 is the initial schema; future migrations key off schemaVersion here.
  return validateLayout(input);
}

export function pickDeviceDefaultLayout(width) {
  return width < 768 ? 'phone-thumb' : 'desktop-studio';
}
