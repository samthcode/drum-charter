# Setlists, gig mode and export

Setlist running order, immutable fallback snapshots, live stage gig mode and the shared PDF/Markdown/text export surface.

## Key files

- `src/lib/setlists.ts`, `src/lib/reorder.ts` — entry resolution, cover selection (`setlistCoverSongs`, `coverWashSongs`), setlist documents and drag-drop gap geometry.
- `src/components/setlists.tsx`, `src/components/setlist-detail.tsx`, `src/components/new-setlist-sheet.tsx`, `src/components/use-drag-reorder.ts` — Setlists library, running order and drag handles.
- `src/lib/pre-gig.ts`, `src/components/pre-gig-sheet.tsx` — the pre-gig check: what a set still leaves unsure, and a fix for each.
- `src/components/gig.tsx`, `src/components/gig-pager.tsx`, `src/components/gig-dock.tsx` — setlist gig mode (`/setlists/:id/play/:entryId/:view?`) and standalone gig mode (`/charts/:id/play/:view?`).
- `src/components/export-page.tsx`, `export-inspector.tsx`, `print-page.tsx` — the one export page for charts, setlists and scores (`/charts/:id/export`, `/setlists/:id/export`, `/sheet-music/:id/export`): live pages, presets and the contextual inspector.
- `src/lib/export.ts`, `src/lib/render.ts` — export documents, presets (`resolveLook`) and file names.
- `src/lib/print/` — export looks and controls (`look.ts`), the layout engine (`layout.ts`, `notation.tsx`), font metrics (`fonts.ts`, `font-metrics.json`), Markdown/text with drum tab (`text.ts`) and the lazily loaded PDF writer (`pdf.ts`).
- `src/lib/share/` — share links: what is sent (`fields.ts`, `codec.ts`, `score-text.ts`), size limits and labels (`link.ts`), QR codes (`qr.ts`) and saving to a library (`library.ts`).
- `src/components/share-sheet.tsx`, `src/components/share-view.tsx` — the one Share sheet for charts, scores and setlists, and the page a link opens (`/s#…`).

## Invariants

- **Live link + immutable fallback:** Each setlist entry holds an `id`, a required immutable `versionId` snapshot, and an optional live `chartId`. `resolveSetlistEntry` uses the live chart when present and falls back to `versionId` if deleted — **never silently switch to another arrangement**. Existing `ChartVersion` IDs are strictly immutable. Entry IDs (not song IDs) define position so a song may appear twice.
- **Gig mode is strictly read-only:** Taps in gig mode never edit or mutate chart data. Cover art in gig headers stays plain and inert (no Listen on link or sheet). Hide lyric-picker buttons and editable empty fields.
- **Per-entry & standalone view pinning:** Setlist entries resolve view from `pinnedView` → `lastView` → available chart views; switching views updates `lastView` only, leaving `chart.view` untouched. Standalone gig mode pins via `Chart.gigPinnedView`, leaving `chart.view` and `updatedAt` untouched. Preserve `?focus=1`, `?lyricSize=` and `?chartSize=` across song navigation.
- **Gig swipe isolation:** Deliberate horizontal swipes in setlist gig mode navigate songs only (never Chart/Lyrics switching); vertical scrolling, screen edges, sliders and sideways scrollers must not trigger navigation. A swipe may start on a button; its click is then dropped.
- **One song on stage:** `GigPager` mounts at most two songs: the one on stage, and one peeking in or leaving (`gig.standby`). A standby song is inert and must not touch the scroll, keys, dock, click or follow. The dock lives outside the songs (`GigDockHost`), filled by the song on stage through `GigDockSlot`, so it and its focus survive a song change.
- **Pre-gig check never nags:** It reports only on the setlist page and never blocks a gig. “Fine as it is” is remembered per entry in the optional `gigOkay`. A settled line is worked out from the library as it is now (`gigFixNow`), never from what was tapped, and its Undo (`undoContentFix`) takes back that fix alone.
- **Uncertainty stays visible:** Estimated bars keep their `?` in Gig unless `gigShowEstimates` is off.
- **One export renderer:** Charts, setlists and scores all go through `buildRenderDocument` (scores straight from their sheet) and then one layout engine, `src/lib/print/layout.ts`, which returns pages as display lists. The SVG preview and the PDF writer draw the same display list, so the saved PDF is exactly the preview. Never add a second renderer, print stylesheet or `window.print()` path. Markdown and plain text come from the same document (`text.ts`).
- **Looks are presentation, never content:** An export's look is a preset plus edits, stored optionally on `Chart.exportLook` (with per-section exceptions), `Setlist.exportLook` and `Library.looks.scoreLooks` / `scoreLook` (with optional `defaultPreset` and `defaultScorePreset`). Writing a look never bumps `updatedAt`. Lyric-permission rules still hide unpermitted lyrics, lyric attribution sits under the title only when lyrics print, and a lyrics-only chart always prints its lyrics whatever the lyric setting. The one exception is Without lyrics on the lyric notice (`useLyricNotice`): `withoutLyrics` strips the finished documents, whatever their settings, so a lyrics-only song in a mixed setlist prints its heading alone. A setlist uses each live chart's section exceptions, never a saved copy's.
- **Same metrics everywhere:** Layout measures text with `font-metrics.json`, advance widths only (no kerning, ligatures or synthesis), and the preview and PDF switch those features off too. Regenerate the metrics with `node --import tsx scripts/font-metrics.ts` whenever a file in `public/fonts` changes (a unit test compares them). Ship the OFL font files unmodified: Edwin and Petaluma have Reserved Font Names.
- **A share link is the whole item:** Everything is in the `#fragment`, which browsers never send to a server. Never put it in a path, query, log or request. Links are kept for years, so version `1` must stay readable: only add optional fields, and never change what a code or a field means. Each field of a shared model is listed in `codec.ts` as sent or `unsent`, so a new one does not compile until that is decided. Weigh up whether sharing it is a good idea (privacy, link size, use to someone else). If you do share it, no permission is needed, but say so prominently in your reply and the PR.
- **Audio and YouTube links are never shared:** The Share sheet says so when a song has either. A backup keeps the YouTube link but not the audio file.
- **LRCLIB's words are never sent, only matched:** Charts go through `dehydrateChartLyrics`, and typed lyrics go only when chosen. Lyrics are looked for one chart at a time.
- **Opening a link saves nothing:** The shared page reads a library made from the link inside `ReadOnlyWorkspace`, so gig mode shows it as it is and cannot reach the device's own. Only Save to library writes, through the backup merge.

## Non-obvious gotchas

- **Sharing needs the tap:** Web Share only works straight from a user gesture, so the page makes the PDF in the background as the preview settles and Save PDF hands over bytes that are already made. Share sheets are for coarse pointers that can share files; everything else downloads `exportFileName(...).pdf`.
- **Offline exports:** `pdf-lib` and fontkit load on demand; their chunks are precached with the rest, and `next.config.ts` adds every file in `public/fonts` to the service worker's precache.
- **Glyph fallback:** A character missing from the chosen face (Petaluma has no `—`, `·` or `×`) is drawn per run in Atkinson, then Edwin, in the same style. Measurement and drawing share `segments()`, so fallback never shifts a break.
- **Persisting looks:** Taps save at once; slider drags save once they settle. Saving is a whole-library `mutate`, so never write on every drag step.
- **PDF filename:** Set `document.title` to the export's filename while the export page is open.
