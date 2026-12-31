# Chart, cut, lyrics and cues

The song sheet, section editing, Cut page, whole-song lyrics, section copies, pinned lines, written cues and automatic section detection.

## Key files

- `src/components/chart-sheet.tsx` — song view (Chart / Lyrics / wide Both), view switching, swipe, focus and More trigger.
- `src/components/chart-timeline.tsx` — sole timeline renderer (`editable` on chart sheet; read-only in gig mode, song hub previews and Settings sample).
- `src/components/section-edit-sheet.tsx` — shared section editor used by both Chart and Cut, with its Timing (`section-timing.tsx`) and Arrange (`section-arrange.tsx`) pages.
- `src/lib/arrange.ts`, `src/components/use-arrange.ts` — add, duplicate, split, merge, move and delete for a section, from Chart or Cut.
- `src/lib/chart-history.ts` — the one Undo history a chart has, shared by Chart, Cut and Quick input.
- `src/components/cut-page.tsx`, `src/lib/cut.ts` — Cut page (`/charts/:id/cut`) and structural operations.
- `src/components/edit-lyrics-sheet.tsx`, `src/components/source-import.tsx` — whole-song lyric editor and Find lyrics picker.
- `src/components/section-lyric-editor.tsx`, `src/components/section-lyrics.tsx` — per-section lyric copies and reader.
- `src/components/lyric-cue-sheet.tsx`, `src/lib/lyric-links.ts` — pinned-line migration and lyric/cue remapping.
- `src/lib/lrclib-source.ts`, `lyric-fingerprint.ts`, `lyric-wording.ts`, `lyric-reference.ts`, `lyric-hydration.ts` — take LRCLIB’s words out of a chart that is leaving the device, and fetch them again on the other side.
- `src/components/quick-input.tsx`, `src/lib/quick-input.ts` — Quick input script: one-step `/charts/new/quick` creates straight to the chart (with Arrange in Cut optional), or `/charts/:id/quick` adds sections to an existing chart (or hands off to Cut when lyrics exist).
- `src/lib/sectioning.ts`, `src/lib/analyze-client.ts`, `src/workers/sectioning.worker.ts` — section detection and role recalculation.
- `src/components/chart-actions.tsx`, `src/lib/sheet.ts` — More menu and shared sheet behaviour.
- `src/components/start-again-sheet.tsx`, `src/components/use-start-again.ts`, `src/lib/start-again.ts` — Start again: re-estimate, find or clear a chart's sections.

## Invariants

- **One timeline & one section editor:** Never build a parallel timeline renderer or section editor. At rest, the editable chart keeps flat editorial typography with zero borders or pill chrome; tapping a section's type, bar count or notes opens `SectionEditSheet` focused on that field. Choose the highlight (`Off` / `Orchid` / `Amber` / `Crimson`) in that sheet. Spine markers are passive. Only the moving playhead takes a drag.
- **Correcting a chart is one flow:** `SectionEditSheet` takes a `walk`: every section in order (Next and Previous save and move on), or with `checking` only those `sectionsToCheck` returns (Confirm accepts what is shown, Skip leaves it). Build further correction passes on `walk`, not on another sheet, and ask `sectionDoubt` what is in doubt so the prompt, More and Songs agree.
- **Arranging keeps words and speed:** Every arrange action goes through `useArrange` as one undo step. Lyrics are never lost (Delete leaves them unassigned, Duplicate copies none), and every section the action does not name plays bar for bar what it played before (`sectionRuns` before the edit, `keepTempos` after it). Where that is impossible, such as a section with no tempo falling behind one that has a tempo, the toast says so. `arrange.random.test.ts` holds this on random charts; put a new arrange action through it.
- **Role recalculation & highlights:** Relabelling a section runs `recalculateSectionRoles` as an undoable step with a toast. Chorus and bridge default to orchid; `highlight: 'none'` is an explicit saved Off choice that must survive role recalculation. Custom titles preserve musical role and explicit highlight.
- **Pinned lines vs written lyric cues:** Keep these concepts strictly separate (and separate from standalone `Section.cue` timeline rows):
  - **Pinned lines** (`content.pinnedLines`) are source-line indices shown beside their section row in orchid. Legacy `cueLines` and `section.cueIds` migrate losslessly on load and on read for immutable frozen setlist versions.
  - **Written lyric cues** (`content.lyricCues`: `{ line, placement: 'before' | 'end' | 'after', text, sheets? }`) are authored in non-gig Lyrics `Edit cues` mode. In chart view they render only when their associated lyric line is pinned to that section.
