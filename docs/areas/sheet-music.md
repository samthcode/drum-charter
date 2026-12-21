# Sheet music and drum notation

Reusable drum scores at `/sheet-music`, chart and cue attachments, `DrumEditor`, `BeatPad` and SVG engraving.

## Key files

- `src/lib/drums.ts`, `src/lib/drum-schema.ts` — drum key, beat grid, 48-tick resolution, split beats, validation and schema.
- `src/lib/drum-notation.ts`, `src/lib/beat-pad-layout.ts` — rhythm spelling (`spellBeat`), beaming, spacing (`measureBeats`, `voiceGeometry`) and `BeatPad` stagger layout.
- `src/components/sheet-music-page.tsx`, `src/components/sheet-music.tsx` — `/sheet-music` library, folders, filters, previews, `MusicReader` and inline `SheetScaleBar` / `SheetScaleShelf`.
- `src/components/drum-editor.tsx`, `src/components/drum-stave.tsx`, `src/components/music-symbols.ts` — touch/kit editor, filmstrip, SVG score renderer and embedded Leland outlines.
- Score export (`/sheet-music/:id/export`) uses the shared export page; see [setlists-gig-export.md](setlists-gig-export.md).

## Invariants

- **Self-contained copies, never ID references:** `Library.sheetMusic`, `Section.sheets` and `LyricCue.sheets` store independent, self-contained score copies. No record references another score by ID. `hidden` and `scale` (40–120%) belong only to a placement and are stripped when copying into the library or inserting elsewhere.
- **Preserving user notation:**
  - Inserting a score saves an independent copy in `Library.sheetMusic` immediately, even if the surrounding section or cue draft is later cancelled.
  - Editing a chart attachment saves a new variation to the library; only explicit library edits replace a library entry (and cross-tab conflicts save a variation rather than clobbering).
  - Deleting a library score moves it to Recently deleted and leaves chart placements intact. Removing a placement, song, arrangement or saved version preserves any missing score back into the library (`preserveRemovedMusic`).
  - Ask before discarding unsaved editor changes, guarding in-app navigation and browser unload.
- **Folders:** Empty library folders persist (`Library.scoreFolders`). Deleting a folder moves the folder and all of its scores (ignoring active filters/search) to Recently deleted as one restorable item.
- **No runtime notation fonts:** `music-symbols.ts` embeds outlines derived from Leland 0.77 (SIL OFL 1.1 in `public/music-OFL.txt`) and Edwin Bold for short labels (see `public/fonts/Edwin-OFL.txt`). Never fetch notation fonts or renderers at runtime.
- **Isolation from playback:** Sheet music placements never affect Play & follow timing. Gig mode and frozen setlist versions allow read-only previews only (no editing or scaling).
- **One engraver, in print too:** Chart and setlist exports print `Section.sheets` and `LyricCue.sheets` inline, skipping `hidden` placements and honouring each placement's `scale`. Print engraving walks `DrumSystem`'s element tree into shapes (`src/lib/print/notation.tsx`), so `DrumSystem` must stay a pure function of its props (no hooks). Repeat signs are Leland's own glyph (`repeat1Bar`); add a notation symbol only from the font, never as a hand-drawn shape.
- **Backup rules:** Full library backups preserve `sheetMusic`, empty folders and explicit deletions. Scoped (project/setlist) backups omit library lists and extract unique attached scores from live and frozen charts on export/import.

## Non-obvious gotchas

- **Linked bars and phrases** use optional v1 metadata. Keep resolved beats identical to their immediate source, copy on write and detach the first interrupted link on structural edits. Rebase signs, repeat ranges and expression endpoints together when taking excerpts. Keep deliberate repeats visible at system starts and pack two-bar signs as one unit. Excerpts without the source write out the beats. Automatic print shortening restates the music at a system start and never changes stored music.
- **Hit identity** is the count and physical instrument slot. Hat and ride variants share slots. Other heads can coincide on the stave and must remain independently editable. Keep legacy flam marks readable alongside independent strokes and emphasis.
- **Tick grid & split beats:** Simple beats use 48 ticks per quarter, compound beats 72 ticks (5/8 groups as 2+3, 7/8 as 2+2+3). Quintuplets and septuplets round to unique nearest ticks. Split beats divide into eighths (24 ticks each) with their own grids; joining refuses any split no single whole-beat grid can hold, and `DrumScore` beams a split beat as one group while breaking 32nd beams at each eighth.
- **Inline scaling without spurious wraps:** Keep `DrumScore`'s `ResizeObserver` on the full column width while scaling rendered width proportionally at or below 100%, so scaling down does not introduce unwanted mobile line breaks.
- **Multi-tab edit resilience:** While a sheet attachment form or preview is open, `HoldChart` keeps the reader mounted even if another tab changes views, and `reconcileSheets` reconciles draft placements against the latest chart on save.
- **Offline availability:** Load the editor and preview alongside their host views so opening notation offline needs no extra chunk request.

## Verification checklist

- Unit tests: `src/lib/drum-notation.test.ts` (grids, split beats, tuplets, 32nd beams) and `src/lib/sheet-music-model.test.ts` (identity, remapping, Cut, backup round trips).
- Browser tests: `e2e/sheet-music.spec.ts` and production `e2e/pwa.spec.ts` (cold offline launch of `/sheet-music` and gig view).
- Visual spot-checks: compare against [docs/score-spacing.png](../score-spacing.png) for mixed beats, accents, tuplets, flams and ghost notes; verify sliding off the entry stave cancels a hit; verify exported PDFs match the export preview (including time-signature changes and long titles).
