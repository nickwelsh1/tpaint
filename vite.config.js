import { defineConfig } from 'vite';
import { pixiWebglOnlyPlugin } from './build/vite-plugin-pixi-webgl-only.js';
import { tpaintIconsPlugin } from './build/vite-plugin-icon-sprite.js';

export default defineConfig({
  base: './',
  plugins: [tpaintIconsPlugin(), pixiWebglOnlyPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: undefined,
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5199,
    strictPort: true,
  },
  test: {
    include: ['tests/unit/**/*.test.js'],
    environment: 'node',
  },
});