- **One Start again:** Every way to redo a chart's sections is a choice in `StartAgainSheet`, from Chart and Cut alike, run by `useStartAgain` as one undo step. `startAgainOptions` lists what each choice keeps and clears; that list is the confirmation, so anything new a section can hold must be counted there.
- **More menu order:** The first page is for what matters most and has no quicker way in from the chart itself. Anything the dock, its shelf or the title already opens sits in a submenu (`PAGES` in `chart-actions.tsx`).
- **Section lyrics are independent copies:** Editing a section's copy never modifies `chart.source` or other sections, and whole-song edits never silently overwrite independent copies. Cutting works in ranges of the song's lines, so wrap any such edit in `keepOwnWords`, which gives each copy its wording back. Range-backed sections (`lyricRange`) never overlap; new or rewritten lyric lines receive fresh unused IDs so copies never inherit another line's pin or cue.
- **Survival across edits:** Pins and written cues survive cuts, merges, boundary moves, relabels and lyric edits (via `remapLyricsAndCues`, with an undo toast if a cue is dropped). Only **Find sections again** and **Clear all sections** clear them; every detection pins the first lyric of each new section.
- **Find lyrics replacement:** Replacing a sectioned chart's lyrics replaces its sections (refusing identical lyrics or empty text without lines/headings), while an instrumental edition with no words keeps existing sections' lyrics and pins as independent copies. Always state the outcome in the picker subtitle before confirmation.
- **Section detection boundaries:** Do not rewrite `analyzeStructure` heuristics casually; detection research belongs in [docs/structure-lab.md](../structure-lab.md). Lyrics-only songs never auto-detect sections. `Settings → New songs → Find sections` (`Automatically` / `Ask` / `Never`) governs automatic detection; `captureAnalysis` refuses stale worker results that would overwrite user edits.
- **LRCLIB’s words never leave with a chart:** Anything that sends a chart elsewhere sends `dehydrateChartLyrics(chart)`, which holds a record ID, two bytes a line and only the words a person typed, and opens it with `hydrateChartLyrics`. A new place that keeps lyric text on a `Chart` must be emptied there too. Changing edition leaves section copies holding the old one’s words, so whatever replaces `chart.source` with other lyrics must go through `applyFoundLyrics`, and whole-song edits through `remapLyricsAndCues`: both keep them apart from typed words in `pastLyrics`. The line hash is shared between devices and releases: changing it orphans every chart already sent. Where the record has changed, a pin or cue moves only with its line or is reported as dropped, and a chart whose words cannot be found keeps everything else.
- **View & sizing rules:** Songs may be chart-only, lyrics-only or both. Choosing Chart, Lyrics or Both clears an open section reader; choosing Lyrics in gig mode always opens the whole song. Normal `lyricSize` / `chartSize` save in chart content (one drag or held key = one undo step); gig sizing stays in URL query params (`?lyricSize=&chartSize=`) and never mutates chart data.
- **Quick input only adds:** On an existing chart it inserts sections after the one chosen and never edits, renames or removes what is there. Its preview is the real timeline of the chart as it would be, so numbering and tempo match what is added. It never guesses a length: anything the Bars field would not read as a count stays as written, with the count unknown, and no typed word is dropped.

## Non-obvious gotchas

- **Timeline spine alignment:** Keep one shared spine coordinate for rail and marker anchors, independent of marker scale/rotation and unaffected by pinned cues or paired lyrics below the row. Measure the longest section label so `Instrumental` and a 32-bar count stay visible on narrow phones while Notes yield space first.
- **Multi-tab undo safety:** `useChartHistory` clears local undo/redo snapshots and toasts if a workspace reload changes the chart from another tab, preventing stale undo from reverting newer remote edits.
- **Swipe edge safety:** Chart/Lyrics horizontal swipe ignores vertical scrolling and the 24 px iOS Safari screen edges so browser back/forward gestures still work.
