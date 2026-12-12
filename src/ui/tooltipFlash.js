// Touch tooltip flash.
//
// Tooltips are native `title` attributes, which only exist as hover UI —
// touch and pen users never see them. On touch/pen taps of any titled
// element, the title text overlays near the element for a beat, then fades.
// Purely presentational: the overlay is pointer-events:none and never
// interferes with input.
const HOLD_MS = 600;
const FADE_MS = 180;
const MARGIN = 8;

export function initTooltipFlash() {
  let tip = null;
  let timer = 0;

  function dismiss() {
    if (!tip) return;
    clearTimeout(timer);
    tip.remove();
    tip = null;
  }

  function flash(anchor, text) {
    dismiss();
    tip = document.createElement('div');
    tip.className = 'tp-tooltip-flash';
    tip.textContent = text;
    document.body.appendChild(tip);

    // Position above the element, flipped below when there is no room —
    // the tap finger usually covers the element itself and below it.
    const r = anchor.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;
    let x = r.left + r.width / 2 - tw / 2;
    x = Math.max(MARGIN, Math.min(window.innerWidth - tw - MARGIN, x));
    let y = r.top - th - MARGIN;
    if (y < MARGIN) y = r.bottom + MARGIN;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
    tip.classList.add('is-visible');

    timer = setTimeout(() => {
      if (!tip) return;
      tip.classList.remove('is-visible');
      const dying = tip;
      tip = null;
      setTimeout(() => dying.remove(), FADE_MS + 40);
    }, HOLD_MS);
  }

  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    if (!(e.target instanceof Element)) return;
    const anchor = e.target.closest('[title]');
    if (!anchor) return;
    const text = anchor.getAttribute('title')?.trim();
    if (!text) return;
    flash(anchor, text);
  }, { capture: true, passive: true });

  // Any scroll or zoom makes anchored positions meaningless.
  window.addEventListener('resize', dismiss, { passive: true });
}
