# Architecture

High-level structure of DrumCharter: application boundary, routes, core records and code map. Global rules live in [AGENTS.md](../AGENTS.md); subsystem invariants and gotchas live in `docs/areas/`.

## Application boundary

- Next.js 16, React 19, strict TypeScript and Zod 4.
- A client workspace (`WorkspaceProvider` in `src/components/workspace.tsx`) owns the entire library in browser IndexedDB. There are no accounts, chart endpoints or server database.
- The only server route is `/api/music`, which mediates bounded provider requests (catalogue search, lyrics, previews, BPM and beat positions). See [docs/providers.md](providers.md).
- The catch-all page (`src/app/[...route]`) renders `DrumCharterApp` (`src/components/app.tsx`), which picks a lazily loaded client view from the path. `src/lib/route-transition.ts` derives transition direction from route depth.
- A score played full screen has an address of its own but opens **over** the page it came from. `src/lib/navigation.ts` keeps that page's address in the history entry, so `useAppPathname` still names the page beneath and nothing in it is unmounted, an unsaved draft included. Opened from its address alone, the page beneath is the library or the chart it belongs to.

## Routes

| Route                                        | View                                                                                                                         |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/`, `/search`                               | Home: wordmark, ambient Latest header, setlists, recent covers and pill search.                                              |
| `/songs`, `/library`                         | Songs library: sort, filter, compare arrangements, and act on several songs.                                                 |
| `/songs/:id`                                 | Song hub: every arrangement's timeline (`?current=:chartId` marks origin).                                                   |
| `/songs/export`                              | Export of the songs chosen in Songs (this tab only).                                                                         |
| `/new`                                       | Creates a blank chart and opens it.                                                                                          |
| `/charts/:id/edit`                           | Chart sheet and lyrics view (in-place editing).                                                                              |
| `/charts/:id/cut`                            | Cut page: restructure sections against the lyrics.                                                                           |
| `/charts/new/quick`                          | One-step Quick input: inline title and arrangement script creating a chart on commit.                                        |
| `/charts/:id/quick`                          | Quick input: add scripted sections to an existing chart.                                                                     |
| `/charts/:id/play/:view?`                    | Standalone read-only gig mode for one song.                                                                                  |
| `/sheet-music`                               | Search, create, preview and edit reusable drum scores.                                                                       |
| `/sheet-music/:id/export`                    | Score export: the shared export page for one score.                                                                          |
| `/sheet-music/:id/play`                      | A score playing full screen, over the page beneath.                                                                          |
| `/charts/:id/scores/:scoreId/play`           | The same for a chart's own copy of a score, at the chart's tempo.                                                            |
| `/setlists`, `/setlists/:id`                 | Setlist library and running order.                                                                                           |
| `/setlists/:id/play/:entryId/:view?`         | Setlist gig mode for one entry.                                                                                              |
| `/charts/:id/export`, `/setlists/:id/export` | Shared PDF/Markdown/text export page (`?hub=` returns Back to the song hub).                                                 |
| `/s#…`                                       | Something shared, read from the fragment alone; `?song=` opens one song of a set.                                            |
| `/recently-deleted`                          | Search, select, restore or permanently remove deleted items.                                                                 |
| `/settings`, `/settings/:page`               | Settings root and pages (`sheet`, `colours`, `click`, `sounds`, `mixer`, `listening`, `gig`, `new-songs`, `home`, `backup`). |
| `/charts/:id/look`, `/settings/look`         | Legacy bookmarks redirecting to the chart or Settings.                                                                       |

Unknown paths render the not-found page.

## Core records

Types and Zod schemas live in `src/lib/model-core.ts` and `src/lib/model.ts`. Schema version stays `1`; every new field is optional.

