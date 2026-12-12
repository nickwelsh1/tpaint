# tpaint Audit & Prioritized TODO

Comprehensive audit of tpaint against standard desktop & mobile painting workflows (Procreate, IbisPaint X, Infinite Painter, Heavypaint, Photoshop, Krita) across **tool accuracy**, **workflow/UX**, **UI polish**, **mobile-friendliness**, **responsiveness**, and **reliability** — scoped strictly to existing features and core painting ergonomics.

---

## Execution Plan (agreed 2026-12-11)

Batches run in dependency order; each is independently shippable and verified (unit + e2e + build) before the next. **Batches 1–2 COMPLETE 2026-12-11**; partial later-batch progress 2026-12-12: flood fill (batch 4), mobile sheet resize/scrollable quickpill (batch 6) done. Batch 3 (paint correctness) NOT started. Test state 2026-12-12: 66 unit + 21 features e2e + 11 gestures e2e green, build green.

1. **Input & gestures** — tap-gesture state machine (2/3-finger undo/redo), button-only Zen, pinch/eyedropper stroke-cancel, palm rejection, right-click guard, space-pan, wheel zoom. First because everything else is validated through input.
2. **Render wiring & undo integrity** — undo/redo/layer re-render + autosave, undo crash fixes, slider/reorder undo flooding, layer-list reversal, listener leaks, marquee reset. Must precede paint work — brush fixes can't be verified while undo/render is unreliable.
3. **Paint correctness** — wet-preview (deliverable a), brush dirty-rect/tail/first-stamp fixes, eraser independence, brush panel copy-on-write/size sync.
4. **Selection & fill** — contextual selection bar (absorbs wand tolerance UI + deselect trap + additive modes), flood fill, clear-layer/delete key.
5. **Symmetry & alchemy** — brush/eraser symmetry with mirror-correct stamp angles, scatter accumulation.
6. **Mobile UI & tokens** — breakpoint policy via design tokens (not one-off pixel fixes), sheet height/drag, prompts → inline UI, feedback toasts/size ring, icon consistency pass.
7. **IO & polish** — clipping in exports, PSD fixes, double-premultiply, duplicate-layer fix, renaming, color picker hex input.
8. **Performance & hardening** — GPU-downscaled thumbnails, context-loss recovery, undo memory cap, e2e expansion, bundle audit.

---

## P0 — Critical Bugs & Broken Core Workflows

These are active bugs that break basic painting, trap users, lose work, or crash.

- [x] **Undo / Redo & Layer changes do not trigger canvas re-render** — FIXED 2026-12-11 (batch 2): onChange now calls requestRender + scheduleSave; layerManager.onStackRender wired (`src/main.js:169-172`, `src/engine/layerManager.js:22,91`)
  - `doc.undoManager.onChange` never calls `requestRender()`, and `layerManager.onStackRender` is never wired in `main.js`.
  - **Impact:** Pressing Undo/Redo, toggling layer visibility, changing layer opacity/blend mode, reordering, clipping, duplicating, merging, or deleting layers leaves the canvas visually frozen until the user paints or pans.
  - **Fix:** Call `requestRender()` inside `doc.undoManager.onChange` and wire `layerManager.onStackRender = () => { requestRender(); refreshNavigatorSoon(); }`.

- [x] **2-finger Undo and 3-finger Redo tap gestures are completely unreachable** — FIXED 2026-12-11 (batch 1): sequence-scoped recognizer with outcome-based camera disambiguation; e2e coverage in tests/e2e/gestures.mjs (`src/input/gestureRecognizer.js:112-135`)
  - In `pointerUp`, `const count = this._touches.size` is read right before deleting the lifting pointer, and then checked inside `if (this._touches.size === 0)` for `count >= 2`. When the last finger lifts, `count` can only ever be `1`.
  - **Impact:** All multi-finger tap shortcuts advertised in Help & tooltips are 100% broken on touch devices.
  - **Fix:** Track `peakTouchCount` and `gestureStartTime` / max movement across the whole multi-touch sequence (from 0 -> N -> 0 fingers), and evaluate tap count against `peakTouchCount` when `_touches.size === 0`. Use a sequence-scoped state machine (`undecided` -> `camera-gesture` once movement/pinch-distance/time thresholds are crossed, or `tap` if all fingers lift while still undecided) so taps and pinch/zoom can never both fire on the same input.
  - **Scope note:** Zen mode is intentionally NOT part of this fix — the 4-finger Zen tap is dropped entirely (see next item).

