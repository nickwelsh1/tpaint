// Screenless graphics tablet presets. Dimensions are the manufacturer-rated
// active area in millimetres (canonical storage unit for tpaint).
export const MM_PER_INCH = 25.4;

export const TABLET_PRESETS = [
  // XP-Pen
  { id: 'xppen-deco-01-v3', brand: 'XP-Pen', model: 'Deco 01 V3', sku: 'Deco 01 V3', widthMm: 254, heightMm: 158.75 },
  { id: 'xppen-deco-l', brand: 'XP-Pen', model: 'Deco L', sku: 'Deco L', widthMm: 254, heightMm: 152.4 },
  { id: 'xppen-deco-lw-gen2', brand: 'XP-Pen', model: 'Deco LW (Gen 2)', sku: 'IT1060B', widthMm: 254, heightMm: 152.4 },
  { id: 'xppen-deco-mini7w', brand: 'XP-Pen', model: 'Deco mini7W', sku: 'mini7W', widthMm: 177.8, heightMm: 111.1 },
  { id: 'xppen-deco-pro-lw-gen2', brand: 'XP-Pen', model: 'Deco Pro LW (Gen 2)', sku: 'MT1172B', widthMm: 279.4, heightMm: 177.8 },
  { id: 'xppen-deco-pro-mw-gen2', brand: 'XP-Pen', model: 'Deco Pro MW (Gen 2)', sku: 'MT0962B', widthMm: 228.6, heightMm: 152.4 },
  { id: 'xppen-deco-pro-xlw-gen2', brand: 'XP-Pen', model: 'Deco Pro XLW (Gen 2)', sku: 'MT1592B', widthMm: 381, heightMm: 228.6 },
  { id: 'xppen-starg640', brand: 'XP-Pen', model: 'StarG640', sku: 'G640', widthMm: 152.4, heightMm: 101.6 },

  // Huion
  { id: 'huion-inspiroy-2l', brand: 'Huion', model: 'Inspiroy 2 L', sku: 'H1061P', widthMm: 266.7, heightMm: 166.7 },
  { id: 'huion-inspiroy-2m', brand: 'Huion', model: 'Inspiroy 2 M', sku: 'H951P', widthMm: 221, heightMm: 138 },
  { id: 'huion-inspiroy-2s', brand: 'Huion', model: 'Inspiroy 2 S', sku: 'H641P', widthMm: 160, heightMm: 100 },
  { id: 'huion-h640p', brand: 'Huion', model: 'Inspiroy H640P', sku: 'H640P', widthMm: 160, heightMm: 100 },

  // Wacom
  { id: 'wacom-intuos-pro-large', brand: 'Wacom', model: 'Intuos Pro Large', sku: 'PTH-860', widthMm: 311, heightMm: 216 },
  { id: 'wacom-intuos-pro-medium', brand: 'Wacom', model: 'Intuos Pro Medium', sku: 'PTH-660', widthMm: 224, heightMm: 148 },
  { id: 'wacom-one-medium', brand: 'Wacom', model: 'One by Wacom Medium', sku: 'CTL-672', widthMm: 216, heightMm: 135 },
  { id: 'wacom-one-small', brand: 'Wacom', model: 'One by Wacom Small', sku: 'CTL-472', widthMm: 152, heightMm: 95 },
];

export function mmToInches(mm) {
  return mm / MM_PER_INCH;
}

export function inchesToMm(inches) {
  return inches * MM_PER_INCH;
}

export function formatTabletDimension(mm, unit) {
  if (unit === 'in') return Number(mmToInches(mm).toFixed(2));
  return Number(mm.toFixed(1));
}

export function parseTabletDimension(value, unit) {
  const n = Number(value);
  if (!(n > 0)) return null;
  return unit === 'in' ? inchesToMm(n) : n;
}
