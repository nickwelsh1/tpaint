// PixiJS v8 WebGL2-only renderer bootstrap. We never use autoDetectRenderer:
// constructing WebGLRenderer directly (plus the vite-plugin-pixi-webgl-only
// build stubs) keeps WebGPU/Canvas2D code out of the runtime graph.
import { WebGLRenderer, Container, Graphics, extensions, MeshPipe, GraphicsPipe, GraphicsContextSystem } from 'pixi.js';

// manageImports is disabled in init() to keep the bundle lean, so the pipes
// our scene uses must be registered explicitly (normally browserAll does it).
extensions.add(MeshPipe, GraphicsPipe, GraphicsContextSystem);
import { resolveScreenFitSize } from '../state/defaults.js';

export const MIN_DPR = 1;
export const MAX_DPR = 2;

export async function createAppContext(host) {
  const renderer = new WebGLRenderer();
  const dpr = Math.min(MAX_DPR, Math.max(MIN_DPR, window.devicePixelRatio || 1));

  await renderer.init({
    preference: 'webgl',
    antialias: false,
    powerPreference: 'high-performance',
    resolution: dpr,
    autoDensity: true,
    width: window.innerWidth,
    height: window.innerHeight,
    backgroundAlpha: 0,
    clearBeforeRender: true,
    manageImports: false,
  });

  const canvas = renderer.canvas;
  canvas.id = 'tpaint-canvas';
  canvas.style.touchAction = 'none';
  host.prepend(canvas);

  // GPU limits drive the default canvas cap.
  const gl = renderer.gl;
  const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
    || (navigator.maxTouchPoints > 1 && window.innerWidth < 900);
  const canvasCap = Math.min(isMobile ? 2048 : 3072, maxTextureSize);
  const defaultSize = resolveScreenFitSize(canvasCap);

  // Scene graph:
  // stage
  //  └ worldContainer (camera transform applied here)
  //     ├ paperContainer (checkerboard + paper white) — visual only
  //     ├ layersContainer (layer stack + wet sprite)
  //     └ overlayContainer (grid, symmetry pivot, marching ants — non-exporting)
  const stage = new Container();
  const worldContainer = new Container();
  const paperContainer = new Container();
  const layersContainer = new Container();
  const overlayContainer = new Container();
  overlayContainer.eventMode = 'none';
  worldContainer.addChild(paperContainer, layersContainer, overlayContainer);
  stage.addChild(worldContainer);

  // Transparency checkerboard behind the paper, drawn in canvas space.
  const checker = new Graphics();
  paperContainer.addChild(checker);

  function drawChecker(width, height) {
    const s = 16;
    checker.clear();
    const cols = Math.ceil(width / s);
    const rows = Math.ceil(height / s);
    // Two-pass fill keeps vertex count low even on big canvases.
    checker.rect(0, 0, width, height).fill(0x3a3f4b);
    for (let y = 0; y < rows; y++) {
      for (let x = (y % 2); x < cols; x += 2) {
        checker.rect(x * s, y * s, s, s);
      }
    }
    checker.fill(0x2c303a);
  }

  let destroyed = false;
  const onContextLost = (e) => {
    e.preventDefault();
    window.dispatchEvent(new CustomEvent('tpaint:context-lost'));
  };
  const onContextRestored = () => {
    window.dispatchEvent(new CustomEvent('tpaint:context-restored'));
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);
  canvas.addEventListener('webglcontextrestored', onContextRestored, false);

  function resizeScreen() {
    const w = Math.max(1, Math.round(host.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.round(host.clientHeight || window.innerHeight));
    const nextDpr = Math.min(MAX_DPR, Math.max(MIN_DPR, window.devicePixelRatio || 1));
    renderer.resize(w, h, nextDpr);
    return { w, h, dpr: nextDpr };
  }

  return {
    renderer,
    gl,
    canvas,
    stage,
    worldContainer,
    paperContainer,
    layersContainer,
    overlayContainer,
    checker,
    drawChecker,
    dpr,
    isMobile,
    maxTextureSize,
    canvasCap,
    defaultSize,
    resizeScreen,
    get destroyed() { return destroyed; },
    destroy() {
      destroyed = true;
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      renderer.destroy(true);
    },
  };
}
