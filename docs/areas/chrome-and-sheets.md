# Chrome, sheets and keyboards

Screen chrome, bottom navigation, dialogs, focus mode, visual viewport handling and ambient cover washes.

## Key files

- `src/components/pill-dock.tsx` — universal 54 px bottom pill, Shape-shifter inline panels (`Search`, `Sort`, `View`, `Audio`), inset shelf and active mode bars.
- `src/components/ui.tsx` — `PillSheet` native `<dialog>`, shared controls and icons.
- `src/components/discard-guard.tsx` — asks before a sheet with typed text is dismissed.
- `src/components/use-drag-reorder.ts`, `src/lib/reorder.ts` — drag and keyboard reordering for any list (setlists, Settings).
- `src/components/toast.tsx` — shelf toast renderer (`ShelfToastContent`) and floating fallback.
- `src/components/use-visual-viewport.ts` — shared visual-viewport tracking and keyboard glide.
- `src/components/cover-wash.tsx`, `src/lib/cover-colours.ts` — sampled ambient colour washes.
- `src/lib/motion.ts` — spring and sheet-swap constants.
- `src/app/chrome.css` — screen chrome tokens and styles.

## Invariants

- **Editorial headers:** No stacked global `.topbar`. Home shows the `DrumCharter` wordmark; collection and detail pages show only their title and metadata. Closing the shared menu or its creation dialog returns focus to the menu button that opened it.
- **One visual language:** Flat layout on `#08080c`. No floating cards or drop shadows except Home's Latest cover, setlist cover stacks and Home's rounded setlist rows. Use `1px` borders only for interactive controls, not sections or pages.
- **Selection language:** Discrete choices share `--selection-fill`, `--selection-ink` and `--selection-radius`. Keep musical highlights, cue colours and primary actions visually distinct from selection states.
- **Bottom pill (`PillDock`):** A stationary left anchor (`Menu`, `Back`, `Previous` or `Exit gig mode`) morphs into `Back` when a Shape-shifter panel opens. Keep inactive panels mounted and `inert`. Active modes (`Reorder`, `Focus`, `Edit cues`, sheet scaling) replace the idle bar in place. It never moves during a page change: nothing in `.route-stage` may widen the page while it slides, or mobile browsers zoom out and drop every fixed control.
- **Inset shelf:** Holds secondary controls and status only (Gig link, Play transport / gig count-in, `Aa` text-size scrub, the mixer, `Screen awake`, `Next` status) plus toasts. Never place primary actions in the shelf.
- **Living pill (`PillSheet`):** All modals and drawers use `PillSheet` (`<dialog>`). Top content holds read-only headers, inputs or lists; the bottom 54 px bar holds the bottom-left dismiss (`×`) anchor and all sheet actions. Resting `PillDock` hides automatically while any sheet is open.
- **Stacked sheets:** One sheet surface shows at a time. A sheet opened over another morphs out of it and, on closing, back into it with the same hand-off as a replacement. The sheet beneath stays mounted but unseen (`data-covered`), so its draft, focus and scroll survive. Closing a stacked sheet calls `onClose` and `onAfterClose` at once, so anything they open or close joins the same morph. The dock returns only after the last sheet closes.
- **Closing:** Every sheet leaves at once: `onClose` and `onAfterClose` run as the close starts, and an inert copy plays the animation (`closeSheetCopy`), so the page takes the next tap straight away. An open modal dialog makes the page inert, so never hold one open for its own exit. A repeat tap on the same spot within 300 ms is dropped, unless something else was tapped in between. Every part of the close runs on one clock (`runPillCloseMorph`, `SHEET_LANDING`): the body and actions fade first, the `×` stays, and the dock returns beneath the copy just before the two meet. Toasts wait for that landing (`useModalOpen`), not for the dialog to go.
- **Menus in sheets:** A popup opened from a sheet (`usePopup`) keeps within its sides, and closes when a swipe of the sheet starts (`SHEET_DRAG`). A sheet body never scrolls sideways: wide content scrolls in a row of its own.
- **Controls that stay put in a sheet** go in `PillSheet`'s `footer`, between the scrolling body and the bar. Anything `position: sticky` in the body bounces with it at the end of a scroll on iOS, and covers the scroll bar.
- **Nothing typed is lost silently:** A sheet that holds unsaved text uses `useDiscardGuard`, and anything a tap removes offers Undo that puts it back in its place with its notes.
- **Sheet-to-sheet & cross-route morphs:** Replacing one open sheet with another on the same page hands off via an inert ghost so the backdrop, `×` and bar never replay their entrances; unmount the outgoing sheet in the same render (or call `close({ swap: true })`) and preload lazy target sheets when a menu opens. Route changes close an open sheet over the incoming page into its dock.
- **A double tap stops at the sheet it closes:** What is beneath a sheet, the page or another sheet, takes taps as soon as the close starts, so `ignoreDoubleTap` drops a repeat on the same spot for a moment. It runs where every sheet leaves, in `useDialogLifecycle`'s cleanup, and where a `PillSheet` turns to another page of its own, so give each page its own `morphKey` (or `pageKey`). A tap anywhere else is always meant, and so is any press that is not a tap (a key, a screen reader, `click()`). Browser tests that press something in the place of a button that just closed a sheet wait with `seeWhatIsThere`.
- **Focus mode:** Collapses the header, hides Search/audio/BPM, keeps the focus toggle reachable in Chart and Gig pills, and persists across gig navigation via `?focus=1`. `Escape` closes an open selector or dialog before leaving focus. A row that goes away in focus uses `.fold`, so the chart moves once, with the header. Notices about work left behind (`KeptWork`) stay out of focus, Gig view and the full-screen play view.

## Non-obvious gotchas

- **iOS Safari keyboards:** Do not rely on `100dvh` alone. Only a focused text field may move fixed controls (otherwise Safari toolbar changes would bounce the pill). Focus dock and sheet inputs synchronously in the initiating gesture (`flushSync` + `focusInPlace`, 16 px font to prevent zoom). The live keyboard height limit must override spring headroom on the same frame as the bottom inset changes. Reveal a focused field against the available height at rest as the keyboard rises, so the growing sheet never scrolls to fit a pill-sized body or waits until landing to show the field. With the keyboard up, prevent action presses from stealing focus on `mousedown` so the target stays put until the native click. When the keyboard itself moves the sheet during a tap, the browser would click whatever slid under the finger, so `useVisualViewport` presses the button the finger went down on. Cancelling `pointerdown` can swallow WebKit’s click. A non-text `initialFocus` waits until the open spring lands so iOS Safari never scrolls it mid-spring.
- **Backdrop dismiss on keyboard open:** Dismiss a `PillSheet` only when pointer press both starts and ends outside the sheet, so focusing a field that raises the keyboard and shifts the sheet away from the finger does not dismiss it.
- **iOS 26 Safari toolbar sampling:** `.dock-scrim` must keep an opaque `--canvas` fill flush with the bottom edge, and idle `.beat-flash-edge` must stay `visibility: hidden` so hit-testing reaches the scrim rather than an invisible full-screen layer.
- **Cover washes:** Not blurred covers. Sample once per session via CORS canvas, cap lightness for contrast over white text, pick harmonious colours (`washColours`), and avoid clashing with the page wash when rendering Home's pinned setlist card. Songs' wash ignores search filtering so typing does not shift colours.
