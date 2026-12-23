# Sheet music and drum notation

Reusable drum scores at `/sheet-music`, chart and cue attachments, `DrumEditor`, `BeatPad` and SVG engraving.

## Key files

- `src/lib/drums.ts`, `src/lib/drum-schema.ts` — drum key, beat grid, 48-tick resolution, split beats, validation and schema.
- `src/lib/drum-notation.ts`, `src/lib/beat-pad-layout.ts` — rhythm spelling (`spellBeat`), beaming, spacing (`measureBeats`, `voiceGeometry`) and `BeatPad` stagger layout.
- `src/lib/polyrhythm-notation.ts`, `src/lib/polyrhythm-edit.ts`, `src/components/polyrhythm-*.tsx` — polyrhythm engraving, editing rules and the editor's layer labels.
- `src/lib/drum-metres.ts`, `src/lib/drum-regroup.ts` — time signatures and the ways to group their beats.
- `src/lib/drum-form.ts` — endings, D.C. and D.S., and the order bars are played in (`playOrder`).
- `src/lib/score-marks.ts`, `src/lib/score-lettering.ts` — the layout of everything written around the stave, and its lettering.
- `src/components/drum-directions.tsx`, `drum-marks.tsx`, `drum-form-tools.tsx`, `meter-grouping.tsx` — the Phrase and Repeats sheets and the grouping menu.
- `src/components/sheet-music-page.tsx`, `src/components/sheet-music.tsx` — `/sheet-music` library, folders, filters, previews, `MusicReader` and inline `SheetScaleBar` / `SheetScaleShelf`.
- `src/components/drum-editor.tsx`, `src/components/drum-stave.tsx`, `src/components/music-symbols.ts` — touch/kit editor, SVG score renderer and embedded Leland outlines.
- `src/lib/score-selection.ts`, `src/lib/drum-brush.ts`, `src/lib/sticking.ts`, `src/lib/metre-change.ts` — what the editor's tools do to a selection, as pure functions of a score.
- `src/lib/score-reuse.ts`, `src/components/score-uses.tsx` — giving a score to other sections, and listing where it is used.
- Score export (`/sheet-music/:id/export`) uses the shared export page; see [setlists-gig-export.md](setlists-gig-export.md).

## Invariants

- **Self-contained placements with optional library links:** `Library.sheetMusic`, `Section.sheets` and `LyricCue.sheets` always store full, self-contained score data (so older v1 backups, offline rendering, deleted library scores and immutable `ChartVersion` snapshots never break). Placements added from Sheet Music or created in a chart link back to `Library.sheetMusic` by default via optional `sourceId` (unless inserted or detached as an independent copy); `importMusic` remaps `sourceId` through its resolved ID map. `hidden` and `scale` (40–120%) belong only to a placement and are stripped when copying into the library or inserting elsewhere.
- **Preserving user notation:**
  - Inserting a new score saves it in `Library.sheetMusic` immediately (linking the placement via `sourceId`), even if the surrounding section or cue draft is later cancelled.
  - Saving edits to a linked score (from either a chart or `/sheet-music`) prompts when another live placement is linked before updating the library entry and live linked placements, or saves the edit as an independent copy (single-placement chart edits update the linked library entry silently; frozen `ChartVersion` snapshots are never mutated, and cross-tab conflicts save a variation rather than clobbering). Editing an unlinked chart attachment saves a new variation to the library.
  - Deleting a library score moves it to Recently deleted and leaves chart placements intact. Removing a placement, song, arrangement or saved version preserves any missing score back into the library (`preserveRemovedMusic`).
  - Ask before discarding unsaved editor changes, guarding in-app navigation and browser unload.
