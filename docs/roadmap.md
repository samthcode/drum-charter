# Roadmap

The core chart, library, export, and setlist workflows are implemented. Current behavior is described in [architecture and workflow](architecture.md).

This is a working collection of ideas and known gaps while product direction is being decided. Beyond the original TODO list, items are retained for consideration without a fixed order, schedule, or release commitment. Earlier M0–M3 build milestones are [archived](archive/planning/README.md#7-delivery-milestones).

## Existing TODO ideas

### Current mobile-first refresh

Use focused mockups for structural decisions, then implement the straightforward fixes without a separate mockup review for each one. Reuse the existing pill and selection language. Phone reading space, touch interaction and motion take priority.

Design work, in order:

- [x] Merge the app and song headers to give the chart more vertical space.
- [x] Section-linked reader: tap a section for its lyrics, pin an independent cue, align sections/lyrics on desktop and focus the reading view.
- [x] Section-text editing: lyric sheet supports full-song range selection, individual corrections and local-copy editing without assuming detected boundaries are correct.
- [x] Arrangement management: song hub with full timeline previews, switching, naming, independent copies and safe deletion.
- [ ] Navigation: decide whether to replace the sidebar.
- [ ] Larger layout changes uncovered by the UI consistency audit.

Lyric data requirement: sectioning copies lines from the main song text into each section. Section edits and cue choices must not modify the main text, another section, another arrangement or an immutable setlist snapshot. Refreshing from the source is explicit and must not silently replace edited section copies.

Straightforward fixes after the design work:

- [ ] Reduce empty space above the bottom dock.
- [ ] Fix the cramped lyrics editor and add a lyric-size slider.
- [ ] Reduce the minimum section-title width, give notes more room and reduce notes text size.
- [ ] Allow custom section titles.
- [ ] Restore the 30-second song preview and BPM tapping.
- [ ] Improve desktop shape sizing and sharpness.
- [ ] Verify and complete homepage setlist search.
- [ ] Add the chart's empty-section state.
- [ ] Exclude deleted songs from search and retry temporary provider limits automatically.
- [ ] Add a visible Edit chart button to the setlist view.
- [ ] Animate the sidebar if it remains.
- [ ] Audit unreachable pages and obsolete routes.
- [ ] Clean up smaller inconsistent UI elements.

Remaining items carried over from `TODO.md`:

- Add compact vertical song roadmap like on the homepage

The live preview button now sits at the right of the editor toolbar. On wide desktop screens, the preview fills the right half of the workspace alongside the song title and toolbar, with independent scrolling for the whole left editor pane and the document. A draggable, keyboard-accessible divider adjusts the preview width while keeping table actions within the editor.

The original song-page and chart-navigation items are implemented: each song has a page listing its charts, and the editor/export page has a chart picker and a link back to the song. See [architecture and workflow](architecture.md#application-boundary).

## Known gaps and retained improvements

### Sectioning and evaluation

The [local structure lab](structure-lab.md) now supplies source-annotated seed songs, heading-masked and unformatted benchmarks, simple baselines, reproducible proposals, human/model review history, and tuning/held-out experiment cycles. The engine combines matching formatted and synchronized lyrics and offers uncertain timing-gap candidates. This is an incremental evaluation foundation; the remaining work below concerns representative, recording-verified evidence and stronger inference.

- Benchmark real, correctly matched recordings/lyrics with musician annotations. Measure boundary/role accuracy, repeat-family grouping, confidence precision and coverage, false instrumental suggestions, correction effort, and Worker latency against simple baselines.
- Cover repeated verses, short refrains, extended/rewritten final choruses, unusual/through-composed forms, inconsistent stanza breaks, incorrect headings, repeat shorthand, ad-libs, multilingual text, and malformed timing. Keep tuning and held-out songs separate.
- Consider richer repeated-span detection and joint segmentation/role search if evaluation demonstrates a benefit. The current engine uses simpler heading/stanza/repetition heuristics.
- Validate the new full-song lyric-timing gap candidates against correctly matched recordings, especially vocal sustains, omitted lines, false instrumentals, and actual passage boundaries. Parsed timestamps alone do not establish musical counts or downbeats.
- Consider repeat comparison, alternative hypotheses, boundary-preserving naming assistance, and safe reanalysis diffs/rebasing. The old approval UI is historical; any future assistance needs a fresh workflow decision that fits direct editing.
- Preserve manual edits, original lyric occurrences, annotations, immutable versions, and pinned setlists through any analysis changes. An optional LLM refinement would need evidence of benefit and explicit privacy/content decisions before sending lyrics elsewhere.

### Editing, library, and storage

- Review long-song and mobile editing density, keyboard/touch operation, and large-section patterns alongside the existing TODO ideas.
- Improve heavy-library performance, backup-size feedback, and migration/legacy-format fixtures. Imports currently accept up to 20 MB per file; the entire library is saved as one revision-checked IndexedDB record.
- Consider richer version-history UI, trash/deletion undo, archive/recovery flows, library tags/sorting, and clearer variant organization. Existing deletion recovery uses explicit project/library backups.
- Consider clearer backup reminders/history and import summaries. A download timestamp cannot prove a backup was retained or restored successfully.

### Browser, accessibility, and print

- Broaden real-device Safari/WebKit and Firefox coverage, manual keyboard/screen-reader review, zoom/reflow checks, and native print-dialog/printer testing. Existing automated checks are described in [development](development.md#coverage-and-limits).
- Exercise longer sections, grayscale output, and pagination across browser/font combinations.
- Consider Letter setlists, more paper/page-break controls, landscape/two-column layouts, and richer templates if useful. The dedicated look editor was removed; chart profiles and optional appearance settings still render and round-trip in backups. Individual charts currently offer A4/Letter; setlists use A4.
- Retain DOCX and direct PDF as possible export additions. Direct reproducible PDF output would need a pinned renderer/font setup and layout tests; browser printing is the current implementation.

### Providers and deployment

- Improve recording identity matching, potentially using cross-provider ISRCs. Current preview matching uses title/artist/version/album/duration and allows explicit correction.
- Evaluate preview and lyric matching across representative repertoire and territories; prior sample smoke tests do not establish broad coverage.
- Decide deployment host/region/budget, supported browsers, commercial scope, territories, provider permissions/attribution, and lyric display/retention/export policy before public release.
- Add shared quota/cache coordination or a provider gateway before multi-instance/serverless scaling, plus host-level abuse controls for public provider endpoints. See [deployment constraints](providers.md#deployment).
- Consider additional licensed enrichment and repertoire-specific score discovery. Current score links are outbound searches/resources; deeper discovery/import needs validated coverage and content permissions.

## Larger possibilities retained from earlier plans

These remain ideas to revisit rather than an assumed next phase:

- Optional accounts, cloud backup/cross-device sync, and explicit local-to-cloud import while preserving account-free use. Cloud ownership, authorization, conflicts, and migrations would need their own design.
- Offline startup/PWA support and any stronger local privacy/encryption model. Discovery still needs network access; offline audio storage is outside the current preview design.
- Explicit linked/shared section content with clear edit scopes and a way to make occurrences independent. Current repeated sections are independent copies.
- Collaboration and public chart publishing, including rights, access control, moderation, and abuse handling.
- Better templates, performance packages, setlist presentation overrides, and duration estimates that distinguish recording length from chart-performance estimates.
- Full notation, MusicXML/MIDI, audio transcription, automatic audio-based BPM/meter/bar detection, and full-song streaming remain outside the present product scope. Revisit only with an explicit change of direction and suitable technical/provider arrangements.

The [archive](archive/README.md) keeps the original algorithm proposals, UX alternatives, future relational schema, provider research, and redesign evidence for reference. Their presence does not make them implementation requirements.
