# Architecture

How DrumCharter is built: routes, editing surfaces, pipelines, data and code map. [`AGENTS.md`](../AGENTS.md) is the product contract (what each screen must look like and do); this page explains where that behaviour lives. Read both before larger changes.

## Application boundary

- Next.js 16, React 19, strict TypeScript and Zod 4.
- A client workspace (`WorkspaceProvider`) owns the whole library in the browser. There are no accounts, chart endpoints or server database.
- The only server route is `/api/music`, which mediates bounded provider requests (search, lyrics, previews, BPM). See [providers and deployment](providers.md).
- The catch-all page (`src/app/[...route]`) renders `DrumCharterApp` (`src/components/app.tsx`), which picks a lazily loaded client view from the path.

## Install and offline startup

Next serves the manifest and Apple touch icon from `src/app`. After page load, `src/instrumentation-client.ts` registers the production worker. The `runAfterProductionCompile` hook in `next.config.ts` writes `public/sw.js` before deployment packaging. It combines `scripts/service-worker.js`, a unique cache version and the emitted client JS and CSS chunks, including lazy views and the sectioning worker. Both the build and the worker recognise `static/chunks` and the immutable `static/immutable/chunks` layout.

The worker caches the matching Home document, install assets and chunks. Controlled app navigations use the cached Home document so an update cannot mix new HTML with old chunks. Worker responses preserve the requested URL fragment for Turbopack bootstrap data. The client router reads the requested path and query from the browser, including on direct gig links. Every controlled app navigation checks cached response types in the background and restores missing or invalid files when online, including lazy views. The install guide verifies the registration and checks the active cache on entry, focus and connectivity changes. The worker validates response types and repairs missing or invalid files before reporting readiness. Local save errors take precedence over a successful cache check. The service worker leaves provider requests, third-party media and IndexedDB alone. New workers wait for old clients to close before deleting earlier DrumCharter caches.

## Routes

| Route                                        | View                                                                                   |
| -------------------------------------------- | -------------------------------------------------------------------------------------- |
| `/`, `/search`                               | Home: wordmark, ambient Latest header, setlists, recent covers and pill search.        |
| `/songs`, `/library`                         | Songs library with main-chart links and inline arrangement comparison.                 |
| `/songs/:id`                                 | Song hub: every arrangement's timeline; `?current=:chartId` marks where you came from. |
| `/new`                                       | Creates a blank chart and opens it.                                                    |
| `/charts/:id/edit`                           | Chart sheet and lyrics view (in-place editing).                                        |
| `/charts/:id/cut`                            | Cut page: restructure sections against the lyrics.                                     |
| `/charts/:id/quick`                          | Quick input for a new, empty chart; redirects to the chart once it has sections.       |
| `/charts/:id/play/:view?`                    | Standalone read-only gig mode for one song.                                            |
| `/sheet-music`                               | Search, create, preview and edit reusable drum scores.                                 |
| `/setlists`, `/setlists/:id`                 | Setlist library and running order.                                                     |
| `/setlists/:id/play/:entryId/:view?`         | Setlist gig mode for one entry.                                                        |
| `/charts/:id/export`, `/setlists/:id/export` | Shared print/export page (`?hub=` on a chart returns Back to the song hub).            |
| `/settings`                                  | Settings: live sample, presets, quick tiles and page list.                             |
| `/settings/:page`                            | One settings page (`sheet`, `colours`, `click`, `gig`, `new-songs`, `home`, `backup`). |
| `/charts/:id/look`, `/settings/look`         | Legacy bookmarks; redirect to the chart or Settings.                                   |

Unknown paths render the not-found page. `src/lib/route-transition.ts` decides page-transition direction from route depth.

## Editing surfaces

Each surface below is the only place its kind of edit happens.

