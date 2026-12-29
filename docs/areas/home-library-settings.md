# Home, library, Listen on and Settings

Home layout and pinning, Songs library, Song arrangement hub, collection sorting, Listen on links, full-screen cover preview and Settings/presets.

## Key files

- `src/components/home.tsx`, `src/lib/home.ts` — Home wordmark, Latest header, quiet backup reminder, pinned/recent setlists and recent cover grid.
- `src/components/songs.tsx`, `src/components/song-search.tsx`, `src/components/new-chart.tsx`, `src/components/use-open-chart.ts` — Songs library (`/songs`, `/library`), search and creation pipeline.
- `src/lib/search.ts` — library search and its ranking; `src/lib/song-list.ts`, `src/components/song-filters.tsx` — what a Songs row says, sorting and filters.
- `src/components/add-to-setlist-sheet.tsx`, `src/components/delete-item.tsx`, `src/lib/export-selection.ts` — what can be done with several chosen songs.
- `src/components/song-hub.tsx`, `src/components/arrangement-sheet.tsx`, `src/components/arrangement-preview.tsx`, `src/lib/collection-sort.ts` — Song hub (`/songs/:id`), arrangement previews and per-collection sorting.
- `src/components/listen-on.tsx`, `src/lib/listen.ts`, `src/components/cover-preview.tsx`, `src/lib/cover-fidget.ts` — Listen on cover button, service sheet and interactive cover preview.
- `src/components/song-art.tsx`, `src/lib/artwork.ts` — cover loading (`artworkCandidates`), session fade-in-once cache and monogram fallback.
- `src/components/settings*.tsx`, `src/components/use-claim-touch.ts`, `src/lib/settings-catalogue.ts`, `src/lib/preferences.ts`, `src/app/settings.css` — drill-down Settings, live specimen, presets and search index.

## Invariants

- **Home hierarchy:** Centred wordmark, cardless Latest header (`homeRecents`) with `CoverWash`, optional quiet hairline backup reminder (never a boxed banner), at most three setlist rows (excluding any pinned setlist card), and Recent Songs filling whole grid rows (`homeRecentCount`, never repeating Latest) ending in the dashed All songs tile.
- **Working arrangements only:** Omit songs with no working arrangements from the Songs library list, counts and Home search. Prepared setlist snapshots remain usable after song/chart deletion.
- **`Main` vs `Current` arrangements:** Keep these distinct. `Song.mainChartId` (crown marker, no redundant "Main" text suffix) is the arrangement a song opens, and only the user moves it. `settleMainCharts` stores one as soon as a song has several, keeping whichever was main before the change; with nothing stored, `mainChart` takes the latest edit among the fullest arrangements, so an empty one never stands in for a finished one. Changing it never mutates chart timestamps, lyrics or setlist snapshots. `?current=:chartId` in `/songs/:id` tracks only which chart the user navigated from. Home and menu Recents always link to the latest edited chart.
- **What Enter opens:** One shared search sheet (`SearchSheet`) serves every route (also triggered by `/` and `⌘K` / `Ctrl+K`). The row Enter will open is always highlighted and arrow keys move it: the closest name in the library, else the first recording, and never a setlist that merely contains a match or a new empty chart (Quick input and Blank chart stay pinned in the sheet footer and zero-query launcher). Enter before the catalogue answers waits visibly, and typing on cancels it. Search never filters the Songs list behind it.
- **Adding an arrangement:** `NewArrangementSheet` is the only way: blank (at the song's tempo and time signature) or a copy of one the song has. It says which and opens the result.
- **Back from the Song hub:** Returns to the Songs list or setlist it was opened from, at the same place (`openedFrom`). Opened from anywhere else, it goes to the current arrangement.
- **Deleting offers Undo:** `DeleteItemDialog` passes `onDeleted` an exact `undo` (`undoDelete`), which also returns main status. Restoring later from Recently deleted leaves the current main alone. Either way an arrangement returns between its old neighbours (`siblings`), not to an index, because new charts are added at the front of `Library.charts`.
- **Say "arrangement":** Never "variant", "alternative" or "version" for one of a song's charts. The stored default name "Main chart" stays, as existing libraries hold it.
- **Arrangement touch targets:** The whole arrangement title bar and timeline preview open that chart; keep the three-dot menu outside those links as a separate touch and keyboard target. Deleting an arrangement stays in the song hub and never auto-selects another arrangement.
- **Sorting is a reading preference:** `sortCollection` / `PillSortStrip` (and `sortSongs` / `SongFilterSheet` in Songs) store per-collection sort preferences in localStorage (`drumcharter:sort:v1:*`) without modifying library records. Never reorder Recents, catalogue relevance, inline comparison tabs or gig running order. Songs' filters last only while the app is open.
- **Listen on builds links only:** Nothing is fetched or stored on the song. Apple Music uses the stored iTunes `sourceUrl`, Deezer uses the preview match, and other services open search links (`Drum covers` / `Drum cams` link to YouTube search without naming YouTube or allowing them as default). Holding the cover to open the sheet swallows the release click and blocks text selection until pointer-up.
- **Settings & presets:** Settings uses a live `ChartTimeline` specimen (`role="img"`, tapping jumps to `/settings/:page#row`). Presets (max 12) store per-page preference snapshots, survive **Reset settings**, and **never** include personal items (`pinnedSetlistId`, `listenProvider`/`listenProviders`, or `Diagnostics` Timing inspector). Each preset group is one page; `Listening` and `Backup & storage` belong to no preset. When a setting moves to another page, change only its `page` in `SETTINGS_INDEX`: `settingsRowPage` sends old links on. Printing stays on the export page and sorting stays in each page's Sort pill, not in Settings.

## Non-obvious gotchas

- **Spotify search URL split:** Spotify's mobile site requires `/search/results/<query>` while desktop requires `/search/<query>` (selected via `isMobileUserAgent` in `src/lib/listen.ts`).
- **Scrub tiles vs vertical scroll:** Quick-access scrub tiles on Settings use `useClaimTouch` so vertical drags scroll the page naturally while sideways drags claim the touch for scrubbing.
- **Search debounce & cancellation:** Catalogue searches debounce for 450 ms (lyric/preview searches 250 ms) and propagate `AbortSignal` through `/api/music` so cancelled queued queries do not consume provider slots.
- **Legacy preferences:** Unknown or removed settings (`defaultBeatUnit`, `barSuggestions`, `defaultView: 'last'`, stage profiles) must be dropped or mapped safely when loading old backups.
