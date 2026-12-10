// Tiny zero-dependency reactive store: get/set/subscribe with shallow-merge
// semantics per top-level key. UI components and engine modules subscribe to
// the slices they care about; nothing here depends on the DOM or PixiJS.
export function createStore(initial = {}) {
  const state = structuredClone(initial);
  const listeners = new Map(); // key -> Set<fn>
  const anyListeners = new Set();

  function get(key) {
    return key === undefined ? state : state[key];
  }

  function set(key, value) {
    const prev = state[key];
    if (prev === value) return;
    state[key] = value;
    const subs = listeners.get(key);
    if (subs) for (const fn of [...subs]) fn(value, prev);
    for (const fn of [...anyListeners]) fn(key, value, prev);
  }

  function patch(key, partial) {
    const prev = state[key] || {};
    set(key, { ...prev, ...partial });
  }

  function subscribe(key, fn, { immediate = false } = {}) {
    if (!listeners.has(key)) listeners.set(key, new Set());
    listeners.get(key).add(fn);
    if (immediate) fn(state[key], undefined);
    return () => listeners.get(key)?.delete(fn);
  }

  function subscribeAny(fn) {
    anyListeners.add(fn);
    return () => anyListeners.delete(fn);
  }

  return { get, set, patch, subscribe, subscribeAny, state };
}
