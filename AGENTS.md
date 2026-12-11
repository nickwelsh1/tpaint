# tpaint — agent notes

Mobile-first browser painting app. Plain ES modules JavaScript + modern CSS. No TypeScript, no Tailwind. PNPM + Vite. PixiJS v8, **WebGL2-only**, **RGBA8** render textures. UI is an HTML/CSS overlay above the canvas (never inside it).

## Commands
- `pnpm dev` — dev server
- `pnpm build` — production build (must stay green)
- `pnpm test` — Vitest unit tests (`tests/unit/`)
- `pnpm test:e2e` — Playwright browser e2e (`tests/e2e/smoke.mjs` + `features.mjs`); auto-starts dev server on port 5199
- `node tests/e2e/gestures.mjs` — gesture/rotation/snap e2e (synthetic PointerEvents)

## Hard-won PixiJS v8 facts (do not regress)
- **Custom GLSL shaders must begin with `#version 300 es`** or Pixi compiles them in ES 1.0 compatibility mode (defines `in`→`varying` etc.), where `fwidth` does not exist and compile fails cryptically.
- **`manageImports: false`** in `renderer.init()` keeps bundle lean but skips `browserAll.mjs` — pipes must be registered manually: `extensions.add(MeshPipe, GraphicsPipe, GraphicsContextSystem)` in `src/engine/appContext.js`.
- Pixi render textures store pixels **top-down in GL memory** (projection flips on render), so `gl.readPixels(x, y, ...)` with Pixi-space coords round-trips correctly with sprite-based writes — no manual Y-flip. The undo system relies on this.
- Mesh constructor is object form: `new Mesh({ geometry, shader })`.
- Render pipes present at runtime can be inspected via `renderer.renderPipes` keys.

## Environment quirks (this machine)
- **@playwright/test runner hangs on Node 26** (`module.register` deprecation). E2E tests drive the Playwright *library API* directly via `tests/e2e/runner.mjs` — do not use `playwright test`.
- **Playwright browser downloads stall** on this machine; tests use system Chrome via `chromium.launch({ channel: 'chrome' })` (Edge automation exits instantly — Chrome works).
- Git Bash shell: heredocs for large files are unreliable (silent truncation) — write files with the write tool instead. Python heredocs mangle non-ASCII (cp1252); always use `io.open(..., encoding='utf-8')` and never write unicode arrows/em-dashes via heredoc python.
- Debug/test hooks live on `window.__tpaint` (see end of `src/main.js`): `ready`, `undo()`, `redo()`, `probePaintedPixels()`, `layerCount()`, `addLayer()`, `saveNow()`, `cameraState()` — needed by tests, keep them.

## Startup flow
- Gallery drawer auto-opens on every boot (`openGalleryOnBoot` in main.js): user picks a size preset or continues a previous artwork. A pristine screen-fit fallback doc is created underneath so closing the drawer is safe; pristine docs are silently discarded when switching (`discardIfPristine`, tracked via `docHasContent`).
- Canvas presets live in `CANVAS_PRESETS` in `src/state/defaults.js`; the `screen` preset resolves via `resolveScreenFitSize` at creation time.
- CSS is imported at the top of `src/main.js` (`tokens/layout/components.css`) — without those imports the UI renders unstyled below the canvas in document flow.