| Surface                 | Where                                                         | Edits                                                                                                                                                   |
| ----------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chart sheet             | `chart-sheet.tsx`, `chart-timeline.tsx`                       | Tap a section's type, bars or notes to open `SectionEditSheet`; tap a spine marker to cycle highlight.                                                  |
| `SectionEditSheet`      | `section-edit-sheet.tsx`                                      | Type (including Custom title…), bars, notes, highlight. Shared by the chart sheet and the cut page.                                                     |
| Cut page                | `cut-page.tsx`, `src/lib/cut.ts`                              | Cut between lyric lines, move/remove headings, insert lyric-free sections and cues, copy/paste section details, Quick input stamp queue. Own undo/redo. |
| Lyrics view "Edit cues" | `chart-sheet.tsx`, `lyric-cue-sheet.tsx`                      | Written lyric cues (`content.lyricCues`).                                                                                                               |
| `EditLyricsSheet`       | `edit-lyrics-sheet.tsx`                                       | The whole-song lyric source. Opened from More, the empty lyrics view, the cut page and cue edit mode.                                                   |
| Choose lyrics           | `source-import.tsx`                                           | Replace the lyric source from a provider search (More → Find lyrics).                                                                                   |
| Section lyric editor    | `section-lyric-editor.tsx`                                    | One section's own lyric copy and pins. Opened from `SectionEditSheet` or the section reader's pencil.                                                   |
| Quick input             | `quick-input.tsx`, `set-script.tsx`, `src/lib/quick-input.ts` | Create-only script (`intro 8 notes`, one section per line); hands off to `/charts/:id/cut?from=quick`.                                                  |
| Preview & tempo         | `sheet-audio.tsx`, `audio.tsx`, `tap-tempo.tsx`               | BPM (tap, manual, half/double suggestion), recording choice, the Click.                                                                                 |
| More sheet              | `chart-actions.tsx`, `src/lib/chart-action-pages.ts`          | Two-page menu: undo/redo, lyrics tools, Re-detect, Confirm estimated bars, Gig mode, meter, title/artist, arrangements, export, download, delete.       |

`ChartTimeline` is the single timeline renderer: `editable` on the chart sheet, read-only in gig mode, song hub previews (`arrangement-preview.tsx`) and the Settings sample (`settings-specimen.tsx`). Gig routes (`gig.tsx`) render the same `EditorView` in reading mode with `GigDock`; taps there never mutate data.

Chart edits keep session undo/redo. Focused text edits coalesce into one step; structural, role and highlight changes are separate steps.

## Creating a song

`useOpenChart` (`src/components/use-open-chart.ts`) runs creation:

1. The user picks a catalogue recording (Apple by default) or starts a blank, lyrics-only or Quick input chart (`new-chart.tsx`).
2. For a recording, LRCLIB lyrics are fetched, choosing the edition closest to the recording's duration.
3. When Settings → New songs → Find sections is Automatically, `analyzeInWorker` runs the existing `analyzeStructure` detector (`src/lib/sectioning.ts`, `src/workers/sectioning.worker.ts`) in a cancellable Worker. `captureAnalysis` stores a baseline once per source and refuses late results that would overwrite edits.
4. BPM lookup and preview discovery start in the background; `applyAutoTimingToChart` fills bar counts and timing gaps when BPM and timestamps are available.
5. The chart opens. Missing BPM or previews resolve asynchronously on open (`use-auto-bpm.ts`, `src/lib/preview-discovery.ts`) without autoplay and without replacing a saved choice.

Lyrics-only songs skip detection. Only Automatically detects on its own: Ask leaves an unsectioned song to the Auto-detect chip, and Never to the person. The Auto-detect chip (Automatically and Ask) appears only on an empty chart that has lyrics but has never been detected; **More → Re-detect from lyrics** reruns it. Do not rewrite the detector heuristic; research happens in the [structure lab](structure-lab.md).

## Automatic timing

