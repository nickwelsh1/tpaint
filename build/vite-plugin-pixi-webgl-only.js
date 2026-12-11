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
  // Pixi registers environment extensions whose dynamic browserAll /
  // webworkerAll imports are never executed when skipExtensionImports /
  // manageImports is false. Stubbing the extension modules prevents Rollup
  // from emitting those unreachable environment chunks at all.
  /environment-browser\/browserExt/,
  /environment-webworker\/webworkerExt/,
];

export function pixiWebglOnlyPlugin() {
  let cache = null;
  return {
    name: 'vite-plugin-pixi-webgl-only',
    enforce: 'pre',
    async resolveId(source, importer) {
      if (!importer || !importer.includes('pixi.js')) return null;
      const candidate = source.includes('Renderer') || source.includes('WebGPU') || source.includes('browserExt') || source.includes('webworkerExt');
      if (!candidate) return null;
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
        return [
          'export const WebGPURenderer = undefined;',
          'export const CanvasRenderer = undefined;',
          // Inert environment extensions: test=false means they are safe even
          // if accidental future code enables Pixi environment imports.
          "const environmentExt = { extension: { type: 'environment', name: 'stub', priority: -1 }, test: () => false, load: async () => {} };",
          'export const browserExt = environmentExt;',
          'export const webworkerExt = environmentExt;',
          'export default undefined;',
        ].join('\n');
      }
      return null;
    },
  };
}
