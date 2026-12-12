// Built-in defaults: brushes, swatches, UI layouts, tablet settings.
// Brush preset shape is the serialisable config consumed by BrushEngine.

export const DEFAULT_BRUSHES = [
  {
    id: 'pencil', name: 'Pencil', icon: 'pencil', builtin: true,
    tip: 'pencil', size: 9, opacity: 0.65, spacing: 0.1, hardness: 0.45,
    pressureSize: 0.6, pressureOpacity: 0.55, smoothing: 0.25,
    tiltElongation: 2.2, azimuthRotate: true,
    grain: 'paper', grainDepth: 0.6, grainScale: 0.55,
    jitterH: 0, jitterS: 0.02, jitterV: 0.06, bristles: 0, velocityFan: 0,
    blendMode: 'normal',
  },
  {
    id: 'ink', name: 'Ink Pen', icon: 'ink-pen', builtin: true,
    tip: 'round', size: 5, opacity: 1.0, spacing: 0.08, hardness: 0.98,
    pressureSize: 1.0, pressureOpacity: 0.15, smoothing: 0.5,
    tiltElongation: 0, azimuthRotate: false,
    grain: 'none', grainDepth: 0, grainScale: 1.0,
    jitterH: 0, jitterS: 0, jitterV: 0, bristles: 0, velocityFan: 0,
    blendMode: 'normal',
  },
  {
    id: 'chisel', name: 'Chisel Marker', icon: 'chisel-brush', builtin: true,
    tip: 'chisel', size: 26, opacity: 0.88, spacing: 0.08, hardness: 0.92,
    pressureSize: 0.25, pressureOpacity: 0.3, smoothing: 0.3,
    tiltElongation: 1.6, azimuthRotate: true,
    grain: 'none', grainDepth: 0, grainScale: 1.0,
    jitterH: 0, jitterS: 0, jitterV: 0, bristles: 0, velocityFan: 0,
    blendMode: 'normal',
  },
  {
    id: 'block-oil', name: 'Blocky Oil', icon: 'brush-broad', builtin: true,
    tip: 'block', size: 36, opacity: 0.95, spacing: 0.08, hardness: 0.88,
    pressureSize: 0.9, pressureOpacity: 0.4, smoothing: 0.2,
    tiltElongation: 1.4, azimuthRotate: true,
    grain: 'impasto', grainDepth: 0.55, grainScale: 1.4,
    jitterH: 0.02, jitterS: 0.08, jitterV: 0.12, bristles: 0, velocityFan: 0.6,
    blendMode: 'normal',
  },
  {
    id: 'impasto', name: 'Impasto', icon: 'stack', builtin: true,
    tip: 'block', size: 30, opacity: 1.0, spacing: 0.09, hardness: 0.85, squash: 0.35,
    pressureSize: 0.7, pressureOpacity: 0.2, smoothing: 0.15,
    tiltElongation: 1.2, azimuthRotate: true,
    grain: 'impasto', grainDepth: 0.9, grainScale: 1.6,
    jitterH: 0.01, jitterS: 0.04, jitterV: 0.08, bristles: 0, velocityFan: 0.4, smear: 0.3,
    blendMode: 'normal',
  },
  {
    id: 'airbrush', name: 'Airbrush', icon: 'airbrush', builtin: true,
    tip: 'soft', size: 68, opacity: 0.07, spacing: 0.1, hardness: 0.0,
    pressureSize: 0.35, pressureOpacity: 0.85, smoothing: 0.35,
    tiltElongation: 0, azimuthRotate: false,
    grain: 'noise', grainDepth: 0.22, grainScale: 0.5,
    jitterH: 0, jitterS: 0, jitterV: 0.02, bristles: 0, velocityFan: 0,
    blendMode: 'normal',
  },
  {
    id: 'watercolor', name: 'Watercolor', icon: 'drop', builtin: true,
    tip: 'soft', size: 42, opacity: 0.16, spacing: 0.06, hardness: 0.0,
    pressureSize: 0.55, pressureOpacity: 0.8, smoothing: 0.4,
    tiltElongation: 0, azimuthRotate: false,
    grain: 'paper', grainDepth: 0.5, grainScale: 0.8,
    jitterH: 0, jitterS: 0.02, jitterV: 0.05, bristles: 0, velocityFan: 0,
    blendMode: 'normal',
  },
  {
    id: 'eraser-soft', name: 'Eraser', icon: 'eraser', builtin: true,
    tip: 'soft', size: 30, opacity: 1.0, spacing: 0.08, hardness: 0.35,
    pressureSize: 0.6, pressureOpacity: 0.4, smoothing: 0.3,
    tiltElongation: 0, azimuthRotate: false,
    grain: 'none', grainDepth: 0, grainScale: 1.0,
    jitterH: 0, jitterS: 0, jitterV: 0, bristles: 0, velocityFan: 0,
    blendMode: 'erase',
  },
];

export const DEFAULT_SWATCHES = [
  '#101418', '#ffffff', '#e63946', '#f4a261', '#e9c46a', '#2a9d8f',
  '#457b9d', '#8338ec', '#ff70a6', '#70d6ff', '#8d99ae', '#6b4f2a',
];

export const DEFAULT_COLOR = '#e63946';

export const PINNED_DEFAULT = ['block-oil', 'pencil', 'chisel', 'ink', 'watercolor', 'airbrush', 'impasto', 'eraser-soft'];

