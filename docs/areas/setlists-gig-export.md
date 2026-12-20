# Setlists, gig mode and export

Setlist running order, immutable fallback snapshots, live stage gig mode and the shared print/PDF/Markdown/text export surface.

## Key files

- `src/lib/setlists.ts`, `src/lib/reorder.ts` — entry resolution, cover selection (`setlistCoverSongs`, `coverWashSongs`), setlist documents and drag-drop gap geometry.
- `src/components/setlists.tsx`, `src/components/setlist-detail.tsx`, `src/components/new-setlist-sheet.tsx`, `src/components/use-drag-reorder.ts` — Setlists library, running order and drag handles.
- `src/components/gig.tsx`, `src/components/gig-dock.tsx` — setlist gig mode (`/setlists/:id/play/:entryId/:view?`) and standalone gig mode (`/charts/:id/play/:view?`).
- `src/components/export-page.tsx`, `src/lib/export-morph.ts` — shared export page (`/setlists/:id/export` and `/charts/:id/export`) and scroll-driven morph.
- `src/lib/export.ts`, `src/lib/render.ts`, `src/components/document.tsx`, `src/app/globals.css` — single rendering pipeline and print geometry.

## Invariants

- **Live link + immutable fallback:** Each setlist entry holds an `id`, a required immutable `versionId` snapshot, and an optional live `chartId`. `resolveSetlistEntry` uses the live chart when present and falls back to `versionId` if deleted — **never silently switch to another arrangement**. Existing `ChartVersion` IDs are strictly immutable. Entry IDs (not song IDs) define position so a song may appear twice.
- **Gig mode is strictly read-only:** Taps in gig mode never edit or mutate chart data. Cover art in gig headers stays plain and inert (no Listen on link or sheet). Hide lyric-picker buttons and editable empty fields.
- **Per-entry & standalone view pinning:** Setlist entries resolve view from `pinnedView` → `lastView` → available chart views; switching views updates `lastView` only, leaving `chart.view` untouched. Standalone gig mode pins via `Chart.gigPinnedView`, leaving `chart.view` and `updatedAt` untouched. Preserve `?focus=1`, `?lyricSize=` and `?chartSize=` across song navigation.
- **Gig swipe isolation:** Deliberate horizontal swipes in setlist gig mode navigate songs only (never Chart/Lyrics switching); vertical scrolling and interactive controls must not trigger navigation.
- **One export renderer:** Both setlists and single arrangements go through `chartDocument` / `setlistDocument` → `buildRenderDocument` for print/PDF, Markdown and plain text. Never add a second renderer. Export settings (`print*`) are reading preferences only; lyric-permission rules still hide unpermitted lyrics, and a lyrics-only chart always prints its lyrics even when `Lyrics: None` is selected.
- **Separate print geometry:** Keep screen chrome in `src/app/chrome.css` and printed document geometry in `src/app/globals.css` and `src/components/document.tsx`.

## Non-obvious gotchas

- **WebKit multi-column printing:** WebKit prints CSS multi-column layouts as a single column, so Two columns must stay packed into explicit per-page column pairs via `packColumns` (measured from the preview) rather than CSS multi-column fragmentation.
- **Safari print margins:** Safari adds its own unremovable page margins; when `printsWithOwnMargins` matches WebKit, set `@page { margin: 0 }`, drop paper gutters and measure pages with 16 mm margins instead of 14 mm gutters.
- **Export scroll morph (`export-morph.ts`):** Must run inside the page's own viewport-tall scroller (never the document scroller, so Safari's collapsing toolbar cannot resize it) using `ScrollTimeline` keyframes with a `requestAnimationFrame` fallback and a reduced-motion swap at `p = 0.5`. Measure layout on load/resize/font-load/content change — never per frame — and remeasure after any sheet releases scroll lock.
- **PDF filename:** Set `document.title` to the export's filename while the export page is open so browsers use it when saving a PDF.