- [x] **Zen Mode: drop the 4-finger tap gesture entirely; make the on-screen button the sole toggle** — FIXED 2026-12-11 (batch 1): 4-finger branch removed, floating .tp-zen-exit button exempt from zen hiding (`src/ui/styles/layout.css:141-145`, `src/ui/uiRoot.js:225-230`, `src/input/gestureRecognizer.js:132`, `src/ui/components/helpPanel.js`, `src/ui/components/topPill.js`)
  - 4-finger tap is both broken (same gesture bug above) and unreliable by design — iPadOS reserves 4/5-finger system gestures (app switcher/home) and Android OEMs capture 3-4 finger gestures for screenshots, so it can never be a dependable primary control.
  - **Current trap:** `#ui-stage.zen .tp-widget` sets `pointer-events: none` on all widgets including the Zen button itself, so once Zen is active on touch there is no way out without reloading.
  - **Fix:** Remove `onZen` / the 4-finger tap branch from `gestureRecognizer` and all Help/tooltip references to it. Make Zen strictly button-driven: keep a subtle, low-opacity floating exit button visible and clickable while Zen is active (exempt it from the `.zen` fade/`pointer-events: none` rule), positioned so it never covers the canvas center — matching Procreate/IbisPaint fullscreen behavior.

- [x] **Cancelled strokes on 2-finger pinch still bake onto the canvas** — FIXED 2026-12-11 (batch 1): discardActiveStroke() clears wet buffer + ends undo capture; verified by e2e (`src/input/inputController.js:57-65`, `src/main.js:319-350`)
  - Putting a second finger down emits `onStrokeEnd({ cancelled: true })`, but `strokeEnd` ignores `cancelled` and flushes + bakes the accidental 1-finger stroke anyway.
  - **Impact:** Nearly every real-world pinch-to-zoom on mobile paints a stray dot/line before zooming.
  - **Fix:** When `cancelled` is true in `strokeEnd`, discard the wet buffer (`bakePipeline.clearWet()`), reset `brushEngine`/`alchemyEngine` and `undoManager.endStrokeCapture()`, hide `wetSprite`, and return without baking.

- [x] **Touch long-press Eyedropper paints a stray dot onto the canvas** — FIXED 2026-12-11 (batch 1): eyedropper interrupt discards active stroke. NOTE: color-sampling loupe/ring still open (tracked in P2 feedback item) (`src/input/inputController.js:90-92`, `src/input/gestureRecognizer.js:142-149`, `src/main.js:541-545`)
  - Single-finger `pointerdown` immediately stamps onto the wet layer; holding 480ms triggers `onEyedropper`, and lifting still calls `strokeEnd` and bakes the dot.
  - **Fix:** When `onEyedropper` fires, cancel the active wet stroke (same discard path as pinch-cancel) and suppress baking on `pointerup`. Add a visible color-sampling loupe/ring above the finger so users can see the exact sampled color.

- [x] **Layers list renders upside down (double-reversal bug)** — FIXED 2026-12-11 (batch 2): column-reverse removed (`src/ui/components/layersPanel.js:15-18`, `src/ui/styles/components.css:451-456`)
  - `layersPanel.js` iterates `layers` in reverse (`length - 1` down to `0`) so the top layer is appended first, then `.tp-layer-list` applies `flex-direction: column-reverse`, reversing it back so **Layer 1 (bottom) appears at the top**.
  - **Impact:** Backwards from every painting app (Photoshop, Procreate, Krita, IbisPaint) and inverts the drag-to-reorder math (`startIndex - rows` moves layers opposite to finger direction).
  - **Fix:** Change `.tp-layer-list` to `flex-direction: column`.

- [x] **Undo -> Redo -> Undo on Layer Delete or Merge crashes the app** — FIXED 2026-12-11 (batch 2): inverse entries re-capture live pixels+meta, layer-add redo preserves full meta; e2e bounce test added (`src/engine/undoManager.js:252-266`)
  - Redoing `layer-delete-inverse` or `layer-merge-inverse` pushes an entry with `snapshot: null, pixels: null, noRestore: true`. Undoing again passes `null` to `insertRestoredLayer(snapshot, ...)` and throws `TypeError: Cannot read properties of null (reading 'name')`.
  - **Fix:** Re-capture layer metadata and pixels (or retain the original snapshot/pixels) when converting inverse entries back to undo entries. Also preserve full layer metadata (`name`, `opacity`, `blendMode`, `alphaLock`, `clipping`) on `layer-add-inverse` so redoing a duplicated layer doesn't strip its properties.

- [x] **Dragging Layer Opacity slider destroys the entire Undo history** — FIXED 2026-12-11 (batch 2): 1s-window coalescing in undoManager.recordStructure for opacity-only props + reorder drags (`src/ui/components/layersPanel.js:115-118`)
  - Every `input` tick during a slider drag calls `setLayerProps` with `recordUndo: true`, pushing 30–60 entries and evicting the entire 10-step undo stack. Same issue for `reorderLayer` firing on every row crossed (`layersPanel.js:88`).
  - **Fix:** Apply live preview with `{ recordUndo: false }` during `input`/drag, and commit a single undo entry (`before` -> `after`) on `change`/`pointerup`.

