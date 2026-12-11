# tpaint Audit & Prioritized TODO

Comprehensive audit of tpaint against standard desktop & mobile painting workflows (Procreate, IbisPaint X, Infinite Painter, Heavypaint, Photoshop, Krita) across **tool accuracy**, **workflow/UX**, **UI polish**, **mobile-friendliness**, **responsiveness**, and **reliability** — scoped strictly to existing features and core painting ergonomics.

---

## P0 — Critical Bugs & Broken Core Workflows

These are active bugs that break basic painting, trap users, lose work, or crash.

- [ ] **Undo / Redo & Layer changes do not trigger canvas re-render** (`src/main.js:169-172`, `src/engine/layerManager.js:22,91`)
  - `doc.undoManager.onChange` never calls `requestRender()`, and `layerManager.onStackRender` is never wired in `main.js`.
  - **Impact:** Pressing Undo/Redo, toggling layer visibility, changing layer opacity/blend mode, reordering, clipping, duplicating, merging, or deleting layers leaves the canvas visually frozen until the user paints or pans.
  - **Fix:** Call `requestRender()` inside `doc.undoManager.onChange` and wire `layerManager.onStackRender = () => { requestRender(); refreshNavigatorSoon(); }`.

- [ ] **2-finger Undo, 3-finger Redo, and 4-finger Zen tap gestures are completely unreachable** (`src/input/gestureRecognizer.js:112-135`)
  - In `pointerUp`, `const count = this._touches.size` is read right before deleting the lifting pointer, and then checked inside `if (this._touches.size === 0)` for `count >= 2`. When the last finger lifts, `count` can only ever be `1`.
  - **Impact:** All multi-finger tap shortcuts advertised in Help & tooltips are 100% broken on touch devices.
  - **Fix:** Track `peakTouchCount` and `gestureStartTime` / max movement across the whole multi-touch sequence (from 0 -> N -> 0 fingers), and evaluate tap count against `peakTouchCount` when `_touches.size === 0`.

- [ ] **Mobile Zen Mode permanently traps touch users** (`src/ui/styles/layout.css:141-145`, `src/ui/uiRoot.js:225-230`)
  - `#ui-stage.zen .tp-widget` sets `pointer-events: none` on all widgets including the Zen button. With 4-finger tap broken (and often intercepted by Android/iPadOS system gestures anyway), mobile users cannot exit Zen mode without reloading.
  - **Fix:** Keep a subtle, low-opacity floating exit pill/corner button visible (or tap-to-reveal) during Zen mode, matching Procreate/IbisPaint fullscreen behavior.

- [ ] **Cancelled strokes on 2-finger pinch still bake onto the canvas** (`src/input/inputController.js:57-65`, `src/main.js:319-350`)
  - Putting a second finger down emits `onStrokeEnd({ cancelled: true })`, but `strokeEnd` ignores `cancelled` and flushes + bakes the accidental 1-finger stroke anyway.
  - **Impact:** Nearly every real-world pinch-to-zoom on mobile paints a stray dot/line before zooming.
  - **Fix:** When `cancelled` is true in `strokeEnd`, discard the wet buffer (`bakePipeline.clearWet()`), reset `brushEngine`/`alchemyEngine` and `undoManager.endStrokeCapture()`, hide `wetSprite`, and return without baking.

- [ ] **Touch long-press Eyedropper paints a stray dot onto the canvas** (`src/input/inputController.js:90-92`, `src/input/gestureRecognizer.js:142-149`, `src/main.js:541-545`)
  - Single-finger `pointerdown` immediately stamps onto the wet layer; holding 480ms triggers `onEyedropper`, and lifting still calls `strokeEnd` and bakes the dot.
  - **Fix:** When `onEyedropper` fires, cancel the active wet stroke (same discard path as pinch-cancel) and suppress baking on `pointerup`. Add a visible color-sampling loupe/ring above the finger so users can see the exact sampled color.

- [ ] **Layers list renders upside down (double-reversal bug)** (`src/ui/components/layersPanel.js:15-18`, `src/ui/styles/components.css:451-456`)
  - `layersPanel.js` iterates `layers` in reverse (`length - 1` down to `0`) so the top layer is appended first, then `.tp-layer-list` applies `flex-direction: column-reverse`, reversing it back so **Layer 1 (bottom) appears at the top**.
  - **Impact:** Backwards from every painting app (Photoshop, Procreate, Krita, IbisPaint) and inverts the drag-to-reorder math (`startIndex - rows` moves layers opposite to finger direction).
  - **Fix:** Change `.tp-layer-list` to `flex-direction: column`.

