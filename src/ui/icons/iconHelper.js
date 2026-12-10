// Icon helper bound to the compiled virtual sprite module.
import { mountSprite, iconIds } from 'virtual:tpaint-icons';

let mounted = false;

export function ensureSprite() {
  if (!mounted) {
    mountSprite(document);
    mounted = true;
  }
}

export function hasIcon(id) {
  return iconIds.includes(id);
}

export { iconIds };