- [x] **Undo/Redo and Layer structural edits never trigger autosave** — FIXED 2026-12-11 (batch 2): scheduleSave on onChange; persistence flush now encodes ALL dirty layers (queued-id filter dropped pixel writes) (`src/main.js:169-172`, `src/ui/components/layersPanel.js`)
  - Only `strokeEnd` and `fillActiveLayer` call `persistence.scheduleSave(...)`. Undoing strokes or adding/deleting/reordering/merging/toggling layers is silently lost on page reload.
  - **Fix:** Schedule persistence saves on undo/redo and on all `LayerManager` structural/property mutations.

- [x] **Mobile users get trapped in active selections (no Deselect button in Phone Thumb Mode)** — FIXED 2026-12-12: selectionGridBar auto-appears as a contextual bar whenever a selection is active or a selection tool is selected, independent of layout visibility (`src/ui/uiRoot.js:217-229`, `src/main.js:825`)
  - `QuickPill` exposes `select-rect`, but `selectionGridBar` (which holds Deselect, Invert, Lasso, Magic Wand) is hidden by default in `phone-thumb` layout. Once a phone user draws a selection, there is no visible way to clear it or switch selection tools.
  - **Fix:** Automatically show a compact contextual selection action bar (Deselect, Invert, Clear, Fill, Rect/Lasso/Wand switcher) whenever a selection is active or a selection tool is selected.

---

## P1 — High-Impact Tool Accuracy & Workflow Parity

Core painting/editing behavior that does not match how artists expect tools to work.

- [ ] **Live stroke preview (`wetSprite`) ignores layer z-order, blend mode, opacity, clipping, alpha lock, and selection** (`src/engine/bakePipeline.js:87-91`, `src/main.js:293-296`)
  - `wetSprite` is permanently appended at the top of `layersContainer` with `alpha: 1` and `blendMode: 'normal'` (or `'erase'`).
  - **Impact:** Painting on a lower layer draws *over* upper layers until release; erasing visually erases through *all* layers until release; painting inside a selection or with Alpha Lock spills outside until release; painting on a 30% Multiply layer previews at 100% Normal then jumps on release.
  - **Fix (split into two deliverables):** (a) Position `wetSprite` immediately above the active layer and match active layer `opacity`/`blendMode` for paint strokes, mask by selection/alpha lock, block or warn when painting on a hidden layer — cheap, big win. (b) Correct *eraser* preview (erase only the active layer while layers above stay intact) is impossible with a single sprite and needs a lightweight composite preview pass — follow-up, do not block (a) on it.

- [x] ~~**Opacity slider behaves like Flow (accumulates to 100% in one stroke)**~~ — **DECIDED: flow-like buildup is intended behavior, no pipeline change** (user decision 2026-12-11)
  - Per-stamp alpha multiplied by `sliderOpacity` accumulating in `wetTexture` stays as-is (Heavypaint-style flow). Remaining polish only:
  - [ ] Clarify semantics in UI: rename the edge slider label/help text (or brush panel docs) so users understand opacity builds up within a stroke rather than capping it.

- [x] **Fill tool is a full-canvas flat fill, not a Paint Bucket (flood fill)** — FIXED 2026-12-12 (`967f7f2`): true scanline flood fill grown from the tap point, strokes act as walls, flows through wet pipeline so selection + alpha lock still constrain it; undo patch clipped to filled bounding box (`src/main.js:547`)
  - Tapping the canvas with the Fill (`G`) tool fills the entire canvas (or active selection) regardless of existing linework/colors, even though `floodFill()` already exists in `src/engine/selection/magicWand.js`.
  - **Expected:** Tapping an enclosed region with Fill should flood-fill contiguous matching pixels (with tolerance and optional gap/reference handling) within any active selection, while respecting Alpha Lock. (Keep a separate "Fill Layer" action in Layers panel if desired.)

- [ ] **Symmetry does not work with regular Brushes or Eraser (Alchemy-only)** (`src/main.js:257-261,598,671`)
  - `stampSymmetryFanout` in `main.js` is dead code; `BrushEngine` ignores `symmetry` completely, and the pivot gizmo hides whenever `activeTool !== 'alchemy'`.
  - **Expected (Procreate Drawing Assist / Krita Multibrush / IbisPaint Symmetry):** Symmetry (mirror H/V and radial kaleidoscope) should work with *all* brushes and the eraser, and have a clear on-canvas guide line for the mirror axis(es), not just a lone center dot.