- [ ] **Undo -> Redo -> Undo on Layer Delete or Merge crashes the app** (`src/engine/undoManager.js:252-266`)
  - Redoing `layer-delete-inverse` or `layer-merge-inverse` pushes an entry with `snapshot: null, pixels: null, noRestore: true`. Undoing again passes `null` to `insertRestoredLayer(snapshot, ...)` and throws `TypeError: Cannot read properties of null (reading 'name')`.
  - **Fix:** Re-capture layer metadata and pixels (or retain the original snapshot/pixels) when converting inverse entries back to undo entries. Also preserve full layer metadata (`name`, `opacity`, `blendMode`, `alphaLock`, `clipping`) on `layer-add-inverse` so redoing a duplicated layer doesn't strip its properties.

- [ ] **Dragging Layer Opacity slider destroys the entire Undo history** (`src/ui/components/layersPanel.js:115-118`)
  - Every `input` tick during a slider drag calls `setLayerProps` with `recordUndo: true`, pushing 30–60 entries and evicting the entire 10-step undo stack. Same issue for `reorderLayer` firing on every row crossed (`layersPanel.js:88`).
  - **Fix:** Apply live preview with `{ recordUndo: false }` during `input`/drag, and commit a single undo entry (`before` -> `after`) on `change`/`pointerup`.

- [ ] **Undo/Redo and Layer structural edits never trigger autosave** (`src/main.js:169-172`, `src/ui/components/layersPanel.js`)
  - Only `strokeEnd` and `fillActiveLayer` call `persistence.scheduleSave(...)`. Undoing strokes or adding/deleting/reordering/merging/toggling layers is silently lost on page reload.
  - **Fix:** Schedule persistence saves on undo/redo and on all `LayerManager` structural/property mutations.

- [ ] **Mobile users get trapped in active selections (no Deselect button in Phone Thumb Mode)** (`src/state/defaults.js:93`, `src/ui/components/quickPill.js:44`)
  - `QuickPill` exposes `select-rect`, but `selectionGridBar` (which holds Deselect, Invert, Lasso, Magic Wand) is hidden by default in `phone-thumb` layout. Once a phone user draws a selection, there is no visible way to clear it or switch selection tools.
  - **Fix:** Automatically show a compact contextual selection action bar (Deselect, Invert, Clear, Fill, Rect/Lasso/Wand switcher) whenever a selection is active or a selection tool is selected.

---

## P1 — High-Impact Tool Accuracy & Workflow Parity

Core painting/editing behavior that does not match how artists expect tools to work.

- [ ] **Live stroke preview (`wetSprite`) ignores layer z-order, blend mode, opacity, clipping, alpha lock, and selection** (`src/engine/bakePipeline.js:87-91`, `src/main.js:293-296`)
  - `wetSprite` is permanently appended at the top of `layersContainer` with `alpha: 1` and `blendMode: 'normal'` (or `'erase'`).
  - **Impact:** Painting on a lower layer draws *over* upper layers until release; erasing visually erases through *all* layers until release; painting inside a selection or with Alpha Lock spills outside until release; painting on a 30% Multiply layer previews at 100% Normal then jumps on release.
  - **Fix:** Position `wetSprite` immediately above the active layer, match active layer `opacity` and `blendMode` (for normal strokes), and mask live preview by selection / alpha lock (or composite active layer + wet via a lightweight preview pass). Block or warn when attempting to paint on a hidden layer.

- [ ] **Opacity slider behaves like Flow (accumulates to 100% in one stroke)** (`src/engine/brushes/brushEngine.js:166-168`, `src/main.js:229,296`)
  - Per-stamp alpha is multiplied by `sliderOpacity` and blended onto `wetTexture` (`clear: false`), so overlapping stamps at `spacing: 0.08` build up to near-100% opacity even when the Opacity slider is set to 25%.
  - **Expected (Procreate / Photoshop / Krita / IbisPaint):** **Opacity** caps the maximum opacity of the entire stroke (applied to `wetSprite.alpha` and during `bake()`), while per-stamp buildup is **Flow**.
  - **Fix:** Apply stroke opacity at the wet-buffer composite/bake boundary (and let `pressureOpacity` / brush flow control per-stamp buildup).

