// Help sheet: lists all UI buttons with icons, short descriptions, and shortcuts.
import { el, icon } from '../dom.js';

const SECTIONS = [
  {
    title: 'Top Bar',
    items: [
      { icon: 'gallery', name: 'Gallery', desc: 'Open or create artworks', key: '' },
      { icon: 'undo', name: 'Undo', desc: 'Undo last stroke or action', key: 'Ctrl+Z' },
      { icon: 'redo', name: 'Redo', desc: 'Redo undone action', key: 'Ctrl+Shift+Z' },
      { icon: 'fit-screen', name: 'Fit to screen', desc: 'Reset zoom and center canvas', key: 'F' },
      { icon: 'mirror', name: 'Flip view', desc: 'Mirror canvas view horizontally', key: 'H' },
      { icon: 'zen', name: 'Zen mode', desc: 'Hide or show all UI', key: 'Z' },
      { icon: 'export', name: 'Export & import', desc: 'Save PNG, JPG, PSD, or artpack', key: '' },
      { icon: 'help', name: 'Help', desc: 'Show this button & shortcut guide', key: '?' },
    ],
  },
  {
    title: 'Tools',
    items: [
      { icon: 'brush', name: 'Brush', desc: 'Paint and pick brush presets', key: 'B' },
      { icon: 'swap', name: 'Swap colours', desc: 'Exchange foreground/background — the two halves of the colour button', key: 'X' },
      { icon: 'eyedropper', name: 'Eyedropper', desc: 'Tap canvas to pick a colour; returns to brush. Or long-press while painting, or hold Alt', key: 'I' },
      { icon: 'eraser', name: 'Eraser', desc: 'Erase from active layer', key: 'E' },
      { icon: 'alchemy', name: 'Alchemy', desc: 'Generative & symmetry brushes', key: 'A' },
      { icon: 'select-rect', name: 'Rect select', desc: 'Select a rectangular area', key: 'M' },
      { icon: 'fill-drip', name: 'Fill', desc: 'Flood-fill the contiguous region you tap; strokes act as walls', key: 'G' },
      { icon: 'layers', name: 'Layers', desc: 'Manage layers, blend & masks', key: '' },
      { icon: 'settings', name: 'Settings', desc: 'Layout, tablet & app options', key: '' },
    ],
  },
  {
    title: 'Selection & Grid Bar',
    items: [
      { icon: 'select-rect', name: 'Rect marquee', desc: 'Draw rectangular selection', key: 'M' },
      { icon: 'lasso', name: 'Lasso', desc: 'Draw freehand selection', key: 'L' },
      { icon: 'wand', name: 'Magic wand', desc: 'Select matching color region', key: 'W' },
      { icon: 'select-rect', name: 'Add / subtract', desc: 'Hold Shift or Alt when releasing a marquee; touch uses the R/+/- mode control', key: 'Shift/Alt' },
      { icon: 'select-all', name: 'Select all', desc: 'Select entire canvas', key: 'Ctrl+A' },
      { icon: 'select-inverse', name: 'Invert', desc: 'Invert active selection', key: '' },
      { icon: 'close', name: 'Deselect', desc: 'Clear active selection', key: 'Ctrl+D' },
      { icon: 'grid-square', name: 'Grid type', desc: 'Cycle square / iso / perspective', key: '' },
      { icon: 'eye', name: 'Grid toggle', desc: 'Show or hide guide grid', key: '' },
      { icon: 'snap', name: 'Grid snap', desc: 'Snap strokes to active grid', key: '' },
    ],
  },
  {
    title: 'Layer Row',
    items: [
      { icon: 'eye', name: 'Visibility', desc: 'Show or hide the layer', key: '' },
      { icon: 'alpha-lock', name: 'Alpha lock', desc: 'Paint only where the layer already has paint — shading and recoloring cannot spill outside existing shapes', key: '' },
      { icon: 'clipping-mask', name: 'Clipping mask', desc: 'Layer is visible only where the layer below has paint — non-destructive shadows, patterns and highlights on their own layer', key: '' },
      { icon: 'drag-handle', name: 'Reorder', desc: 'Drag the handle to move the layer up or down the stack', key: '' },
      { icon: 'pencil', name: 'Rename', desc: 'Rename the layer', key: '' },
    ],
  },
  {
    title: 'Alchemy',
    items: [
      { icon: 'ribbon', name: 'Ribbon', desc: 'Speed-width ribbon strip — faster strokes turn thinner', key: '' },
      { icon: 'auto-fill-lasso', name: 'Auto-Fill', desc: 'Scribble a rough closed shape and it fills solid as you draw', key: '' },
      { icon: 'x-shapes', name: 'X Shapes', desc: 'Slashes jump perpendicular to your stroke, crossing into lattice shapes — Reach scales their length', key: '' },
      { icon: 'scatter', name: 'Scatter', desc: 'Randomized polygons and splatter sprayed along the stroke', key: '' },
      { icon: 'blind-contour', name: 'Blind Contour', desc: 'Stroke feedback hidden while drawing — train hand-eye coordination', key: '' },
      { icon: 'waves', name: 'Displace', desc: 'Warps generated shapes with smooth random noise — less predictable, good for randomisation', key: '' },
      { icon: 'swap', name: 'Alternate colors', desc: 'Strokes alternate foreground/background colours so overlaps punch out', key: '' },
      { icon: 'mirror', name: 'Mirror', desc: 'Mirror horizontally, vertically, or both at once; combine with radial axes for kaleidoscope symmetry', key: '' },
    ],
  },
  {
    title: 'Canvas & Navigation',
    items: [
      { icon: 'plus', name: 'Zoom in', desc: 'Zoom into canvas center', key: '+ / =' },
      { icon: 'fit-screen', name: 'Zoom out', desc: 'Zoom out of canvas center', key: '-' },
      { icon: 'sliders', name: 'Brush size', desc: 'Decrease or increase brush size', key: '[ / ]' },
      { icon: 'sliders', name: 'Flow (edge slider)', desc: 'Paint builds up within a stroke: lower flow layers colour gradually instead of capping stroke opacity', key: '' },
      { icon: 'pan-hand', name: 'Pan canvas', desc: 'Hold and drag to move view', key: 'Space' },
      { icon: 'plus', name: 'Scroll zoom', desc: 'Zoom at cursor with wheel or trackpad', key: 'Wheel' },
      { icon: 'close', name: 'Close panel', desc: 'Dismiss active side panel', key: 'Esc' },
    ],
  },
];

export function buildHelpPanel(body) {
  for (const section of SECTIONS) {
    body.append(el('div', { class: 'tp-section-label', text: section.title }));
    const list = el('div', { class: 'tp-help-list' });
    for (const item of section.items) {
      const rowEl = el('div', { class: 'tp-help-row' }, [
        el('span', { class: 'tp-help-ico' }, [icon(item.icon)]),
        el('div', { class: 'tp-help-text' }, [
          el('span', { class: 'tp-help-name', text: item.name }),
          el('span', { class: 'tp-help-desc', text: item.desc }),
        ]),
        item.key ? el('kbd', { class: 'tp-kbd', text: item.key }) : null,
      ]);
      list.append(rowEl);
    }
    body.append(list);
  }
  body.append(
    el('div', { class: 'tp-section-label', text: 'Touch Gestures' }),
    el('p', {
      style: { color: 'var(--tp-text-dim)', fontSize: '12px', lineHeight: '1.6', margin: '0 0 8px' },
      text: 'Pinch to zoom/rotate · 2-finger tap undo · 3-finger tap redo · hold still to eyedropper.',
    }),
  );
}