| Piece            | Code                                                                 | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BPM lookup       | `src/lib/server/music.ts` (`lookupBpm`)                              | FreqBlog first, then Deezer track BPM. FreqBlog `202` means "pending", not a miss.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| BPM cache        | `src/lib/bpm-discovery.ts`                                           | Client cache in `drumcharter:bpm-cache:v1`: hits 180 days, misses 1 day; pending/rate-limited stay in memory.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Apply BPM        | `use-auto-bpm.ts`                                                    | Saves `song.bpm`/`bpmSource` and `content.bpm` with `bpmAuto: true`; never replaces a user-set BPM.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Bar counts       | `src/lib/bar-detection.ts`                                           | Seconds × BPM ÷ (60 × beats per bar) from lyric timestamps, snapped towards multiples of 4. Low confidence sets `barsConfident: false`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Gap spotting     | `spotTimingGapsInSections`                                           | Adds Intro / Instrumental / Outro sections (`spotKey`) from timing gaps between sections; an unsectioned song gains none. Deleted spots are kept in `content.dismissedSpots`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Tempo suggestion | `analyzeChartTempoSuggestion`                                        | Offers half or double time in Preview & tempo when that snaps sections more cleanly.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Play and follow  | `src/lib/play-follow.ts`, `use-play-follow.ts`, `play-transport.tsx` | Silent timer: elapsed seconds → bars (inverse of `calculateRawBars`, honouring section and in-section tempo/meter changes) → section. The window glides at the song's pace between the scrolls that suit each section's start, keeping it and its neighbours in view, with any catch-up speed-capped and the leftover part of a pixel carried by a transform on the sheet so slow movement never steps; the spine playhead moves by transform. Missing bar counts use lyric-timestamp spans, else 8 assumed bars. `use-play-click.ts` times the count-in and Click during Play from the same clock (`songClicks`). Like count-in and bar detection, BPM counts the meter's beat; `beatUnit` is not applied. |

User-edited bars (`barsAuto: false`) are never overwritten. Uncertain counts are marked on the chart; **More → Confirm estimated bars** accepts them all.

## Sections and recalculation

- Relabelling a section calls `recalculateSectionRoles` (`src/lib/sectioning.ts`) via `src/lib/sheet.ts`. The result is a separate undo step, announced by a toast with **Undo**.
- Highlights: chorus and bridge default to orchid. `highlight: 'none'` is an explicit Off that survives role changes.
- Custom titles change only the displayed name; role and highlight are kept. Automatic naming can be restored.

## Lyrics model

`src/lib/lyric-links.ts` and `src/lib/cut.ts` keep four things separate:

- **Lyric source** (`chart.source`, with `originalSource` for the first import). Edits go through `EditLyricsSheet`, and `remapLyricsAndCues` moves pins, cues and range-backed sections to the edited lines (section copies keep their own words), with an undo toast if a cue is dropped.
- **Section copies**: each section owns its lyric lines. Editing a copy never changes the source or other copies, and source edits never refresh copies silently.
- **Pinned lines** (`content.pinnedLines`): source-line indices shown beside their section in orchid. Legacy `cueLines` and `section.cueIds` migrate on load (`migrateChartPinnedLines`), including frozen setlist versions. The range-backed section holding a line decides its pin; a copy's pin on that line stays in its own `cueIds`.
- **Written lyric cues** (`content.lyricCues`: `{ line, placement, text }`), authored in the lyrics view's Edit cues mode.

Pins and cues survive cuts, merges, boundary moves and relabels, and are cleared only by `clearAllCuts` or a re-detect.

## Sheet music

