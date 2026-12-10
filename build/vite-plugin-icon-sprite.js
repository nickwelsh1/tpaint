import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const PHOSPHOR = join(ROOT, 'node_modules/@phosphor-icons/core/assets');
const CUSTOM = join(ROOT, 'src/ui/icons/custom');
const VIRTUAL_ID = 'virtual:tpaint-icons';
const RESOLVED = '\0' + VIRTUAL_ID;

function svgBody(raw) {
  // Extract inner markup of an <svg> document, normalising fill handling.
  const m = raw.match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  return m ? m[1].trim() : '';
}

function phosphorPath(name, weight) {
  const suffix = weight === 'regular' ? '' : `-${weight}`;
  return join(PHOSPHOR, weight, `${name}${suffix}.svg`);
}

export function tpaintIconsPlugin() {
  return {
    name: 'vite-plugin-tpaint-icons',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED;
      return null;
    },
    async load(id) {
      if (id !== RESOLVED) return null;
      const listUrl = pathToFileURL(join(ROOT, 'src/ui/icons/iconList.js')).href;
      const { TP_ICONS } = await import(listUrl + '?t=' + Date.now());
      const missing = [];
      let symbols = '';
      const ids = [];
      for (const entry of TP_ICONS) {
        const [name, def] = entry;
        let body;
        if (def.custom) {
          try {
            body = svgBody(readFileSync(join(CUSTOM, `${name}.svg`), 'utf8'));
          } catch {
            missing.push(`custom:${name}`);
            continue;
          }
        } else {
          const p = phosphorPath(def.name || name, def.weight || 'regular');
          try {
            body = svgBody(readFileSync(p, 'utf8'));
          } catch {
            missing.push(`${def.weight || 'regular'}:${def.name || name}`);
            continue;
          }
        }
        if (!body) { missing.push(`empty:${name}`); continue; }
        ids.push(name);
        symbols += `<symbol id="ico-${name}" viewBox="0 0 256 256">${body}</symbol>\n`;
      }
      if (missing.length) {
        throw new Error(`[tpaint-icons] Missing icons: ${missing.join(', ')}`);
      }
      const sprite = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">\n${symbols}</svg>`;
      return [
        `export const spriteMarkup = ${JSON.stringify(sprite)};`,
        `export const iconIds = ${JSON.stringify(ids)};`,
        'export function mountSprite(doc = document) {',
        '  if (doc.getElementById("tpaint-icon-sprite")) return;',
        '  const holder = doc.createElement("div");',
        '  holder.id = "tpaint-icon-sprite";',
        '  holder.innerHTML = spriteMarkup;',
        '  doc.body.prepend(holder);',
        '}',
      ].join('\n');
    },
  };
}