- [x] **Brush Panel Size slider has no effect & editing any built-in brush mutates defaults** — FIXED 2026-12-11: copy-on-write forks a custom brush before mutation; size slider syncs with the active brush; panel rebuilds live on external selection changes (`src/main.js`, `src/ui/components/brushPanel.js`) (`src/main.js:228,859-872`, `src/ui/components/brushPanel.js:120`)
  - `getEffectiveBrush()` overrides `base.size = sliderSizePx`, ignoring `brush.size` edited in Brush Panel -> Tip.
  - `updateBrush()` calls `Object.assign(brush, partial)` *before* checking `if (brush.builtin)`, mutating the shared `DEFAULT_BRUSHES` object in place AND spawning un-deletable `Brush*` copies on every slider touch.
  - **Fix:** Sync `sliderSizePx` <-> Brush Panel Size slider (and persist `sliderSizePx` / `sliderOpacity`); copy-on-write *before* mutating; add Delete / Reset for custom brushes. Increase max brush size beyond `128px` (e.g., `512px` or scaled to canvas size — 128px is tiny on 2048px/A4 canvases).

- [ ] **Eraser tool is hardcoded to a single soft tip and shares brush size/opacity** (`src/main.js:230-233`)
  - Switching between Brush and Eraser resets neither tool's independent size/opacity, and users cannot choose a hard/textured eraser or customize eraser properties.
  - **Fix:** Remember independent size/opacity for Brush vs Eraser (or allow toggling "Erase with current brush" like Krita/Procreate).

- [ ] **Brush Engine stroke accuracy bugs** (`src/engine/brushes/brushEngine.js`)
  - **Dirty rect misses bristles & velocity fan (`brushEngine.js:203`):** `expandDirty` uses `size * 0.5 + 2`, ignoring bristle spread (`size * 0.55 * (1 + fan)`). Undoing Fan Rake / Blocky Oil strokes leaves un-erased bristle artifacts outside the undo patch.
  - **Stroke tail lag (`brushEngine.js:79-82`):** With `smoothing > 0` (e.g. Ink Pen `0.5`), lifting the stylus/finger never catches up `_smoothX/_smoothY` to the final pointer position, so strokes end visibly short.
  - **First stamp angle jump (`brushEngine.js:94`):** Initial touchdown stamps at `moveAngle = 0` before direction is known, causing directional brushes (Chisel, Blocky Oil, Fan Rake) to leave a horizontal blotch at stroke start.
  - **Chisel nib spins wildly with mouse/touch (`brushEngine.js:150-163`):** Without stylus azimuth, chisel follows stroke tangent instead of holding a steady calligraphic nib angle.

- [ ] **Alchemy Scatter mode flickers violently, erases its own tail, and drops Arcs** (`src/engine/alchemy/alchemyEngine.js:240-247`, `src/engine/alchemy/alchemyShapes.js:75-126`)
  - `scatterShapes` calls `Math.random` on every `render()` frame (strobing all shapes) and slices `pts.slice(-40)` (making earlier shapes vanish mid-stroke). `arc` shapes are silently skipped in `tessellateScatter`. `MAX_VERTS = 4096` silently clips long strokes or high-axis kaleidoscope strokes. Alchemy also ignores the Size and Opacity edge sliders (`alchemyEngine.js:113`).
  - **Fix:** Generate scatter shapes incrementally per new point with a seeded RNG and accumulate them (or bake incrementally into `wetTexture`), honor `sliderOpacity` and `sliderSizePx`, and remove or implement `arc`.

- [ ] **Grid Snap teleports between intersections; perspective snap ignores twoPoint/vp2** (`src/engine/grid/gridSnap.js:19-57`)
  - Snapping every sample to the nearest 64px intersection turns freehand drawing into jagged staircase jumps between dots, and `snapPerspective` ignores `twoPoint`/`vp2` (which also has no UI to move vanishing points).
  - **Fix (descoped 2026-12-11):** Fix the `twoPoint`/`vp2` dead path and add VP repositioning UI. Full stroke-direction line-locking (Procreate Drawing Assist style) is intentionally OUT — high UX risk of over-snapping for a niche feature; revisit only if users ask.

- [ ] **Delete/Backspace key is an empty stub; no Clear Layer or Clear Selection action** (`src/main.js:585-589`, `src/ui/components/layersPanel.js:134-155`)
  - Pressing Delete/Backspace does nothing (`// delete key = clear active layer content selection-safe`), and Layers panel has no Clear Layer button (even though `layerManager.clearLayer` exists, and itself lacks undo capture).
  - **Fix:** Wire Delete/Backspace and a Clear button in Layers panel to erase within the active selection (or full layer if no selection) through the undo-tracked bake pipeline.

- [x] **Palm rejection setting is a no-op** — FIXED 2026-12-11 (batch 1): pen-seen session + setting blocks single-finger paint, gestures unaffected (`src/state/defaults.js:161`, `src/ui/components/layoutSettings.js:163-166`, `src/input/inputController.js`)
  - The toggle is stored in settings, but `InputController` never reads it. On iPad / Galaxy Tab / Surface with a stylus, resting a palm on the screen draws strokes.
  - **Fix:** When `palmRejection` is enabled and a `pen` event has been seen (or stylus-only draw mode is active), ignore single-finger `touch` drawing while keeping 2+ finger pan/zoom/rotate/undo gestures active.