| Record         | Holds                                                                                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Song`         | Recording metadata, provider reference, artwork, preview match, optional `bpm`/`bpmSource`, `mainChartId`, `hideSheetMusic`, `youtubeId`, `youtubeOffset`, `youtubeAnchor` and `mix`.     |
| `Chart`        | Song ID, lyric source, `originalSource` and `pastLyrics`, content (sections, BPM, metre, sizes, pins, written cues, dismissed spots), analysis baseline, `heardBeats` and optional views. |
| `ChartVersion` | Immutable snapshot used by setlists: song, content, permission, attribution, warnings and optional lyric source.                                                                          |
| `Setlist`      | Name, notes and ordered entries (`id`, immutable `versionId`, optional live `chartId`, transition note, `pinnedView`, `lastView`).                                                        |
| `Library`      | `schemaVersion: 1`, revision, songs, charts, versions, setlists, optional `sheetMusic`, `scoreFolders`, `scoreMixes`, `deleted` and appearance presets.                                   |

## Subsystem guides

| Guide                                                                          | Covers                                                                                                        |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| [Chrome, sheets and keyboards](areas/chrome-and-sheets.md)                     | `PillDock`, Shape-shifter, `PillSheet`, Focus, iOS keyboard handling, `CoverWash`.                            |
| [Chart, cut, lyrics and cues](areas/chart-and-lyrics.md)                       | `ChartTimeline`, `SectionEditSheet`, Cut page, section copies, pinned lines, written cues, section detection. |
| [Timing, audio and playback](areas/timing-and-playback.md)                     | Auto BPM, bar counts, vocal entry ruler, AcousticBrainz review, audio ribbon, Click, Play & follow.           |
| [Score playback](areas/playback.md)                                            | Playing drum scores: the sound engine, kits, players and sound settings.                                      |
| [Sheet music and drum notation](areas/sheet-music.md)                          | `/sheet-music`, `DrumEditor`, `BeatPad`, SVG engraving, inline scaling and printed notation.                  |
| [Setlists, gig mode and export](areas/setlists-gig-export.md)                  | Running order, immutable fallbacks, gig mode, `buildRenderDocument`, looks and in-app PDF.                    |
| [Home, library, Listen on and Settings](areas/home-library-settings.md)        | Home layout, Songs library, Song hub, sorting, Listen on links, cover preview, Settings and presets.          |
| [Storage, backups, Recently deleted and offline PWA](areas/storage-and-pwa.md) | IndexedDB saves, 20 MB backups, split recovery, soft deletion and service worker caching.                     |
| [Providers and deployment](providers.md)                                       | `/api/music` adapters, rate limiting, timeouts, privacy and hosting constraints.                              |
| [Structure lab](structure-lab.md)                                              | Local section-detection research CLI, corpus and benchmarks.                                                  |

## Code map

| Location                                                                                                                                                       | Responsibility                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/components/app.tsx`, `shell.tsx`, `src/lib/navigation.ts`, `route-transition.ts`                                                                          | Client routing, shell and page transitions.                                  |
| `src/components/home.tsx`, `src/lib/home.ts`, `songs.tsx`, `song-search.tsx`, `new-chart.tsx`, `use-open-chart.ts`                                             | Home, Songs library, search and song creation pipeline.                      |
| `src/components/song-art.tsx`, `src/lib/artwork.ts`, `cover-wash.tsx`, `src/lib/cover-colours.ts`                                                              | Cover art, monogram fallback, cover stacks and ambient washes.               |
| `src/components/listen-on.tsx`, `src/lib/listen.ts`, `cover-preview.tsx`, `src/lib/cover-fidget.ts`                                                            | Listen on launcher, service sheet and full-screen cover preview.             |
| `src/components/chart-sheet.tsx`, `chart-timeline.tsx`, `chart-actions.tsx`, `src/lib/sheet.ts`                                                                | Chart sheet, lyrics view, timeline renderer and More actions.                |
| `src/components/section-edit-sheet.tsx`, `cut-page.tsx`, `src/lib/cut.ts`, `quick-input.tsx`, `src/lib/quick-input.ts`                                         | Section editing, Cut page and Quick input.                                   |
| `src/components/edit-lyrics-sheet.tsx`, `source-import.tsx`, `section-lyric-editor.tsx`, `section-lyrics.tsx`, `lyric-cue-sheet.tsx`, `src/lib/lyric-links.ts` | Whole-song lyrics, section copies, pinned lines and written cues.            |
| `src/lib/sectioning.ts`, `analyze-client.ts`, `slicing-state.ts`, `src/workers/`                                                                               | Section detection, role recalculation and baseline safeguards.               |
| `src/lib/bar-detection.ts`, `section-tempo.ts`, `bpm-discovery.ts`, `timing-review.ts`, `tap-tempo.ts`, `count-in.ts`                                          | BPM, bar counts, vocal entry, beat review, tap tempo and count-in.           |
| `src/components/use-auto-bpm.ts`, `use-timing-review.ts`, `section-timing.tsx`, `tempo-controls.tsx`, `timing-inspector.tsx`                                   | Timing hooks, section timing UI and Diagnostics inspector.                   |
| `src/lib/play-follow.ts`, `src/components/use-play-follow.ts`, `use-play-click.ts`, `play-transport.tsx`                                                       | Play & follow timer, smooth scrolling, playhead and Play click.              |
| `src/components/audio.tsx`, `sheet-audio.tsx`, `src/lib/preview-discovery.ts`, `preview-matching.ts`                                                           | Audio ribbon, preview matching and playback.                                 |
| `src/lib/reference-media/`, `src/components/reference-media*.tsx`, `use-reference-media.ts`                                                                    | A song's own audio file or video above its chart.                            |
| `src/components/song-hub.tsx`, `arrangement-preview.tsx`, `src/lib/collection-sort.ts`                                                                         | Song hub, arrangement previews and collection sorting.                       |
| `src/lib/drums.ts`, `drum-schema.ts`, `drum-notation.ts`, `beat-pad-layout.ts`                                                                                 | Drum key, tick grid, split beats, rhythm spelling and BeatPad geometry.      |
| `src/components/sheet-music-page.tsx`, `sheet-music.tsx`, `drum-editor.tsx`, `drum-stave.tsx`, `music-symbols.ts`                                              | Sheet Music collection, attachments, editor and SVG engraving.               |
| `src/components/setlists.tsx`, `new-setlist-sheet.tsx`, `setlist-detail.tsx`, `use-drag-reorder.ts`, `src/lib/setlists.ts`, `reorder.ts`                       | Setlists, running order, drag handles and entry resolution.                  |
| `src/components/gig.tsx`, `gig-dock.tsx`                                                                                                                       | Setlist and standalone gig mode.                                             |
| `src/components/pill-dock.tsx`, `ui.tsx`, `toast.tsx`, `use-visual-viewport.ts`, `src/lib/motion.ts`                                                           | Bottom pill, Shape-shifter, `PillSheet`, toasts and viewport/keyboard glide. |
| `src/components/settings*.tsx`, `use-claim-touch.ts`, `src/lib/settings-catalogue.ts`, `preferences.ts`, `src/app/settings.css`                                | Settings drill-down, live specimen, presets and preferences.                 |
| `src/components/workspace.tsx`, `src/lib/storage.ts`, `backup.ts`, `recently-deleted.ts`, `model.ts`, `model-core.ts`                                          | State, schemas, IndexedDB autosave, backups and Recently deleted.            |
| `src/components/export-page.tsx`, `export-inspector.tsx`, `print-page.tsx`, `src/lib/export.ts`, `render.ts`, `src/lib/print/`                                 | Shared export page, looks, layout engine, PDF, Markdown and plain text.      |
| `src/components/share-sheet.tsx`, `share-view.tsx`, `src/lib/share/`                                                                                           | Share links, QR codes, the shared page and saving from it.                   |
| `src/app/api/music/route.ts`, `src/lib/server/music.ts`, `src/lib/server/rate-limit.ts`, `src/lib/music-api.ts`                                                | Provider API route, adapters, rate limiting and browser client.              |
| `src/app/chrome.css`, `globals.css`                                                                                                                            | Screen chrome and base styles.                                               |
| `src/**/*.test.ts`, `e2e/`                                                                                                                                     | Vitest behaviour tests and Playwright browser tests.                         |
