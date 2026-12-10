// Vite plugin that strips PixiJS v8's WebGPU + Canvas2D renderers from the
// bundle. tpaint initialises a WebGLRenderer explicitly, so autoDetectRenderer
// never runs; we still stub the modules in case any transitive import pulls
// them in. Verified against pixi.js@8.x internal module layout.
const STUBS = [
  // WebGPU renderer + systems
  /renderers\/gpu\/WebGPURenderer/,
  /renderers\/gpu\/GpuEncoderSystem/,
  // Canvas2D renderer lives outside rendering/ in v8
  /rendering\/renderers\/canvas\/CanvasRenderer/,
  /renderers\/canvas\/CanvasRenderer/,
];

export function pixiWebglOnlyPlugin() {
  let cache = null;
  return {
    name: 'vite-plugin-pixi-webgl-only',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer || !importer.includes('pixi.js')) return null;
      if (!source.includes('Renderer') && !source.includes('WebGPU')) return null;
      // Lazily resolve the candidate target so we can inspect its real path.
      const resolved = await this.resolve(source, importer, { skipSelf: true });
      const id = resolved && resolved.id ? resolved.id : null;
      if (!id) return null;
      if (!cache) cache = new Map();
      const normalized = id.split('\\').join('/');
      for (const re of STUBS) {
        if (re.test(normalized)) {
          if (!cache.has(id)) cache.set(id, '\0pixi-stub:' + cache.size);
          return cache.get(id);
        }
      }
      return null;
    },
    load(id) {
      if (id.startsWith('\0pixi-stub:')) {
        return 'export const WebGPURenderer = undefined;\nexport const CanvasRenderer = undefined;\nexport default undefined;\n';
      }
      return null;
    },
  };
}
