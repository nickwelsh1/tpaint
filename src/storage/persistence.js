// IndexedDB persistence: per-artwork layer chunks saved as compressed PNG
// blobs during requestIdleCallback so painting never hitches. Cold start
// restores the last active artwork instantly (Paperdraw style).
import { get, set, del, keys, createStore } from 'idb-keyval';

const db = createStore('tpaint-db', 'tpaint');

export const K = {
  artworks: 'artworks:index',       // [{id, name, width, height, createdAt, updatedAt, thumbKey}]
  lastActive: 'lastActiveArtwork',
  settings: 'app:settings',
  layouts: 'app:layouts',
  brushes: 'app:custom-brushes',
  pinned: 'app:pinned-brushes',
  tablet: 'app:tablet-settings',
};

const idle = typeof requestIdleCallback === 'function'
  ? requestIdleCallback
  : (fn) => setTimeout(() => fn({ timeRemaining: () => 10 }), 150);

export async function idbGet(key) {
  try {
    return await get(key, db);
  } catch {
    return undefined;
  }
}

export async function idbSet(key, value) {
  try {
    await set(key, value, db);
    return true;
  } catch {
    return false;
  }
}

export async function idbDel(key) {
  try {
    await del(key, db);
  } catch { /* ignore */ }
}

export async function idbKeys() {
  try {
    return await keys(db);
  } catch {
    return [];
  }
}

function artworkKey(id) {
  return `artwork:${id}`;
}
function layerKey(id, layerId) {
  return `artwork:${id}:layer:${layerId}`;
}
export function thumbKey(id) {
  return `artwork:${id}:thumb`;
}

/**
 * Persistence controller: owns the save queue. Call scheduleSave() after
 * strokes/structural edits; dirty layers encode to PNG blobs off the
 * critical path and write to IndexedDB during idle time.
 */
export class Persistence {
  constructor() {
    this._queue = new Map(); // artworkId -> Set<layerId|'meta'|'thumb'>
    this._running = false;
    this.encodeLayer = null;    // async (artworkId, layer) -> Blob
    this.encodeThumb = null;    // async (artworkId) -> Blob
    this.getArtworkMeta = null; // (artworkId) -> serialisable meta
    this.getDirtyLayers = null; // (artworkId) -> [{id, ...}]
    this.markLayerClean = null; // (artworkId, layerId)
  }

  scheduleSave(artworkId, layerId = null) {
    if (!artworkId) return;
    if (!this._queue.has(artworkId)) this._queue.set(artworkId, new Set());
    const bucket = this._queue.get(artworkId);
    bucket.add('meta');
    bucket.add('thumb');
    if (layerId) bucket.add(layerId);
    this._pump();
  }

  _pump() {
    if (this._running) return;
    this._running = true;
    idle(() => this._flush());
  }

  /**
   * Force all queued saves to settle and wait for any in-flight flush.
   * MUST be awaited before switching documents: flush jobs are keyed by
   * artwork id but encode whatever document is current at flush time, so a
   * flush firing mid-switch writes the wrong pixels to the wrong artwork.
   */
  async flushNow() {
    for (;;) {
      if (this._running) {
        // Either actively flushing or an idle-scheduled flush is pending;
        // both settle by waiting. Idle callbacks use a setTimeout fallback,
        // so a plain timer is guaranteed to interleave correctly here.
        await new Promise((r) => setTimeout(r, 25));
        continue;
      }
      if (!this._queue.size) return;
      this._running = true;
      await this._flush();
    }
  }

  async _flush() {
    const jobs = [...this._queue.entries()];
    this._queue.clear();
    for (const [artworkId, items] of jobs) {
      try {
        if (items.has('meta') && this.getArtworkMeta) {
          const meta = this.getArtworkMeta(artworkId);
          if (meta) {
            await idbSet(artworkKey(artworkId), meta);
            await this._updateIndex(meta);
          }
        }
        if (this.encodeLayer && this.getDirtyLayers) {
          // Save ALL dirty layers whenever any save for this artwork runs.
          // Undo/redo pixel writes and structural ops mark layers dirty
          // without a specific layerId in the save queue — filtering by
          // queued ids here would silently drop those pixel writes forever.
          const layers = this.getDirtyLayers(artworkId);
          for (const layer of layers) {
            const blob = await this.encodeLayer(artworkId, layer);
            if (blob) {
              await idbSet(layerKey(artworkId, layer.id), blob);
              this.markLayerClean?.(artworkId, layer.id);
            }
          }
        }
        if (items.has('thumb') && this.encodeThumb) {
          const blob = await this.encodeThumb(artworkId);
          if (blob) await idbSet(thumbKey(artworkId), blob);
        }
      } catch (err) {
        console.warn('[tpaint] persistence flush failed', err);
      }
    }
    this._running = false;
    if (this._queue.size) this._pump();
  }

  async _updateIndex(meta) {
    const index = (await idbGet(K.artworks)) || [];
    const i = index.findIndex((a) => a.id === meta.id);
    const entry = {
      id: meta.id,
      name: meta.name,
      width: meta.width,
      height: meta.height,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    };
    if (i >= 0) index[i] = entry;
    else index.push(entry);
    await idbSet(K.artworks, index);
    await idbSet(K.lastActive, meta.id);
  }

  /** Load a full artwork record: meta + per-layer PNG blobs. */
  async loadArtwork(id) {
    const meta = await idbGet(artworkKey(id));
    if (!meta) return null;
    const layers = [];
    for (const layerMeta of meta.layers) {
      const blob = await idbGet(layerKey(id, layerMeta.id));
      layers.push({ meta: layerMeta, blob });
    }
    return { meta, layers };
  }

  /** Rename an artwork without changing last-active or pixel data. */
  async renameArtwork(id, name) {
    const clean = String(name || '').trim().slice(0, 80);
    if (!clean) return false;
    const meta = await idbGet(artworkKey(id));
    if (!meta) return false;
    const updated = { ...meta, name: clean, updatedAt: Date.now() };
    await idbSet(artworkKey(id), updated);
    const index = (await idbGet(K.artworks)) || [];
    const i = index.findIndex((a) => a.id === id);
    if (i >= 0) {
      index[i] = { ...index[i], name: clean, updatedAt: updated.updatedAt };
      await idbSet(K.artworks, index);
    }
    return true;
  }

  async deleteArtwork(id) {
    const meta = await idbGet(artworkKey(id));
    if (meta) {
      for (const layerMeta of meta.layers) await idbDel(layerKey(id, layerMeta.id));
    }
    await idbDel(artworkKey(id));
    await idbDel(thumbKey(id));
    const index = (await idbGet(K.artworks)) || [];
    await idbSet(K.artworks, index.filter((a) => a.id !== id));
  }

  async listArtworks() {
    return (await idbGet(K.artworks)) || [];
  }

  async loadThumbnail(id) {
    return idbGet(thumbKey(id));
  }
}