- `Library.sheetMusic` is a newest-first collection of independent scores. `Section.sheets` and `LyricCue.sheets` are ordered, self-contained placements. The three lists and `Song.hideSheetMusic` are optional v1 fields. The library and picker search every entry and engrave 16 results at a time through `useScoreList`. `hidden` belongs to one placement. No record refers to another score by ID.
- `saveMusic` stores a separate copy on Insert and on edits in charts. Only an explicit library edit replaces an entry. The editor compares the latest score with its starting copy and keeps a conflicting edit as a variation. Deleting a score leaves existing placements intact and offers Undo. Cancelling the surrounding draft, undoing an attachment, clearing cuts or deleting a song leaves the saved score intact. `preserveRemovedMusic` saves any missing score when an edit, history action or deletion would remove it. Full backups keep the saved collection, including an explicitly empty one. Scoped backups omit that list, so `backupMusic` extracts unique scores from live and frozen charts. `importMusic` matches saved scores by content and multiplicity on repeated imports.
- While an attachment form or preview is open, `HoldChart` keeps the reader mounted even when another tab changes views. The workspace still receives updates. On save, `reconcileSheets` compares the original placements, draft and latest chart. Hiding changes visibility alone. The preview editor keeps a conflicting take in the collection.
- A score carries its own revision, time signature and one to four bars. Each beat records its input grid and hits as drum, beat-local tick and optional mark. At 48 ticks per quarter, all grids have integer offsets. The editor changes the grid on the selected beat and empty beats of the same length. It refuses changes that would move hits. Dirty drafts ask before dismissal, guard Back and Forward inside the app and request the browser’s unload warning. An unsupported chart metre requires an explicit example metre. The selected metre is independent once saved. Compound beats have 72 ticks. Group 5/8 as 2+3 and 7/8 as 2+2+3.
- `spellBeat` derives durations and rests separately for hands and feet, reducing each to the simplest exact grid. `beamRuns` allows short rests within a beam and breaks at beat boundaries. `DrumBar` draws the stave, clef, two voices, tuplets and marks in SVG. `music-symbols.ts` contains centred outlines from Leland 0.77 (`@vexflow-fonts/leland` 1.0.1, 40 units per em, 10 per staff space). Attribution and the SIL Open Font Licence are in `public/music-OFL.txt`. No notation font or renderer is fetched at runtime.
- `MusicReader` owns one preview for the chart and lyric readers. The editor and preview load with their host views so opening either works without a further script request. In a narrow column a preview button replaces the inline stave. Preview wraps at beat boundaries as often as needed. Chord spacing includes displaced heads, isolated flags, ghost parentheses and neighbouring rests. An accent on only part of a chord sits by the accented head. Simultaneous flams share a slashed grace stem. A ghost chord has one pair of parentheses. Gig and saved versions omit editing. Read-only arrangement previews use counts. The renderer never feeds Play and follow, print or text export.
- Chart and Cut history hold whole-chart snapshots. `useChartHistory` clears them and their Undo toast on a workspace reload that changed the chart. Section drafts retain newer metadata from another tab and notify on a field conflict. Cue normalisation merges both sides of an imported gap before remapping. Exact lines, including musical symbols, anchor edits. Within each gap, an order-preserving alignment keeps as many matching occurrences as possible, then favours closer wording. Each lyric line supports an end cue and a following gap, with one extra gap above the first line. On an unsectioned chart, `applyFoundLyrics` remaps cues even during the first automatic detection. Replacing a sectioned source assigns fresh line IDs to the new lyrics and their detected sections so older open cue drafts cannot target unrelated words. Music-only cues use the fallback caption “Drum fill”. Heading removal moves scores to the receiving section. Destructive replacements warn about placements and offer Undo. Duplicates and pasted sections receive fresh sheet IDs. Frozen versions retain their originals.

## Library, song hub and sorting

- A song has one or more arrangements (charts). `Song.mainChartId` is the optional main arrangement (crown); missing or invalid values fall back to the most recently edited chart. Main (preference) and Current (where you came from) are different.
- The Songs library hides songs with no working arrangements. Search filters saved songs first, then offers catalogue results.
- The song hub manages arrangements: Rename, Make a copy (deep clone into a new chart ID), Delete (stays in the hub; setlist snapshots survive) and Print / Export.
- `sortCollection` (`src/lib/collection-sort.ts`) with `PillSortStrip` sorts Songs, Setlists and the hub by name or edit date (the hub also by creation). Preferences live in `drumcharter:sort:v1:*` and never rewrite records.

## Setlists and gig mode

- An entry has an `id`, a required immutable fallback `versionId`, an optional live `chartId`, a transition note and optional `pinnedView` / `lastView`. Adding a song snapshots the chosen arrangement once; later edits to that chart flow into gig mode and exports.
- `resolveSetlistEntry` (`src/lib/setlists.ts`) uses the live chart, else the saved version. It never picks another arrangement. Legacy entries take the chart ID from their version.
- Entry IDs define position, so a song can appear twice.
- Gig mode resolves each entry's view from `pinnedView`, then `lastView`, then what the chart has. Switching view updates `lastView` only. Standalone gig mode pins with `Chart.gigPinnedView`, leaving `chart.view` and `updatedAt` alone.
- Navigation: previous/next, deliberate horizontal swipes, the Running order sheet and foot pedals. Focus (`?focus=1`) and reading sizes (`?lyricSize`, `?chartSize`) carry across songs.

## Data, saving and backups

