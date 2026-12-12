# tpaint — agent notes

Mobile-first browser painting app. Plain ES modules JavaScript + modern CSS. No TypeScript, no Tailwind. PNPM + Vite. PixiJS v8, **WebGL2-only**, **RGBA8** render textures. UI is an HTML/CSS overlay above the canvas (never inside it).

## Commands
- `pnpm dev` — dev server
- `pnpm build` — production build (must stay green)
- `pnpm test` — Vitest unit tests (`tests/unit/`)
- `pnpm test:e2e` — Playwright browser smoke e2e (`tests/e2e/smoke.mjs`); auto-starts dev server on port 5199
- `node tests/e2e/features.mjs` — feature/browser regression e2e (same runner/port)
- `node tests/e2e/gestures.mjs` — gesture/rotation/snap e2e (synthetic PointerEvents)

## Verification policy (user-requested: do not over-test)
E2E suites cost 30s-4min each; running all of them after every change stalls progress.
Tiered approach — follow strictly:
1. EVERY change: `pnpm test` + `pnpm build` (~4s total).
2. EVERY change: ONE targeted verification of the actual behaviour (live browser probe via Playwright MCP, or a focused throwaway script) sized to the change.
3. Full e2e suites ONLY when the change touches input/stroke/undo/persistence/render pipelines (what e2e actually exercises), or once before committing as a gate.
4. UI-only changes (panels, sheets, layout, sliders, CSS): targeted DOM verification only, no e2e.

## Hard-won PixiJS v8 facts (do not regress)
- **Custom GLSL shaders must begin with `#version 300 es`** or Pixi compiles them in ES 1.0 compatibility mode (defines `in`→`varying` etc.), where `fwidth` does not exist and compile fails cryptically.
- **`manageImports: false`** in `renderer.init()` keeps bundle lean but skips `browserAll.mjs` — pipes must be registered manually: `extensions.add(MeshPipe, GraphicsPipe, GraphicsContextSystem)` in `src/engine/appContext.js`.
- Pixi render textures store pixels **top-down in GL memory** (projection flips on render), so `gl.readPixels(x, y, ...)` with Pixi-space coords round-trips correctly with sprite-based writes — no manual Y-flip. The undo system relies on this.
- Mesh constructor is object form: `new Mesh({ geometry, shader })`.
- Render pipes present at runtime can be inspected via `renderer.renderPipes` keys.
- Do not copy layer textures by mutating a live scene sprite's visibility/alpha and rendering it directly: Pixi render-group display state can remain cached and hidden layers copy blank. Use a neutral unparented stamp `Sprite` in a temporary `Container` (see `layerManager.duplicateLayer`).

## Icon sprite
- Icons compile into a virtual sprite module at build time from `src/ui/icons/iconList.js` + `src/ui/icons/custom/*.svg`. The dev server does NOT watch for added icons — restart `pnpm dev` after adding a new SVG or list entry or the icon renders blank.
- Machine-specific notes follow.
## Environment quirks (this machine)
- **@playwright/test runner hangs on Node 26** (`module.register` deprecation). E2E tests drive the Playwright *library API* directly via `tests/e2e/runner.mjs` — do not use `playwright test`.
- **Playwright browser downloads stall** on this machine; tests use system Chrome via `chromium.launch({ channel: 'chrome' })` (Edge automation exits instantly — Chrome works).
- Git Bash shell: heredocs for large files are unreliable (silent truncation) — write files with the write tool instead. Python heredocs mangle non-ASCII (cp1252); always use `io.open(..., encoding='utf-8')` and never write unicode arrows/em-dashes via heredoc python.
- Debug/test hooks live on `window.__tpaint` (see end of `src/main.js`): `ready`, `undo()`, `redo()`, `probePaintedPixels()`, `layerCount()`, `addLayer()`, `saveNow()`, `cameraState()`, `inputEnabled()` — needed by tests, keep them.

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
- Undo memory is byte-budgeted (`undoMemoryBudgetBytes`, 96–200MiB depending on `navigator.deviceMemory`) in addition to the user stroke-count cap. `_enforceMemoryBudget()` must release evicted pixel arrays; do not reintroduce unbounded full-layer captures without accounting them in `estimateUndoEntryBytes`.
- Layer thumbnails and navigator previews must use `textureToScaledCanvas` / `compositeFlatScaledCanvas` so only 44×44 or ≤112px targets are read back. Never call full-resolution `textureToCanvas` in the post-stroke thumbnail path.
- WebGL context loss is non-recoverable for GPU-only RenderTexture contents even though Pixi reinitializes the GL context. Input/render/persistence encode paths pause on `tpaint:context-lost`; after `webglcontextrestored`, recovery must reload persisted pixels through `openArtwork()` rather than trying to reuse the old textures.

