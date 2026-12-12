// Registry of every icon compiled into the tpaint inline SVG sprite.
// Each entry: [id, { name?, weight?, custom? }]. Phosphor icons resolve from
// @phosphor-icons/core/assets/<weight>/<name>(-<weight>).svg; custom icons
// resolve from src/ui/icons/custom/<id>.svg. The Vite plugin fails the build
// if any referenced asset is missing, so this list is load-bearing.
export const TP_ICONS = [
  // --- chrome / navigation ---
  ['menu', { name: 'list' }],
  ['close', { name: 'x' }],
  ['check', { name: 'check' }],
  ['plus', { name: 'plus' }],
  ['trash', { name: 'trash' }],
  ['copy', { name: 'copy' }],
  ['settings', { name: 'gear-six' }],
  ['help', { name: 'question' }],
  ['sliders', { name: 'sliders-horizontal' }],
  ['keyboard', { name: 'keyboard' }],
  ['drag-handle', { name: 'dots-six-vertical' }],
  ['more', { name: 'dots-three' }],
  // --- document flow ---
  ['undo', { name: 'arrow-counter-clockwise' }],
  ['redo', { name: 'arrow-clockwise' }],
  ['fit-screen', { name: 'arrows-out' }],
  ['zen', { custom: true }],
  ['color-wheel', { custom: true }],
  ['eye', { name: 'eye' }],
  ['eye-off', { name: 'eye-slash' }],
  // --- tools ---
  ['brush', { name: 'paint-brush', weight: 'duotone' }],
  ['brush-broad', { name: 'paint-brush-broad' }],
  ['eraser', { name: 'eraser', weight: 'duotone' }],
  ['eyedropper', { name: 'eyedropper-sample' }],
  ['pan-hand', { name: 'hand' }],
  ['fill-drip', { custom: true }],
  // --- layers ---
  ['layers', { name: 'stack', weight: 'duotone' }],
  ['layer-merge', { name: 'arrows-merge' }],
  ['alpha-lock', { custom: true }],
  ['clipping-mask', { custom: true }],
  ['lock', { name: 'lock' }],
  // --- alchemy / generative ---
  ['alchemy', { name: 'atom', weight: 'duotone' }],
  ['sparkle', { name: 'sparkle' }],
  ['kaleidoscope', { custom: true }],
  ['mirror', { name: 'flip-horizontal' }],
  ['mirror-v', { name: 'flip-vertical' }],
  ['ribbon', { custom: true }],
  ['auto-fill-lasso', { custom: true }],
  ['scatter', { custom: true }],
  ['blind-contour', { custom: true }],
  // --- selection ---
  ['select-rect', { name: 'selection' }],
  ['select-plus', { name: 'selection-plus' }],
  ['select-inverse', { name: 'selection-inverse' }],
  ['select-all', { name: 'selection-all' }],
  ['lasso', { custom: true }],
  ['wand', { name: 'magic-wand', weight: 'duotone' }],
  ['marching-ants', { custom: true }],
  // --- grid ---
  ['grid-square', { name: 'grid-four' }],
  ['grid-iso', { name: 'hexagon' }],
  ['grid-perspective', { custom: true }],
  ['snap', { name: 'magnet' }],
  // --- tablet / calibration ---
  ['tablet', { name: 'device-tablet' }],
  ['tablet-map', { custom: true }],
  ['ruler', { name: 'ruler' }],
  ['compass', { name: 'compass' }],
  // --- io ---
  ['export', { name: 'export' }],
  ['import', { name: 'download-simple' }],
  ['upload', { name: 'upload-simple' }],
  ['file-image', { name: 'file-image' }],
  ['file-zip', { name: 'file-zip' }],
  ['save', { name: 'floppy-disk' }],
  ['gallery', { name: 'images' }],
  ['new-artwork', { name: 'file-plus' }],
  // --- brushes ---
  ['pin', { name: 'push-pin' }],
  ['pin-off', { name: 'push-pin-slash' }],
  ['chisel-brush', { custom: true }],
  ['rake-brush', { custom: true }],
  ['airbrush', { custom: true }],
  ['pencil', { name: 'pencil' }],
  ['ink-pen', { name: 'pen' }],
  ['gauge', { name: 'gauge' }],
  ['waves', { name: 'wave-sine' }],
];