- [ ] **Fill tool is a full-canvas flat fill, not a Paint Bucket (flood fill)** (`src/main.js:432-454`)
  - Tapping the canvas with the Fill (`G`) tool fills the entire canvas (or active selection) regardless of existing linework/colors, even though `floodFill()` already exists in `src/engine/selection/magicWand.js`.
  - **Expected:** Tapping an enclosed region with Fill should flood-fill contiguous matching pixels (with tolerance and optional gap/reference handling) within any active selection, while respecting Alpha Lock. (Keep a separate "Fill Layer" action in Layers panel if desired.)

- [ ] **Symmetry does not work with regular Brushes or Eraser (Alchemy-only)** (`src/main.js:257-261,598,671`)
  - `stampSymmetryFanout` in `main.js` is dead code; `BrushEngine` ignores `symmetry` completely, and the pivot gizmo hides whenever `activeTool !== 'alchemy'`.
  - **Expected (Procreate Drawing Assist / Krita Multibrush / IbisPaint Symmetry):** Symmetry (mirror H/V and radial kaleidoscope) should work with *all* brushes and the eraser, and have a clear on-canvas guide line for the mirror axis(es), not just a lone center dot.

- [ ] **Brush Panel Size slider has no effect & editing any built-in brush mutates defaults** (`src/main.js:228,859-872`, `src/ui/components/brushPanel.js:120`)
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

- [ ] **Grid Snap teleports between intersections instead of snapping along grid lines** (`src/engine/grid/gridSnap.js:19-57`)
  - Snapping every sample to the nearest 64px intersection turns freehand drawing into jagged staircase jumps between dots, and `snapPerspective` ignores `twoPoint`/`vp2` (which also has no UI to move vanishing points).
  - **Expected (Procreate Drawing Assist / Sketchbook):** Lock strokes to the nearest grid *line* / axis (horizontal, vertical, 30°/60° iso, or ray toward VP1/VP2) once stroke direction is established.

- [ ] **Delete/Backspace key is an empty stub; no Clear Layer or Clear Selection action** (`src/main.js:585-589`, `src/ui/components/layersPanel.js:134-155`)
  - Pressing Delete/Backspace does nothing (`// delete key = clear active layer content selection-safe`), and Layers panel has no Clear Layer button (even though `layerManager.clearLayer` exists, and itself lacks undo capture).
  - **Fix:** Wire Delete/Backspace and a Clear button in Layers panel to erase within the active selection (or full layer if no selection) through the undo-tracked bake pipeline.

- [ ] **Palm rejection setting is a no-op** (`src/state/defaults.js:161`, `src/ui/components/layoutSettings.js:163-166`, `src/input/inputController.js`)
  - The toggle is stored in settings, but `InputController` never reads it. On iPad / Galaxy Tab / Surface with a stylus, resting a palm on the screen draws strokes.
  - **Fix:** When `palmRejection` is enabled and a `pen` event has been seen (or stylus-only draw mode is active), ignore single-finger `touch` drawing while keeping 2+ finger pan/zoom/rotate/undo gestures active.

- [ ] **Camera snap bugs: rotated 90° snaps back to 0°; flipped view snaps backwards** (`src/engine/camera.js:205-209,255,297`)
  - `snapZoomToFit` checks closeness to *multiples* of 90° (`offQuarter <= oneStep`), then hardcodes `this.rotation = 0` instead of `Math.round(turns) * quarter`, whipping 90°/180°/270° rotated canvases back upright.
  - `snapToEdges` and `snapZoomToFit` add `this.x += dx` directly without accounting for `this.flipX`, pushing flipped canvases *away* from the viewport edge.

- [ ] **Right-click and middle-click start painting strokes** (`src/input/inputController.js:52-99`)
  - `_onDown` does not check `e.button === 0` for mouse pointers. Right-clicking (or middle-click panning habit from Krita/Blender) draws a stroke.
  - **Fix:** Only start strokes on primary button (`e.button === 0`); optionally map middle-click drag to canvas pan.

- [ ] **No paper/background color — blank canvases start as dark checkerboard** (`src/engine/appContext.js:63-76`, `src/engine/layerManager.js:60-68`)
  - Starting on a dark gray checkerboard makes dark pencils/ink nearly invisible until the user manually creates and fills a white layer.
  - **Expected (Procreate / IbisPaint / Krita / Heavypaint):** Provide a toggleable Background/Paper color layer (default white or warm light gray, with checkerboard when hidden for transparent PNG work).