| Record         | Holds                                                                                                                                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Song`         | Recording metadata, provider reference, artwork, preview match, optional `bpm`/`bpmSource` and `mainChartId`.                                      |
| `Chart`        | Song ID, lyric source and `originalSource`, content (sections, BPM, meter, sizes, pins, cues, dismissed spots), analysis baseline, optional views. |
| `ChartVersion` | Immutable snapshot used by setlists: song, content, permission, attribution, warnings and optional lyric source.                                   |
| `Setlist`      | Name, notes and ordered entries.                                                                                                                   |
| `Library`      | `schemaVersion: 1`, revision, the four collections and optional appearance presets.                                                                |

- Types and Zod schemas live in `src/lib/model-core.ts` and `src/lib/model.ts`. **Schema version stays 1**: every new field is optional and older backups open without migration.
- `src/lib/storage.ts` stores one validated root record in IndexedDB. Saves are revision-checked and atomic; existing version IDs cannot be rewritten. `WorkspaceProvider` debounces saves, detects other tabs (BroadcastChannel plus transaction checks) and keeps unsaved work available for download if saving fails.
- Preferences are in local storage (`drumcharter:prefs:v1`) and can be included in a library backup. Named presets live in `presets` there: each stores the values of the settings pages it covers (`SETTINGS_GROUP_KEYS`), is re-validated on read (`parsePresets`) and survives Reset settings. Restored backups add their presets beside the device's own. `drumcharter:migrated:home-order:v1` records that the one-off move of a stored `songs-first` Home order to the new `setlists-first` default has run. `drumcharter:drum-editor-kit:v1` remembers whether `DrumEditor` docks the drum kit below or beside the stave on this device.
- Backups (`src/lib/backup.ts`) are compact, unencrypted JSON. Both export and import check the 20 MB limit in UTF-8 bytes. An oversized download never advances the backup reminder. In Settings and emergency recovery, `recoveryFiles` separates standalone scores into byte-bounded v1 files and offers the rest of the library separately if it fits. The optional `recovery` field on a score in a collection part records the part set, original ID and position, so reversing the order of imports or renaming a local copy cannot merge distinct takes. New placements omit this metadata. Import preserves the original field order of local frozen versions so validation cannot trigger the immutability guard. Imports deduplicate matching records and remap conflicting song, chart, version and setlist IDs together. A setlist backup includes its live charts and fallback versions.
- Deleting a chart or song keeps versions that setlists reference. Deleting a setlist keeps its songs and charts.

## Rendering and export

- `chartDocument` (`src/lib/export.ts`) and `setlistDocument` (`src/lib/setlists.ts`) feed `buildRenderDocument` (`src/lib/render.ts`), the single source for print/PDF, Markdown and plain text. Do not add a second renderer.
- Export settings (paper, colour, lyrics, cues, layout) are `print*` reading preferences that shape output only. Lyric permission still hides lyrics where required.
- Two columns is packed into explicit per-page column pairs (`packColumns`) because WebKit prints CSS multi-column content as one column.
- Pages use 14 mm gutters; on WebKit, which adds its own margins, the page sets `@page { margin: 0 }` and measures with 16 mm.
- The export page morphs from preview to settings as a pure function of its own scroll position (`src/lib/export-morph.ts`) using `ScrollTimeline`, with a rAF fallback and a reduced-motion swap.
- Document geometry lives in `src/app/globals.css` and `src/components/document.tsx`, separate from screen chrome.

## Screen chrome

The bottom pill (`PillDock`), Shape-shifter panels, inset shelf, `PillSheet` dialogs, Focus and keyboard-aware sizing (`use-visual-viewport.ts`) are specified in `AGENTS.md`. Their code is in `src/components/pill-dock.tsx`, `ui.tsx` and `src/app/chrome.css`. A backdrop tap dismisses a sheet only when the press begins and ends outside it. This keeps the sheet open if focusing a field brings up the keyboard and moves the sheet away from the pointer.

## Code map

| Location                                                                                                                                  | Responsibility                                                                                         |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/components/app.tsx`, `shell.tsx`, `src/lib/navigation.ts`                                                                            | Routing, shell and page transitions.                                                                   |
| `src/components/home.tsx`, `src/lib/home.ts`, `songs.tsx`, `song-search.tsx`, `new-chart.tsx`                                             | Home (Latest, setlist covers, recents), Songs, search, creation.                                       |
| `src/components/song-art.tsx`, `src/lib/artwork.ts`                                                                                       | Cover art, monogram fallback and setlist cover stacks.                                                 |
| `src/components/listen-on.tsx`, `src/lib/listen.ts`                                                                                       | Listen on: cover-art launcher, service sheet, chosen order and links.                                  |
| `src/components/cover-preview.tsx`, `src/lib/cover-fidget.ts`                                                                             | Full-screen interactive cover-art preview (`R2·1 Endless Foil Sleeve`) opened from the Listen on head. |
| `src/components/use-open-chart.ts`, `use-auto-bpm.ts`                                                                                     | Creation pipeline and automatic BPM/timing on open.                                                    |
| `src/components/chart-sheet.tsx`, `chart-timeline.tsx`, `src/lib/sheet.ts`                                                                | Chart sheet, lyrics view, timeline renderer and sheet behaviour.                                       |
| `src/components/section-edit-sheet.tsx`, `cut-page.tsx`, `src/lib/cut.ts`                                                                 | Section editing and the cut page.                                                                      |
| `src/components/edit-lyrics-sheet.tsx`, `section-lyric-editor.tsx`, `section-lyrics.tsx`, `lyric-cue-sheet.tsx`, `src/lib/lyric-links.ts` | Lyric source, section copies, pins and written cues.                                                   |
| `src/components/quick-input.tsx`, `set-script.tsx`, `src/lib/quick-input.ts`                                                              | Quick input.                                                                                           |
| `src/lib/sectioning.ts`, `analyze-client.ts`, `slicing-state.ts`, `src/workers/`                                                          | Section detection, recalculation and baseline safeguards.                                              |
| `src/lib/bar-detection.ts`, `bpm-discovery.ts`, `tap-tempo.ts`, `count-in.ts`                                                             | BPM, bar counts, gap spotting, tap tempo and count-in.                                                 |
| `src/lib/play-follow.ts`, `src/components/use-play-follow.ts`, `play-transport.tsx`                                                       | Play and follow: song timer, follow scroll and shelf transport.                                        |
| `src/components/audio.tsx`, `sheet-audio.tsx`, `src/lib/preview-discovery.ts`, `preview-matching.ts`                                      | Preview matching and playback.                                                                         |
| `src/components/song-hub.tsx`, `arrangement-preview.tsx`, `src/lib/collection-sort.ts`                                                    | Arrangements, previews and sorting.                                                                    |
| `src/lib/drums.ts`, `drum-schema.ts`, `drum-notation.ts`, `beat-pad-layout.ts`                                                            | Drum key, grid, storage, validation, rhythm spelling and BeatPad geometry.                             |
| `src/components/sheet-music-page.tsx`, `sheet-music.tsx`, `drum-editor.tsx`, `drum-stave.tsx`, `music-symbols.ts`                         | Collection, attachments, preview, entry and engraving.                                                 |
| `src/components/setlists.tsx`, `new-setlist-sheet.tsx`, `setlist-detail.tsx`, `use-drag-reorder.ts`, `src/lib/setlists.ts`, `reorder.ts`  | Setlists, creation, running order and its drag handles, entry resolution, cover songs.                 |
| `src/components/gig.tsx`, `gig-dock.tsx`                                                                                                  | Setlist and standalone gig mode.                                                                       |
| `src/components/pill-dock.tsx`, `ui.tsx`, `toast.tsx`                                                                                     | Bottom pill, Shape-shifter, shelf, `PillSheet` and toasts.                                             |
| `src/components/settings*.tsx`, `use-claim-touch.ts`, `src/lib/settings-catalogue.ts`, `preferences.ts`, `src/app/settings.css`           | Settings pages, sample, presets, search index and preferences; touch scrubs that keep a sideways drag. |
| `src/components/workspace.tsx`, `src/lib/storage.ts`, `backup.ts`, `model.ts`, `model-core.ts`                                            | State, schemas, autosave and backup/import.                                                            |
| `src/components/export-page.tsx`, `document.tsx`, `src/lib/export.ts`, `render.ts`, `export-morph.ts`                                     | Print and export.                                                                                      |
| `src/app/api/music/route.ts`, `src/lib/server/music.ts`, `src/lib/music-api.ts`                                                           | Provider API and client.                                                                               |
| `src/app/chrome.css`, `globals.css`                                                                                                       | Screen chrome and print geometry.                                                                      |
| `src/**/*.test.ts`, `e2e/`                                                                                                                | Vitest behaviour tests and Playwright browser tests.                                                   |