- [ ] **Camera snap bugs: rotated 90° snaps back to 0°; flipped view snaps backwards** (`src/engine/camera.js:205-209,255,297`)
  - `snapZoomToFit` checks closeness to *multiples* of 90° (`offQuarter <= oneStep`), then hardcodes `this.rotation = 0` instead of `Math.round(turns) * quarter`, whipping 90°/180°/270° rotated canvases back upright.
  - `snapToEdges` and `snapZoomToFit` add `this.x += dx` directly without accounting for `this.flipX`, pushing flipped canvases *away* from the viewport edge.

- [x] **Right-click and middle-click start painting strokes** — FIXED 2026-12-11 (batch 1): non-left mouse buttons never start strokes; middle-drag pans the camera (`src/input/inputController.js:118-119`) (`src/input/inputController.js:52-99`)
  - `_onDown` does not check `e.button === 0` for mouse pointers. Right-clicking (or middle-click panning habit from Krita/Blender) draws a stroke.
  - **Fix:** Only start strokes on primary button (`e.button === 0`); optionally map middle-click drag to canvas pan.

- [x] ~~**No paper/background color**~~ — **DROPPED 2026-12-11** (user cherry-pick: out of scope). Dark checkerboard start stays; users fill a base layer manually.

---

## P2 — Mobile UX, Responsiveness & Layout Polish

Ergonomics, touch interaction, and responsive layout issues on phones and tablets.

- [~] **Top bar and QuickPill overlap/overflow on narrow phones (< 400px)** — PARTIAL 2026-12-12: QuickPill now scrolls horizontally when overflowing (`overflow-x: auto` + `touch-action: pan-x`, click suppression via native scroll behavior). TopPill/TopRight overlap and selectionGridBar collision still open. (`src/ui/styles/layout.css`)
  - `TopPill` (6 buttons = ~270px) + `TopRight` (2 buttons = ~94px) + insets = ~384px, causing overlap on 360px–390px phones (Galaxy S, iPhone SE/mini). `QuickPill` (8 buttons = ~358px) touches screen edges at `scaleFactor: 1.0` and overflows at `> 1.0`.
  - Enabling `selectionGridBar` (~400px centered at `top: 10px`) collides with both `TopPill` and `TopRight` on all screens under ~1150px wide.
  - **Fix:** Use responsive button sizing / tighter gaps on `< 480px`, move `selectionGridBar` below the top bar (`top: calc(62px + var(--sat))`) or into a contextual bottom strip, and ensure `pinnedStrip` never collides with vertical edge sliders.

- [x] **Mobile bottom sheets are too short (`35dvh`) and grip swipe-to-close is broken** — FIXED 2026-12-12: grip drag resizes live with 35/88dvh detents and drag-down dismiss (expanded height remembered per sheet), inflated grip hit target; picking surfaces narrowed with dead scroll space at the sides so sheet bodies scroll on mobile (`src/ui/components/sheetManager.js`, `src/ui/components/colorPicker.js`, `src/ui/styles/components.css`)
  - On phones, `35dvh` leaves only ~180px of scrollable body; the Color Picker SV box (`aspect-ratio: 1.35`) overflows it, and `touch-action: none` on `.tp-svbox` blocks scrolling the sheet to reach swatches.
  - `sheetManager.js` checks `if (dy > 60)` on `makeDraggable`'s *per-frame* delta instead of cumulative drag distance, so normal downward drags never close the sheet.
  - **Fix:** Increase mobile sheet `max-height` to `50dvh`–`55dvh` (or compact the SV box aspect ratio on small screens), and track cumulative `totalDy` in `sheetManager.js` (with live translateY feedback and snap-back/close on release).

- [x] ~~**No tap-outside-to-dismiss on sheets**~~ — **DECIDED: sheets stay open while painting, Procreate-style** (user decision 2026-12-11). Artists tweak brush settings while test-painting behind the panel; auto-closing would fight them.
  - Remaining real-estate problem is handled by the sheet-size fix above (compact sheets on small screens), NOT by auto-dismiss. No work needed here.

- [ ] **Replace jarring native `prompt()` / `confirm()` dialogs with inline UI** (`src/ui/components/galleryDrawer.js:31-32,65`, `src/ui/components/brushPanel.js:85`, `src/ui/components/layoutSettings.js:70`)
  - Custom canvas creation fires two sequential browser `prompt()` popups with no `canvasCap` validation (entering e.g. `10000` crashes WebGL). Native dialogs feel broken in installed PWAs and can be blocked in mobile WebViews.
  - **Fix:** Use clean inline inputs / confirmation controls inside the gallery/panel UI, and clamp custom canvas dimensions to `ctx.canvasCap` with a clear limit hint.