---

## P2 — Mobile UX, Responsiveness & Layout Polish

Ergonomics, touch interaction, and responsive layout issues on phones and tablets.

- [ ] **Top bar and QuickPill overlap/overflow on narrow phones (< 400px)** (`src/ui/styles/layout.css:155-201`, `src/ui/styles/components.css:11-36`)
  - `TopPill` (6 buttons = ~270px) + `TopRight` (2 buttons = ~94px) + insets = ~384px, causing overlap on 360px–390px phones (Galaxy S, iPhone SE/mini). `QuickPill` (8 buttons = ~358px) touches screen edges at `scaleFactor: 1.0` and overflows at `> 1.0`.
  - Enabling `selectionGridBar` (~400px centered at `top: 10px`) collides with both `TopPill` and `TopRight` on all screens under ~1150px wide.
  - **Fix:** Use responsive button sizing / tighter gaps on `< 480px`, move `selectionGridBar` below the top bar (`top: calc(62px + var(--sat))`) or into a contextual bottom strip, and ensure `pinnedStrip` never collides with vertical edge sliders.

- [ ] **Mobile bottom sheets are too short (`35dvh`) and grip swipe-to-close is broken** (`src/ui/styles/components.css:128`, `src/ui/components/sheetManager.js:34-38`)
  - On phones, `35dvh` leaves only ~180px of scrollable body; the Color Picker SV box (`aspect-ratio: 1.35`) overflows it, and `touch-action: none` on `.tp-svbox` blocks scrolling the sheet to reach swatches.
  - `sheetManager.js` checks `if (dy > 60)` on `makeDraggable`'s *per-frame* delta instead of cumulative drag distance, so normal downward drags never close the sheet.
  - **Fix:** Increase mobile sheet `max-height` to `50dvh`–`55dvh` (or compact the SV box aspect ratio on small screens), and track cumulative `totalDy` in `sheetManager.js` (with live translateY feedback and snap-back/close on release).

- [ ] **No tap-outside-to-dismiss on sheets** (`src/ui/components/sheetManager.js`)
  - Tapping the canvas to start painting while a sheet (Brush, Color, Layers) is open leaves the sheet covering the bottom/side of the canvas.
  - **Expected (Procreate / IbisPaint):** Auto-close open sheets when the user starts a canvas stroke (unless pinned/floating on desktop).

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

- [ ] **Spacebar + drag to pan canvas is advertised in Help but not implemented** (`src/main.js:590`, `src/ui/components/helpPanel.js:51`)
  - `keys.onSpacePan = () => {}` is a no-op; holding Space and dragging paints instead of panning.
  - **Fix:** Wire Spacebar hold in `InputController` to pan via `camera.panBy(dx, dy)` and show a grab/grabbing cursor.

- [ ] **Mouse scroll-wheel zoom & trackpad pinch-zoom are missing** (`src/input/inputController.js`)
  - Desktop/laptop users cannot zoom with the scroll wheel or trackpad pinch (only `+`/`-` keyboard keys).
  - **Fix:** Add a `wheel` listener on `#tpaint-canvas` (`passive: false`): zoom around cursor via `camera.pinchAt(x, y, factor, 0)` (supporting Ctrl+wheel trackpad pinch as well as standard wheel zoom).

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

- [ ] **`duplicateLayer` corrupts opacity and produces blank copies of hidden layers** (`src/engine/layerManager.js:184-202`)
  - Rendering `src.sprite` into `copy.texture` applies `src.sprite.alpha`, `src.sprite.visible`, and `src.sprite.blendMode` during the copy, baking opacity twice (`0.5 * 0.5 = 0.25`) and producing empty pixels when `src.visible === false`.
  - **Fix:** Temporarily render `src.sprite` with `visible = true`, `alpha = 1`, `blendMode = 'none'` (or use a dedicated unparented copy sprite).

- [ ] **Cannot rename artworks or rename layers** (`src/ui/components/layersPanel.js:58`, `src/ui/components/galleryDrawer.js:55`)
  - `layerManager.setLayerProps` supports `name`, and persistence stores `docName`, but there is no UI anywhere to rename a layer or an artwork.
  - **Fix:** Allow double-tap / edit icon on layer name and artwork title to rename inline.