- **Folders:** Empty library folders persist (`Library.scoreFolders`). Deleting a folder moves the folder and all of its scores (ignoring active filters/search) to Recently deleted as one restorable item.
- **No runtime notation fonts:** `music-symbols.ts` embeds outlines derived from Leland 0.77 (SIL OFL 1.1 in `public/music-OFL.txt`) and Edwin Bold for short labels (see `public/fonts/Edwin-OFL.txt`). Never fetch notation fonts or renderers at runtime.
- **Isolation from playback:** Sheet music placements never affect Play & follow timing, even when **Play scores with the chart** sounds them ([playback.md](playback.md)). Gig mode and frozen setlist versions allow read-only previews only (no editing or scaling).
- **One engraver, in print too:** Chart and setlist exports print `Section.sheets` and `LyricCue.sheets` inline, skipping `hidden` placements and honouring each placement's `scale`. Print engraving walks `DrumSystem`'s element tree into shapes (`src/lib/print/notation.tsx`), so `DrumSystem` must stay a pure function of its props (no hooks). Repeat signs are Leland's own glyph (`repeat1Bar`); add a notation symbol only from the font, never as a hand-drawn shape.
- **Polyrhythms are extra layers over whole beats:** `DrumSheet.polyrhythms` holds equal steps over a run of up to four bars' worth of beats, at most two over any beat, and a hit's `tick` there is its step. Ordinary hits stay in `bars`. The beats a polyrhythm covers are engraved together as one region (`polyrhythmRegions`), where nothing may overlap: widen a little, then nudge a notehead, and never move a bar to another line for a nudge.
- **Never cut a polyrhythm:** bars that share one move, copy, repeat and export as a unit. Take ranges with `joinedBars` or `openingBars`, and insert at a `gapAfter`.
- **A metre is a signature and a grouping:** `7/8 3+2+2` is a `DrumMeter`, and plain `7/8` means its usual grouping. Read the two parts with `signatureOf` and `groupingOf`, and show one with `meterText`, never as the stored string.
- **One selection in the editor:** a run of bars, beats or steps (`Selection`), as places in the whole score. The stave, the beat row, the pad and the bar tabs all make the same one, and every tool acts on it (brushes, grids, sticking, copy, repeat, move, hairpins, clear). Give a new tool a function in `score-selection.ts`, not a range of its own. Beats and steps leave polyrhythms over them alone, whole bars include them, and linked bars are left out.
- **Nothing moves the stave:** the editor's rows have fixed heights (`--tab-h`, `--ops-h`, `--tool-h`, `--stave-h`). A mode such as Focus, Sticking or a selection swaps what is in a row, and never adds or removes one.
- **Reusing a score adds linked placements:** “Also use in” is part of the section form's draft and saves in the same chart edit (`reuseSheets`), so one Undo takes all of it back. It counts as unsaved while `pendingReuse` finds something it would change, and each section's form has its own. A copy joins Sheet Music first, because sections can only share a score through `sourceId`.
- **Marks around the stave have one layout:** `placeMarks` puts fermatas, text, endings, jumps, feel and tempo outside all the ink of the music, each kind on a line of its own, so they never move a note. The lettering is made of outlines from Edwin (`edwin-letters.ts`), which is why text is limited to `TEXT_PATTERN`. Bar thumbnails leave the marks out.
- **Swing is a direction:** a feel changes how notes are played and is shown as a mark. Notes stay written straight, and edits keep the feel of the bars around them (`keepFeel`).
- **A cross-stick's sign belongs to the reader:** a score stores that a hit is a cross-stick. `drum-style.ts` holds the sign chosen in Settings. Anything that remembers a drawing must depend on it (`useCrossStick`, or in the key of a cache).
- **Backup rules:** Full library backups preserve `sheetMusic`, empty folders and explicit deletions. Scoped (project/setlist) backups omit library lists and extract unique attached scores from live and frozen charts on export/import.

## Non-obvious gotchas