- [ ] **Missing live visual feedback during touch/gesture actions** (`src/ui/components/edgeSliders.js`, `src/main.js`)
  - Dragging the **Size** edge slider gives no on-canvas brush diameter preview circle (Procreate/IbisPaint/Heavypaint show a live ring at screen center or next to the slider).
  - Undo/Redo gestures, Copy/Save, Export completion/failure, and Flip View show no toast/status feedback.
  - Zoom/Rotation gives no transient badge (e.g., `100%`, `15°`) and no 1-tap reset-rotation affordance.
  - `edgeSliders` ignores the `autoFadeSliders: false` layout setting (`src/ui/uiRoot.js:191-222`).

- [ ] **Brush button on QuickPill always toggles the Brush sheet on every tap** (`src/ui/components/quickPill.js:24-27`)
  - Switching back from Eraser to Brush via the Brush button pops open the Brush sheet every single time, interrupting flow.
  - **Expected (Procreate / IbisPaint):** Tapping Brush when another tool is active should *select Brush*; tapping Brush *again* when already active should open/close the Brush sheet.

- [ ] **Magic Wand has no mobile controls for Tolerance or Contiguous mode** (`src/main.js:431`)
  - `tolerance: 32` is hardcoded and non-contiguous mode requires holding `Shift` (impossible on phones/tablets).
  - **Fix:** Expose Tolerance slider and Contiguous toggle in the contextual selection bar when Magic Wand is active.

---

## P3 — Desktop Workflow, Power-User Ergonomics & File I/O Accuracy

Features expected by desktop/tablet artists and export fidelity issues.

- [x] **Spacebar + drag to pan canvas is advertised in Help but not implemented** — FIXED 2026-12-11 (batch 1): setSpacePan wired, grab/grabbing cursor, middle-mouse drag pans too (`src/main.js:590`, `src/ui/components/helpPanel.js:51`)
  - `keys.onSpacePan = () => {}` is a no-op; holding Space and dragging paints instead of panning.
  - **Fix:** Wire Spacebar hold in `InputController` to pan via `camera.panBy(dx, dy)` and show a grab/grabbing cursor.

- [x] **Mouse scroll-wheel zoom & trackpad pinch-zoom are missing** — FIXED 2026-12-11 (batch 1): wheel listener zooms at cursor, ctrl+wheel faster for trackpads (`src/input/inputController.js`)
  - Desktop/laptop users cannot zoom with the scroll wheel or trackpad pinch (only `+`/`-` keyboard keys).
  - **Fix:** Add a `wheel` listener on `#tpaint-canvas` (`passive: false`): zoom around cursor via `camera.pinchAt(x, y, factor, 0)` (supporting Ctrl+wheel trackpad pinch as well as standard wheel zoom).

- [x] **Tablet calibration needs real tablet presets, unit conversion, mini-map visualization, rotation, and shortcut bands** — IMPLEMENTED 2026-12-11: canonical mm storage with inch display conversion, 12 screenless Wacom/Huion/XP-Pen presets, rotation-aware physical mini-map, proportional fit/alignment controls, and spare-edge shortcut bands with configurable tap/slider actions (`src/ui/components/tabletCalibration.js`, `src/input/tabletMapper.js`, `src/input/tabletPresets.js`, `src/input/tabletShortcuts.js`, `src/input/stylusRouter.js`)
  - **Units:** Active-area width/height inputs should accept either millimetres or inches, with a user-switchable unit toggle. Switching units must auto-convert the current numeric values (store canonical mm internally; display the selected unit).
  - **Presets:** Add a select for the 12 most common screenless drawing tablets used in 2025/2026 across XP-Pen, Huion, and Wacom. Selecting a preset fills width/height, but users can still override either dimension afterward for different devices or deliberately reduced/custom tablet areas.
  - **Mini-map:** Replace the current screen-only SVG with a physical-tablet mini-map showing the tablet outline, the mapped device-screen footprint, the active drawing area, tablet rotation, and unused regions. Important case: a tall phone connected to a large rotated tablet may fill tablet height while its width stays proportional to the phone aspect ratio, leaving unused tablet space on the right.
  - **Rotation:** Support rotating the tablet mapping/orientation (at minimum 0/90/180/270 degrees) so users can physically rotate a large tablet into a comfortable portrait/landscape orientation without breaking proportional mapping.
  - **Shortcut bands:** If leftover physical tablet space exceeds roughly 10 × 10 mm, let the user configure it as a shortcut band. Divide the band into start/mid/end zones; tapping the pen in a zone triggers a configurable shortcut, while drawing/dragging a line within a zone acts like a slider shortcut (e.g. pen width, pen opacity, colour saturation). Shortcut-band input must be classified in tablet space before screen remapping so it never paints in the drawing area.
  - **Why:** The existing visualization clamps overflow to the screen rectangle and cannot represent active areas larger than the device view, rotated tablets, or reusable spare tablet area.