## Persistence invariants (data-loss class, do not regress)
- Every encode/read path in `src/storage/persistence.js` and the `persistence.encodeLayer`/`encodeThumb`/`getDirtyLayers` wiring in `src/main.js` MUST guard on artwork id (`if (!doc || id !== artworkId) return null`): queued saves can flush after a document switch and would otherwise encode the wrong document over good blobs.
- `openArtwork` MUST `await persistence.flushNow()` before switching documents (pending saves encode the in-memory doc).
- `openArtwork` with the SAME id is a no-op (`memory is authoritative`), EXCEPT the context-loss recovery path which passes `forceReload: true` because in-memory textures are precisely what's corrupt there.
- Regression coverage: `gallery fast-reopen of current artwork never erases pixels` in tests/e2e/features.mjs.

## Smear engine (brushes/smearPipeline.js)
- Brush param `smear` (0-1, Dynamics tab) advects the LAYER texture mid-stroke — unlike stamps it bypasses the wet buffer, so undo before-bytes must come from the backup texture GPU-copied at stroke begin (`captureStrokePatch(layer, 'before', backup)`), and stroke cancellation restores from that backup.
- Advection ping-pongs the layer texture with an owned scratch texture via O(1) swap (same pattern as bakePipeline); texture objects float between pipelines — always reference `layer.texture` dynamically, never cache it.
- Physics model: fractional coupling (CARRY=0.9) makes paint slip out of the brush kernel after ~1-2 brush radii — transport is finite BY CONSTRUCTION; don't "fix" the limited distance away. Background-colour pixels are dry (never move) but can be smeared onto; wetness is unpremultiplied colour distance from bg.
- Testing trap: a depositing smear brush covers its own smear trail — verify advection either by driving `doc.smearPipeline` directly or with white-on-white (invisible deposit); uniform white canvases smear to themselves (vacuous test). Direct driving skips the app's requestRender — screenshots look stale; pixel reads are the truth.

## Known gaps / follow-ups
- Bundle audit: unreachable Pixi `browserAll`/`webworkerAll` environment chunks are now stubbed out by `build/vite-plugin-pixi-webgl-only.js`. Remaining lazy chunks are fflate (`browser-*.js`, artpack import/export) and ag-psd (`index-*.js`, PSD export). Production startup was network-audited on 2026-12-11: only the entry JS chunk loads before interaction, so do not treat those lazy chunks as startup cost.
- Undo entries for pixel patches pass through unswapped by design (undo writes beforePixels, redo writes afterPixels) — verified byte-exact by e2e.
- Structural undo (merge/delete/add bouncing) now has e2e coverage in `tests/e2e/features.mjs` ("structural undo/redo bouncing") — extend it when adding new structural op types.
- Gesture tap/pinch disambiguation thresholds are covered by `tests/e2e/gestures.mjs` (7 tap/cancel tests) — expand those BEFORE retuning any TAP_MAX/CAM_EPSILON constants.

## Service worker (critical — read before debugging "impossible" bugs)
- `public/sw.js` is **network-first for everything except hashed `/assets/*` build files**. NEVER make dev modules or HTML cache-first: a controlled tab keeps a zombie worker alive indefinitely, so cache-first freezes the user at a stale build while the source moves on — every subsequent bug report becomes unreproducible. This actually happened (the phantom canvas-flip + merged color button of Dec 2026 were stale-build artifacts).
- Dev mode additionally unregisters the SW entirely via inline bailout in `index.html` (must be inline — the SW may serve a stale main.js, so main.js cannot be trusted to clean itself up). Production keeps the SW for offline support.
- Browsers fetch sw.js updates bypassing the old worker, so self-healing is automatic within a reload or two — but ONLY if sw.js itself is sane. The fetch-handler design above is the invariant.
- Symptom detector: if the user reports UI/behavior that does not match the current source AT ALL (buttons that no longer exist, fixed bugs reappearing), suspect the stale-SW state first: check `navigator.serviceWorker.getRegistrations()` + whether the DOM has classes added in recent commits.