## Camera & gestures
- `fitToScreen()` defaults to **margin 0** — limiting dimension sits flush with screen edge.
- `camera.snapToEdges(threshold=28)` — AABB edge snap, called on pinch end (`gestures.onPinchEnd` in main.js). Both-edges-close centers on that axis. Rotation-aware via transformed corners (`_screenAABB`).
- `camera.snapZoomToFit(fraction=0.15, minPx=32)` — zoom-fit snap with PROPORTIONAL window (fixed px thresholds are far too strict for geometric pinch zoom; 28px missed every realistic release). Snapped axis is force-flushed (exact fit has one correct position). Rotation interaction: only fires near multiples of 90 deg; a stray single-step 5 deg tilt is zeroed when the snap fires, 10+ deg is deliberate and disables it. Both-axes-close picks the smaller scale change — for screen-shaped canvases this correctly lands on natural scale 1. Runs BEFORE snapToEdges in `onPinchEnd`.
- Rotation is intent-gated in `gestureRecognizer.js`: accumulated two-finger angle must exceed `ROTATE_DEADZONE` (0.21 rad, ~12 deg) before any rotation applies; then continues smoothly from zero with no jump. Pan/zoom are unaffected.
- Rotation quantizes to 5-degree steps **only at the output boundary** (`snapRotation` inside `updateMatrix`; read via `camera.effectiveRotation`). `camera.rotation` stays continuous internally — quantizing increments would round small per-frame deltas back to zero and rotation would never accumulate (incremental-rounding trap, do not regress).
- **Tap-vs-pinch disambiguation is sequence-scoped + outcome-based** (`gestureRecognizer.js`): the recognizer decides nothing until the last finger lifts. Camera moves apply live; a 2/3-finger tap (undo/redo) fires only if the whole sequence stayed quick (`<400ms` last-down→last-up), synced (`<250ms` stagger), still (`<24px`/finger), pinch-free (`<20px` distance delta) AND camera-untouched (`scale` drift ≤2%, pan ≤15px, rotation never unlocked). The camera-outcome check is the decisive one — input-side px thresholds alone can't tell a small intentional zoom from tap wobble because finger-distance changes compound multiplicatively into scale. `onPinchEnd` snapping is deferred until sequence end and suppressed entirely if the sequence was a tap (snapping on an undo tap is jarring). There is intentionally NO 4-finger gesture — zen is button/Z-key only (iPadOS/Android reserve 4-5 finger gestures). Zen exit is `.tp-zen-exit` in uiRoot, deliberately not a `.tp-widget` so zen hiding can't trap it.
- **Cancelled strokes discard, never bake**: second-finger-down and long-press eyedropper both route to `discardActiveStroke()` in main.js (clearWet + endStrokeCapture + hide wetSprite). After discard, inputController's later pointerup `strokeEnd({cancelled:false})` harmlessly no-ops because `stroking` is already false — don't "fix" that ordering.
- InputController: mouse `button !== 0` never paints (middle-drag pans); space-pan via `setSpacePan`; palm rejection = once any pen event is seen in the session, single-finger touch never paints when the setting is on (touch still feeds gestures).

## Undo & persistence architecture
- `undoManager.onChange` in main.js is the central wiring point: topPill undo/redo state + navigator + `persistence.scheduleSave` + `requestRender`. It fires for structural ops AND undo/redo — keep it that way.
- **Structural undo entries must be self-sufficient**: redo paths (`layer-delete-inverse`, `layer-merge-inverse`) re-capture pixels/meta/index from the LIVE layer before mutating, because the returned undo entry must survive arbitrary undo↔redo bouncing. Never store `snapshot: null` placeholders — that was the crash.
- **Continuous-op coalescing** lives in `undoManager.recordStructure` (1s window, same layer): opacity-only `layer-props` and `layer-reorder` merge into one entry keeping FIRST before / latest after. Discrete toggles (visibility etc.) must never coalesce — rapid double-toggles would collapse into no-op entries.
- **Persistence flush encodes ALL dirty layers** whenever any save for the artwork runs — filtering by queued layer ids silently dropped undo/redo pixel writes (they mark layers dirty with no layerId in the queue). `dirtySinceSave` is the single source of truth.

## Known gaps / follow-ups
- Bundle: entry chunk is ~145KB gz (at target), but a second ~100KB gz chunk exists — audit whether it loads eagerly; consider further pixi tree-shaking. `browserAll`/`webworkerAll` chunks are emitted due to pixi's dynamic env imports despite `manageImports:false`.
- Undo entries for pixel patches pass through unswapped by design (undo writes beforePixels, redo writes afterPixels) — verified byte-exact by e2e.
- Structural undo (merge/delete/add bouncing) now has e2e coverage in `tests/e2e/features.mjs` ("structural undo/redo bouncing") — extend it when adding new structural op types.
- Gesture tap/pinch disambiguation thresholds are covered by `tests/e2e/gestures.mjs` (7 tap/cancel tests) — expand those BEFORE retuning any TAP_MAX/CAM_EPSILON constants.
