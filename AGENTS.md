<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# DrumCharter

Account-free drum charts in the browser. The song page is one dark chart sheet plus a lyrics page. Home search, the library, and setlists stay around that.

## Product shape

- **Chart** is one editorial table: Section, Bars, Notes, with a timeline spine. Section type is coloured text at 15px, not a large pill. Chorus is the orchid anchor (`#B997E8`) with a ringed dot and a dual-edge spotlight along the row. Cues are diamond nodes with the same spotlight, crimson or amber, at the same 15px size. Markers sit on the centre of the spine. The song header sticks while the chart scrolls. The chart page uses the same Stage Pulse as Home, kept in the dock band so it does not sit behind the rows. Bar counts are optional.
- **Selection cap editing** morphs those mounted rows into quiet unified pills. Section type has its chevron on the left; counts and notes edit inside the pill. A separate end-cap radio or blank row space selects a section. Keep unselected rows compact; only the selected row reserves space for borderless Add above/below tags, with Delete right-aligned beside Add below. Fields share the outer selection surface, with quiet separators and keyboard-focus underlines. Column headers morph between positions; one shared selection frame moves the outline, rail, add tags and Delete together; the BPM control stays in place. The spine stays exactly 1px, and the tag connectors match its colour. Circle, ringed chorus and cue diamond markers grow into 44px highlight targets in edit mode, cycling Off / Orchid / Amber / Crimson. Edit text visually matches the chart's 15px type while mobile inputs retain a computed 16px size to avoid Safari zoom. Bar suggestions are 8, 16 and 32; free-form expressions remain valid. Preserve reduced motion, keyboard access, session undo and the editorial reading view. Do not restore the old expanding chip panel.
- **Lyrics** is the same song with no chart required. Songs may be lyrics only, a chart only, or both. Chart / Lyrics sits in the bottom dock next to Search. A lyrics-only song does not auto-detect sections.
- Adding lyrics to a chart detects sections with the existing analyzer (`analyzeStructure` via `analyzeInWorker` and `captureAnalysis`). Do not rewrite that heuristic. The Auto-detect chip shows only on an empty chart that has never been detected. Re-detect and Revert live in More.
- Time signature and alternate charts stay in **More**. BPM is the floating count-in above the dock. When unset, that control is a Set BPM input in both normal and edit mode. Once set, change or clear it through More → Tempo. More groups song settings, available history actions, lyric structure tools, arrangements and project actions. Edit is the circular pencil. Do not add a second preview or export page for a single chart. Setlist printing still uses the document renderer.
- **Setlists** follow the chosen working arrangement for gig view and printing. Entry `chartId` is optional; legacy entries resolve their saved version's chart ID. Required `versionId` retains an immutable recovery copy. Never silently switch to a different arrangement when a linked chart is deleted. New versions optionally retain lyric source so lyrics-only snapshots survive deletion. Backups and IndexedDB remain schema version 1.
- **Gig view** at `/setlists/:id/play/:entryId/:view?` reuses the chart sheet in reading mode. Open a row or Start set. Previous/next buttons and deliberate horizontal swipes follow the running order on Chart and Lyrics. Preserve the current view when supported; otherwise use the available view. Vertical scrolling and interactive controls must not navigate. Entry IDs, including repeated songs, define position.
- **Shape-shifter** is the single 54px gig dock. Its back arrow stays centred and stationary while navigation slides left and the selector enters from the right (360ms). Selection confirms briefly, then reverses the transition. Use the horizontal swap icon; left-align View and Up next. Disable switching when only one view exists. Keep panels mounted with inactive panels inert. The moving selection pill owns the background: no competing hover/pressed fills or sticky tap feedback. Preserve keyboard focus and reduced-motion support. The normal editing dock remains available outside gigs.
- Reorder setlist rows using their drag handles (mouse or touch), or Reorder and Move up/down. Persist the order and announce changes. Screen rows are flat with 44px art and inset hairlines; print geometry remains separate.

## How to change it

- **YAGNI and DRY.** Add a field or a control only when the current sheet cannot say the thing. Prefer one code path.
- **Prefer deletion.** When a flow replaces an old one, remove the old components, routes, and CSS. Do not keep a parallel editor, preview, or stylesheet.
- **One visual language.** Flat editorial layout on `#08080c`. The Stage Pulse background is the one shared atmosphere, used on Home and the chart page. No floating cards or drop shadows. A `1px` border is for an interactive control (search, icon button, menu, chip), not for sections or pages. Album art sits in the header; if it is missing, use the monogram. Share controls from `src/components/ui.tsx` and tokens in `src/app/chrome.css` instead of a new skin.
- **v1 backups stay valid.** IndexedDB and project files are schema version 1. New chart, section, and view fields stay optional. A chart saved before this sheet must open with its sections, counts, notes, and lyrics intact.
- **Tests check behaviour.** Vitest for line text, cues, grouping, and backup parsing. Playwright smoke tests for creating a line, switching Chart / Lyrics, and lyrics-only creation. Do not assert CSS pixels, colours, or bounding boxes.

## Where things live

- Sheet behaviour: `src/lib/sheet.ts`. Song page: `src/components/chart-sheet.tsx`. Shared reading/editor rows: `src/components/chart-timeline.tsx`; text and row continuity: `src/components/timeline-motion.ts`.
- Setlist resolution, documents, order and view fallback: `src/lib/setlists.ts`. Running order: `src/components/setlist-detail.tsx`. Gig route and dock: `gig.tsx`, `gig-dock.tsx`.
- Songs, sections, and backup parsing: `src/lib/model.ts`, `src/lib/storage.ts`.
- Screen chrome: `src/app/chrome.css`. Printed setlist geometry stays in `src/app/globals.css` and `src/components/document.tsx`.