export const LAYOUT_PRESETS = [
  {
    id: 'phone-thumb', name: 'Phone Thumb Mode', builtin: true,
    dockPosition: 'bottom-center', sliderEdge: 'left', handedness: 'right',
    scaleFactor: 1.0, autoFadeSliders: true, floatingPalettes: false,
    visibleWidgets: { topPill: true, quickPill: true, edgeSliders: true, pinnedBrushes: true, selectionGridBar: false, navigator: false },
    pinnedBrushes: PINNED_DEFAULT,
  },
  {
    id: 'tablet-lefty', name: 'Tablet Left-Handed', builtin: true,
    dockPosition: 'left', sliderEdge: 'right', handedness: 'left',
    scaleFactor: 1.05, autoFadeSliders: true, floatingPalettes: false,
    visibleWidgets: { topPill: true, quickPill: true, edgeSliders: true, pinnedBrushes: true, selectionGridBar: true, navigator: false },
    pinnedBrushes: PINNED_DEFAULT,
  },
  {
    id: 'desktop-studio', name: 'Desktop Full Studio', builtin: true,
    dockPosition: 'bottom-center', sliderEdge: 'left', handedness: 'right',
    scaleFactor: 1.0, autoFadeSliders: false, floatingPalettes: true,
    visibleWidgets: { topPill: true, quickPill: true, edgeSliders: true, pinnedBrushes: true, selectionGridBar: true, navigator: true },
    pinnedBrushes: PINNED_DEFAULT,
  },
];

export const DEFAULT_TABLET = {
  enabled: false,
  presetId: 'wacom-one-small',
  widthMm: 152,
  heightMm: 95,
  unit: 'mm', // display unit only; widthMm/heightMm are canonical storage
  rotationDeg: 0, // physical tablet rotation clockwise: 0 | 90 | 180 | 270
  screenDiagonalInches: 15.6,
  mode: 'subarea-fit', // subarea-fit | exact-1to1 | fit-inside | fit-width | fit-height
  alignX: 0.5,
  alignY: 0.5,
  showActiveArea: true,
  constrainUi: false,
  mouseTestMode: false, // treat mouse as stylus for desktop testing
  shortcutsEnabled: false,
  shortcutBand: 'auto', // auto | left | right | top | bottom
  shortcutZones: [
    { tap: 'undo', slider: 'brush-size' },
    { tap: 'redo', slider: 'brush-opacity' },
    { tap: 'fit-screen', slider: 'color-saturation' },
  ],
};

export const DEFAULT_GRID = {
  visible: false,
  snap: false,
  type: 'square', // square | iso | perspective
  spacing: 64,    // canvas px
  color: '#3a4152',
  opacity: 0.5,
  perspective: { vp1x: 0.5, vp1y: 0.45, vp2x: 0.5, vp2y: 0.45, twoPoint: false },
};

export const DEFAULT_SYMMETRY = {
  enabled: false,
  axes: 1,          // 1..16 radial kaleidoscope repetitions
  mirrorH: false,
  mirrorV: false,
  pivotX: 0.5,      // canvas fraction
  pivotY: 0.5,
};

export const DEFAULT_ALCHEMY = {
  enabled: false,
  mode: 'ribbon',   // ribbon | autofill | xshapes | scatter | blind
  ribbonWidth: 22,
  fillMode: 'flat', // flat | gradient
  scatterShape: 'polygon',
  scatterAmount: 5,
  displace: 0,      // 0..1 random displacement of stroke samples
  invert: false,    // strokes alternate fg/bg colors
};

export const DEFAULT_SETTINGS = {
  undoSteps: 10,
  brushSize: 24,
  brushOpacity: 1.0,
  activeBrushId: 'block-oil',
  activeTool: 'brush',  // brush | eraser | line | fill | select-rect | select-lasso | wand | alchemy
  color: DEFAULT_COLOR,
  selectionMode: 'replace', // replace | add | subtract — mobile selection-mode control
  layoutPresetId: null,
  palmRejection: true,
};

export const CANVAS_PRESETS = [
  { id: 'screen', name: 'Device screen', width: 0, height: 0 }, // resolved at runtime
  { id: 'sq1024', name: '1024 × 1024', width: 1024, height: 1024 },
  { id: 'hd1080', name: '1920 × 1080', width: 1920, height: 1080 },
  { id: 'sq720', name: '720 × 720', width: 720, height: 720 },
  { id: 'sq300', name: '300 × 300', width: 300, height: 300 },
  { id: 'sq2048', name: '2048 × 2048', width: 2048, height: 2048 },
  { id: 'a4', name: 'A4 300dpi', width: 2480, height: 3508 },
  { id: 'custom', name: 'Custom…', width: -1, height: -1 },
];

// Brush size ceiling: scales with the viewport so a brush can cover a
// meaningful fraction of the screen for big blocking-in strokes, hard-capped
// at 1024px, never below the historical 128px ceiling on tiny windows.
export function maxBrushSize() {
  const longest = Math.max(window.innerWidth, window.innerHeight);
  return Math.min(1024, Math.max(128, Math.round(longest * 0.5)));
}

export function resolveScreenFitSize(maxEdge) {
  const w = Math.max(320, window.innerWidth);
  const h = Math.max(320, window.innerHeight);
  const scale = Math.min(1, maxEdge / Math.max(w, h));
  // round to multiples of 4 for clean GL packing
  return {
    width: Math.max(256, Math.floor((w * scale) / 4) * 4),
    height: Math.max(256, Math.floor((h * scale) / 4) * 4),
  };
}
