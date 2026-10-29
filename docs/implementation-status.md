# MVP implementation status

This is a **working initial MVP foundation**, not a declaration that every detail in the planning proposals has shipped or that it is ready for unrestricted public/commercial launch. Start with the [root README](../README.md) for setup and use.

## Implemented vertical slices

| Area | Current implementation |
| --- | --- |
| Account-free UX | No accounts, login gates, auth vendor, or chart database. Device-local library and explicit backup/privacy disclosure. |
| Discovery | Apple song search by default; optional MusicBrainz alternative; recording confirmation; local song bookmarking; metadata source links. Existing saved provider references are preserved. |
| Lyrics | Identified LRCLIB lookup, candidate/version/duration selection, instrumental state, optional synchronized text, manual paste, explicit third-party text permission acknowledgment. |
| Auto-sectioning | Local Worker; explicit headings; stanza boundaries; exact/fuzzy passage recurrence and family grouping; contextual verse/pre-chorus/chorus/bridge suggestions; neutral fallbacks; separate boundary/label evidence bands. |
| Instrumental sections | Explicit source headings, first-class empty sections, confirmable Intro?/Outro? template candidates with unknown counts; unconfirmed candidates excluded from exports. |
| Manual slicing | Line-based cuts; move boundaries; merge; names/types; protected names; undo/redo; optional classification-only suggestions; local review restoration. |
| Chart editor | Independent occurrences, duplicate/reorder/remove, chart variants, BPM with beat unit, meter, bars, pickup notes, per-bar tempo/meter instructions, section notes, selected lyric cues. |
| Saving | IndexedDB with revision-checked atomic writes, schema validation, immutable saved-version enforcement, accurate save states, stale-tab conflict/recovery, in-memory fallback for unavailable storage. |
| Portability | Editable chart/setlist project and full-library JSON files; validation, dependency closure, safe ID collision remapping, non-destructive imports, fresh-profile restore. |
| Rendering | Shared resolved document for preview, print, Markdown, and text; all/opening/selected/no lyrics; section overrides; notes; independent title/section highlighting; font/density/paper settings; draft/unknown-data warnings. |
| Files | Copy/download Markdown/plain text with clipboard fallback; browser Print / Save as PDF on A4/Letter; 14 mm internal gutters retained on every page, including setlist transition notes. Generated files/audio/media URLs are not persisted in the application. |
| Setlists | Ordered/repeatable pinned chart versions, transition notes, explicit newer-version updates, fixed source/config snapshots, project backup, combined print/Markdown/text. |
| Previews | Optional Deezer candidate lookup and explicit selection; one native 30-second player, no autoplay, pause/progress/source link, transient media only, stop on navigation/recording change. |
| Score discovery | Honest external searches/resource links, not claimed verified free-score results or mirrored downloads. |
| Design | Solid light/dark/system themes, restrained corners, desktop studio layout, mobile Arrange/Edit/Preview views, non-drag controls, labeled fields, focus/skip navigation. |

## Validation completed

- `npm run check`: TypeScript, ESLint, **57 passing Vitest tests**, and optimized Next.js build.
- Production-build browser run: **15 passing Chromium tests**, with the live-network test intentionally skipped.
- Separate opt-in live smoke check: Apple default search, LRCLIB lookup, Deezer preview matching, and provider preview URL retrieval passed. MusicBrainz also passed earlier smoke testing, but is now optional following user feedback about disruptive throttling. These checks did **not** download/play real preview audio or prove territory/repertoire coverage.
- Browser tests include Worker execution, manual slicing/naming preservation, draft reload, copy/download, fresh-profile backup restore, pinned-version setlist stability, provider outage, clipboard denial, disabled storage, conflicting tabs, and a mobile viewport.
- A4 and Letter PDFs were generated with the production app. PDF metadata confirmed the page sizes; extracted text included the title, BPM/beat unit, final chorus, and section notes, without application navigation. PDF.js geometry regression tests verify all four gutters on every page of long charts and setlists with browser page margins forced to zero. A focused Firefox 157.0.1 check also verified gutters across a five-page PDF with zero page margins; the reported original PDF was confirmed to have zero left clearance.
- Automated WCAG A/AA checks passed on the library, editor in light/dark, and export screen. This is not certification or a replacement for keyboard/screen-reader/cross-browser review.
- Dependency audit reported no known vulnerabilities at validation time.

## Deliberate first-build limitations / next priorities

1. **Benchmark automatic sectioning against real repertoire.** Current tests use original/permitted fixtures and an original demo. Confidence bands are heuristic evidence categories, not calibrated probabilities. Songs with repeated verses, short refrains, substantially rewritten choruses, unusual forms, or inconsistent paragraphing need further evaluation. The current engine uses paragraph cues, bounded repeated-span discovery when paragraphing is absent, and sequence similarity; it does not implement the full joint segmentation/beam-search design in the longer-term specification.
2. **Full-song timing is not musical analysis.** LRC offsets/multiple timestamps are parsed, but gap-based instrumental inference, exact instrumental lengths/downbeats, automatic BPM/meter/bar detection, and full-audio analysis are not implemented. Intros/outros from unlabeled lyrics remain confirmable templates.
3. **Safe reanalysis is conservative.** Existing accepted arrangements are reanalyzed in a new variant from the original import. Full in-place proposal diffs/rebasing are future work; current/manual cuts and notes are never silently overwritten by a rerun. Main-editor undo is session-local; slicing review history is persisted.
4. **No automatic cross-provider ISRC match yet.** Preview candidates are explicitly chosen using displayed title/artist/album/version/duration. Only primary recording identity is saved; Deezer URLs/player state are ephemeral and preview matches are looked up again as needed.
5. **Browser/print polish remains.** The automated suite uses Chromium/Chrome, including a mobile viewport, and a focused zero-margin Firefox print check has passed. Full real-device Safari/WebKit/Firefox coverage, manual screen-reader checks, broader long-section patterns, and native printer-dialog/pagination settings still need review. Combined setlists currently print on A4; individual charts also support Letter. No direct server PDF, DOCX, two-column pagination, or guaranteed byte-identical future PDF reproduction.
6. **Local-first is not a backup service.** No accounts/cloud recovery, cross-device sync, offline startup/PWA guarantee, or browser-storage encryption. Restore currently accepts up to 20 MB per file; use individual project files for large libraries. Heavy-library performance, richer migration fixtures, and backup-size UX need further work. Per-item archive/recovery and richer version-history UI are not included yet.
7. **No unrestricted deployment assumptions.** Configure the real provider contact and review service/content/territory/commercial terms. Deezer previews are production-disabled by default. Throttling/cache state is single-process; shared quota coordination and host-level abuse controls are required before scaling public endpoints.
8. **No full-notation/public-sharing product.** Linked sheet music is not imported or engraved, and collaborative editing, public chart publishing, moderation/rights workflows, and optional accounts are deferred.

The [consolidated plan](planning/README.md) remains the product direction; its independent proposals and detailed sectioning specification include future work beyond this first implementation.