- **A repeat sign means "what you just played":** it may only stand where every pass through the score has just played that music. `canLink` holds the whole rule, for hand-placed and automatic signs, so it also refuses a bar that a Segno, Coda or later ending leads into. Read a bar's sign with `signAt`, never from `sheet.signs`: a stored sign that a jump makes wrong still opens, reads as written out and goes at the next edit.
- **Linked bars and phrases** use optional v1 metadata. Keep resolved beats identical to their immediate source, copy on write and detach the first interrupted link on structural edits. Rebase signs, repeat ranges and expression endpoints together when taking excerpts. Keep deliberate repeats visible at system starts and pack two-bar signs as one unit. Excerpts without the source write out the beats. Automatic print shortening restates the music at a system start and never changes stored music.
- **Hit identity** is the count and physical instrument slot. Hat and ride variants share slots. Other heads can coincide on the stave and must remain independently editable. Keep legacy flam marks readable alongside independent strokes and emphasis.
- **Tick grid & split beats:** Simple beats use 48 ticks per quarter, compound beats 72 ticks (5/8 groups as 2+3 and 7/8 as 2+2+3 unless the metre says otherwise). Quintuplets and septuplets round to unique nearest ticks. Split beats divide into eighths (24 ticks each) with their own grids; joining refuses any split no single whole-beat grid can hold, and `DrumScore` beams a split beat as one group while breaking 32nd beams at each eighth.
- **Pasting never changes a rhythm:** beats and steps paste over the music from any step, across beats and barlines. `drum-clipboard.ts` places hits in 35ths of a tick, because quintuplet and septuplet steps fall between ticks, and refuses the paste when no grid holds both rhythms exactly. Never round a hit onto a nearby grid. Whole bars always go into new bars unless a range is selected.
- **A metre change can lose notes, so it asks:** it applies at once only when a one-bar score keeps every note. Otherwise `MetreSheet` offers the bars and what to keep. Linked bars and polyrhythms can refuse a metre (`changeMetre` returns nothing).
- **Editor keys** are listed in `shortcuts-sheet.tsx`. They stay off while typing and inside menus. Space is left for playback.
- **Inline scaling without spurious wraps:** Keep `DrumScore`'s `ResizeObserver` on the full column width and pass `musicScale` into `scoreLines` so scaling down packs more complete bars onto each line across the full column without introducing spurious mobile breaks, while single-line scores and short final lines keep natural scaled width rather than over-stretching.
- **Multi-tab edit resilience:** While a sheet attachment form or preview is open, `HoldChart` keeps the reader mounted even if another tab changes views, and `reconcileSheets` reconciles draft placements against the latest chart on save. A linked update made inside the form is stored at once, so the form moves its own baseline on too (`updateLinkedDraft`); only other differences count as another tab's edits. `editChart` runs `relinkMusic`, so no save or paste leaves a link joining different music.
- **Offline availability:** Load the editor and preview alongside their host views so opening notation offline needs no extra chunk request.

## Verification checklist

- Unit tests: `src/lib/drum-notation.test.ts` (grids, split beats, tuplets, 32nd beams) and `src/lib/sheet-music-model.test.ts` (identity, remapping, Cut, backup round trips).
- Engraving collision tests: assert non-overlap and clearance invariants only (never exact coordinates or glyph dimensions), paired with visual spot-checks. `src/lib/polyrhythm-engraving.test.ts` compares the real outlines of polyrhythms, and `src/lib/score-marks.test.ts` those of marks in crowded random scores.
- Browser tests: `e2e/sheet-music.spec.ts`, `e2e/score-entry.spec.ts`, `e2e/score-marks.spec.ts`, `e2e/polyrhythm.spec.ts` and production `e2e/pwa.spec.ts` (cold offline launch of `/sheet-music` and gig view).
- Visual spot-checks: compare against [docs/score-spacing.png](../score-spacing.png) for mixed beats, accents, tuplets, flams and ghost notes; verify sliding off the entry stave cancels a hit; verify exported PDFs match the export preview (including time-signature changes and long titles).