- [ ] **Clipping masks are ignored in PNG/JPEG/WebP exports, thumbnails, navigator, and eyedropper** (`src/io/rasterIo.js:9-28`)
  - `compositeFlat()` creates fresh sprites without applying clipping masks (`layer.clipping`).
  - **Impact:** Artwork looks clipped on canvas, but exported images, gallery thumbnails, and eyedropper samples include unclipped overflow pixels.
  - **Fix:** Apply the same base-layer mask resolution from `LayerManager._applyClipping()` inside `compositeFlat()`.

- [ ] **PSD export drops hidden layers and omits clipping masks** (`src/io/psdExport.js:34-42`)
  - `if (!layer.visible) continue;` skips hidden layers entirely (making `hidden: !layer.visible` dead code), and `clipping: layer.clipping` is not passed to `ag-psd`.
  - **Fix:** Export hidden layers with `hidden: true` and pass `clipping: !!layer.clipping`.

- [ ] **Image import double-premultiplies alpha, causing dark fringes on transparent PNGs** (`src/main.js:1017-1035`)
  - `onImportImage` calls `premultiplyInPlace(pixels)` before `putImageData` (Canvas2D expects straight alpha), then calls `premultiplyInPlace(img.data)` a *second* time after scaling.
  - **Fix:** Remove the first `premultiplyInPlace(pixels)` before `putImageData` (only premultiply once right before `undoManager.writePatch`).

- [x] **`duplicateLayer` corrupts opacity and produces blank copies of hidden layers** — FIXED 2026-12-11: duplication now renders through a neutral unparented stamp sprite, preserving raw pixels regardless of source opacity, visibility, blend mode, or clipping state (`src/engine/layerManager.js`)
  - Rendering `src.sprite` into `copy.texture` applies `src.sprite.alpha`, `src.sprite.visible`, and `src.sprite.blendMode` during the copy, baking opacity twice (`0.5 * 0.5 = 0.25`) and producing empty pixels when `src.visible === false`.
  - **Fix:** Temporarily render `src.sprite` with `visible = true`, `alpha = 1`, `blendMode = 'none'` (or use a dedicated unparented copy sprite).

- [x] **Cannot rename artworks or rename layers** — FIXED 2026-12-11: inline edit inputs are available from layer rows and gallery artwork cards, with IndexedDB metadata persistence for artwork names (`src/ui/components/layersPanel.js`, `src/ui/components/galleryDrawer.js`, `src/storage/persistence.js`)
  - `layerManager.setLayerProps` supports `name`, and persistence stores `docName`, but there is no UI anywhere to rename a layer or an artwork.
  - **Fix:** Allow double-tap / edit icon on layer name and artwork title to rename inline.

- [x] **Color Picker workflow gaps** — FIXED 2026-12-11: compact hex input with validation, live external eyedropper synchronization, and H/S/L channel sliders (`src/ui/components/colorPicker.js`, `src/engine/brushes/colorMath.js`, `src/ui/uiRoot.js`, `src/main.js`)
  - No Hex input field (copy/paste hex codes). If the Color sheet is open while using Alt+click eyedropper, the picker UI stays stale and doesn't update to the sampled color.
  - **Fix (scoped 2026-12-11):** Add a compact hex input + sync the open picker when `setColor()` is called. Recent-colors row, previous-vs-new comparison swatch, and custom swatch saving are OUT (cherry-pick decision).

- [x] **Desktop HUD ring & Alt/Right-drag brush sizing is dead code** — FIXED 2026-12-11: removed the unwired HUD-ring DOM, exports, CSS, and stale Alt/Right-drag references rather than shipping a second hidden sizing gesture (`src/ui/components/edgeSliders.js`, `src/ui/styles/components.css`)
  - `showHud` / `hideHud` and `.tp-hud-ring` are built and mounted but never wired. Either wire Alt+Right-drag (horizontal = size, vertical = opacity) like Photoshop/Krita, or remove the dead DOM/CSS.

- [x] **Selection additive/subtractive modes aren't exposed** — FIXED 2026-12-11: rectangle/lasso marquees support Replace/Add/Subtract through a contextual mobile segmented control plus desktop Shift/Alt release modifiers (`src/engine/selection/selectionManager.js`, `src/ui/components/selectionGridBar.js`, `src/input/inputController.js`, `src/main.js`)
  - `selectRect` and `selectLasso` already support `{ additive }`, but `finishMarquee` never passes `shiftKey` (and there is no mobile Add/Replace/Subtract toggle).

---

## P4 — Performance, Stability, Memory Leaks & Code Hygiene