- [ ] **Color Picker workflow gaps** (`src/ui/components/colorPicker.js`, `src/main.js:475-479`)
  - No Hex input field (copy/paste hex codes), no recent colors strip, no previous-vs-new color swatch comparison, and no way to save custom swatches.
  - If the Color sheet is open while using Alt+click eyedropper, the picker UI stays stale and doesn't update to the sampled color.
  - **Fix:** Sync open color picker when `setColor()` is called; add a compact hex input, recent colors row, and "+" add-swatch button.

- [ ] **Desktop HUD ring & Alt/Right-drag brush sizing is dead code** (`src/ui/components/edgeSliders.js:79-91`)
  - `showHud` / `hideHud` and `.tp-hud-ring` are built and mounted but never wired. Either wire Alt+Right-drag (horizontal = size, vertical = opacity) like Photoshop/Krita, or remove the dead DOM/CSS.

- [ ] **Selection additive/subtractive modes aren't exposed** (`src/engine/selection/selectionManager.js:127,145`, `src/main.js:392-416`)
  - `selectRect` and `selectLasso` already support `{ additive }`, but `finishMarquee` never passes `shiftKey` (and there is no mobile Add/Replace/Subtract toggle).

---

## P4 — Performance, Stability, Memory Leaks & Code Hygiene

- [ ] **Heavy main-thread GPU stalls after every stroke from full-res `gl.readPixels` thumbnailing** (`src/main.js:826-840`)
  - `refreshLayerThumbsSoon()` runs 900ms after every stroke and calls `textureToCanvas` (full-resolution `gl.readPixels` + CPU unpremultiply) for **every layer in the stack**, even unchanged ones. On mobile with 5 layers at 2048×2048, that stalls the main thread reading 80MB+ of pixels.
  - **Fix:** Only refresh the modified layer's thumbnail, and downsample on the GPU into a tiny 44×44 `RenderTexture` before calling `gl.readPixels` (reducing readback by ~2,000×). Do the same GPU downsample for `refreshNavigatorSoon` (112×112).

- [ ] **Event listener, DOM node, and ObjectURL memory leaks**
  - `createPivotGizmo()` (`src/main.js:147,178-216`) appends a new DOM element and registers two `window` listeners on every `setupDocument()` call without cleaning up the previous document's gizmo/listeners.
  - `colorPicker.js` (`src/ui/components/colorPicker.js:115-119`) registers 6 `window` pointer listeners every time the Color sheet opens and never removes them on close.
  - `listArtworks()` (`src/main.js:1131`) creates `URL.createObjectURL(blob)` on every gallery open/refresh and never calls `URL.revokeObjectURL`.
  - `marqueeGraphics` (`src/main.js:368-373`) is never reset when `setupDocument()` calls `ctx.overlayContainer.removeChildren()`, so after switching artworks, **marquee preview stops rendering** because the stale `marqueeGraphics` is no longer in `overlayContainer`! *(Note: functional bug on doc switch — reset `marqueeGraphics = null` in `setupDocument`.)*

- [ ] **No WebGL context-loss recovery** (`src/engine/appContext.js:79-83`)
  - `tpaint:context-lost` is dispatched on `webglcontextlost`, but nothing listens for it or `webglcontextrestored`. Mobile browsers frequently drop WebGL contexts when backgrounded.
  - **Fix:** Listen for `tpaint:context-lost`, display a non-destructive recovery banner, and reload the persisted artwork from IndexedDB on `webglcontextrestored` (or offer a 1-tap reload).

- [ ] **Invalid nested `<button>` HTML & missing accessibility basics** (`src/ui/components/galleryDrawer.js:52-71`, `src/ui/components/brushPanel.js:51-70`)
  - Gallery cards and brush preset cells nest `<button>` action icons inside an outer `<button>`, which is invalid HTML and causes inconsistent click/focus behavior across browsers.
  - Add `:focus-visible` outlines and `aria-pressed` on toggle buttons.

- [ ] **Code cleanup & bundle follow-ups**
  - Remove duplicate `persistence.encodeLayer` and `persistence.getDirtyLayers` assignments (`src/main.js:686-703`).
  - Remove dead `line-tool` icon/comment or implement Shift-click straight-line brush mode.
  - Audit the secondary ~100KB gz Pixi chunk (`browserAll`/`webworkerAll` dynamic imports) noted in `AGENTS.md`.
  - Add E2E coverage for Undo/Redo visual rendering, structural layer undo (delete/merge/reorder + redo + undo again), pinch-cancel stroke discard, and multi-finger tap gestures.