- [x] **Heavy main-thread GPU stalls after every stroke from full-res `gl.readPixels` thumbnailing** — FIXED 2026-12-11: thumbnails are dirty-layer scoped and GPU-downscaled into 44×44 readbacks; navigator/gallery preview compositing now uses small GPU targets instead of full-resolution readbacks (`src/main.js`, `src/io/rasterIo.js`)
  - `refreshLayerThumbsSoon()` runs 900ms after every stroke and calls `textureToCanvas` (full-resolution `gl.readPixels` + CPU unpremultiply) for **every layer in the stack**, even unchanged ones. On mobile with 5 layers at 2048×2048, that stalls the main thread reading 80MB+ of pixels.
  - **Fix:** Only refresh the modified layer's thumbnail, and downsample on the GPU into a tiny 44×44 `RenderTexture` before calling `gl.readPixels` (reducing readback by ~2,000×). Do the same GPU downsample for `refreshNavigatorSoon` (112×112).

- [x] **Event listener, DOM node, and ObjectURL memory leaks** — FIXED 2026-12-11 (batch 2): pivot destroy() per document, colorPicker self-cleaning drag listeners, gallery thumb URLs revoked per render, marqueeGraphics+selectDrag reset in setupDocument
  - `createPivotGizmo()` (`src/main.js:147,178-216`) appends a new DOM element and registers two `window` listeners on every `setupDocument()` call without cleaning up the previous document's gizmo/listeners.
  - `colorPicker.js` (`src/ui/components/colorPicker.js:115-119`) registers 6 `window` pointer listeners every time the Color sheet opens and never removes them on close.
  - `listArtworks()` (`src/main.js:1131`) creates `URL.createObjectURL(blob)` on every gallery open/refresh and never calls `URL.revokeObjectURL`.
  - `marqueeGraphics` (`src/main.js:368-373`) is never reset when `setupDocument()` calls `ctx.overlayContainer.removeChildren()`, so after switching artworks, **marquee preview stops rendering** because the stale `marqueeGraphics` is no longer in `overlayContainer`! *(Note: functional bug on doc switch — reset `marqueeGraphics = null` in `setupDocument`.)*

- [x] **No WebGL context-loss recovery** — FIXED 2026-12-11: context loss pauses input/rendering/persistence, shows a non-destructive recovery banner, and restores the newest IndexedDB autosave after browser recovery (`src/engine/appContext.js`, `src/main.js`)
  - `tpaint:context-lost` is dispatched on `webglcontextlost`, but nothing listens for it or `webglcontextrestored`. Mobile browsers frequently drop WebGL contexts when backgrounded.
  - **Fix:** Listen for `tpaint:context-lost`, display a non-destructive recovery banner, and reload the persisted artwork from IndexedDB on `webglcontextrestored` (or offer a 1-tap reload).

- [x] **Invalid nested `<button>` HTML & missing accessibility basics** — FIXED 2026-12-11: brush preset cards are keyboard-operable `role="button"` containers (gallery cards already were), with `:focus-visible` outlines plus `aria-pressed`/`aria-selected` state on toggles, segmented controls, and tabs (`src/ui/components/brushPanel.js`, `src/ui/styles/components.css`, `src/ui/dom.js`)
  - Gallery cards and brush preset cells nest `<button>` action icons inside an outer `<button>`, which is invalid HTML and causes inconsistent click/focus behavior across browsers.
  - Add `:focus-visible` outlines and `aria-pressed` on toggle buttons.

- [x] **Code cleanup & bundle follow-ups** — FIXED 2026-12-11: duplicate persistence assignments and the dead line-tool icon removed; Pixi environment-extension stubs eliminate unreachable `browserAll`/`webworkerAll` chunks while fflate/ag-psd stay lazy; requested undo/structural/pinch/multitouch e2e coverage is present; production startup network audit confirms only the entry JS chunk loads before interaction (`build/vite-plugin-pixi-webgl-only.js`, `tests/e2e/features.mjs`, `tests/e2e/gestures.mjs`)
  - Remove duplicate `persistence.encodeLayer` and `persistence.getDirtyLayers` assignments (`src/main.js:686-703`).
  - Remove dead `line-tool` icon (shift-constrain straight lines DROPPED 2026-12-11, cherry-pick decision).
  - Audit the secondary ~100KB gz Pixi chunk (`browserAll`/`webworkerAll` dynamic imports) noted in `AGENTS.md`.
  - Add E2E coverage for Undo/Redo visual rendering, structural layer undo (delete/merge/reorder + redo + undo again), pinch-cancel stroke discard, and multi-finger tap gestures.

- [x] **Undo memory pressure on large canvases** — FIXED 2026-12-11: undo/redo pixel payloads are byte-estimated and oldest history evicted beyond a device-memory-derived budget (96–200MiB, default 160MiB), independent of the stroke-count cap (`src/engine/undoManager.js`)
  - A full-screen stroke on a 2048² canvas is ~32MB per undo entry (before+after pixels); 10 entries of big strokes can approach 300MB+ in RAM. Mobile browsers kill tabs well before that.
  - **Fix:** Cap total undo buffer bytes (evict oldest beyond budget, e.g. 150–200MB or a fraction of `navigator.deviceMemory`), independent of the stroke-count cap; consider downscaled or delta compression later.
