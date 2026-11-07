# Architecture and workflow

This describes the current implementation. The [roadmap](roadmap.md) holds possible changes; [archived plans](archive/README.md) preserve earlier alternatives.

## Application boundary

DrumCharter is a Next.js/React application with strict TypeScript and Zod schemas. A client workspace owns the device-local library. The Node backend serves bounded music-provider requests through `/api/music`; there are no server chart CRUD endpoints, user accounts, or cloud chart database.

The library opens at `/` or `/library`. Other routes are `/new`, `/search`, `/settings`, `/songs/:id`, `/charts/:id/edit`, `/charts/:id/export`, `/setlists`, and `/setlists/:id`. The catch-all page renders the client workspace; `src/components/app.tsx` selects the view from the path.

Song titles and rows in the library open the chart directly when a song has exactly one chart; songs with multiple charts or no charts open their dedicated song page. Song pages list chart variants with section counts, tempo, meter, and edit dates. The full chart row is a native link, with separate Export and Delete actions. Users can also create a blank chart for that song. Direct chart links and the recently edited chart remain available in the library. The editor and export page offer **Back to library** for single-chart songs, or **Back to song** for songs with multiple charts. In the editor, this back link sits beside the song heading; the **Chart** picker shares the existing chart-name slot with a rename pencil and a New chart button that creates a blank sibling for the current song. The picker is hidden for single-chart songs; the metadata controls share 32 px heights on mobile and 36 px on desktop, with centered 16 px icons and matching hover feedback. The export page retains its compact chart navigation row. Chart actions use the same Headless UI and floating popup system as selectors, with an ARIA action menu, arrow-key navigation, typeahead, Escape dismissal, outside-click handling, and focus return. Popup items use 44 px minimum heights on mobile. Switching charts preserves the editor/export route mode and locally saved edits; saved versions remain separate from chart variants. The workspace retains its earlier border, corner, and divider styling; the action menu uses square selector popup corners.

## Authoring workflow

Charts for each song share creation order across the picker, library, and song page. The first chart defaults to **Main chart**. Additional blank or imported charts use automatic **Arrangement 2**, **Arrangement 3**, and later names. Deletion closes gaps immediately, including in the name editor and working export/preview. Explicit renaming switches that chart to a custom name; saved versions and pinned setlists retain their frozen names. Earlier generated Arrangement N names are recognized when loading older libraries.

When custom chart names collide within a song, matching **· Chart N** display labels number that name group in creation order. Deleting the middle of three Main charts changes the surviving third label to **Main chart · Chart 2** everywhere it is selected or displayed, including working export/preview. Other named groups count independently; these disambiguation labels do not rename stored custom content.

### Starting a chart

Search uses Apple by default, with MusicBrainz as an explicit alternative. Recording confirmation offers LRCLIB lyric candidates and a permission acknowledgment. Manual metadata, pasted lyrics, instrumental charts, and lyrics-free sections remain usable when providers fail.

New lyric sources start as an untouched raw section. The slicing panel runs local analysis in a Worker and applies the inferred sections and types directly if that untouched state still matches. There is no separate type-approval step. Unknown types remain unassigned and all types are editable. Late results cannot overwrite intervening edits or a separate slicing draft.

### Editing the chart

**Slice lyrics** is a permanent editor tab. Cuts, types, bars, tempo/meter overrides, and notes edit the chart directly and share chart undo/redo with Arrange/Edit. Opening the tab does not automatically scroll to a section; the outline is an intentional jump control. **Done** opens Arrange without changing chart content or history.

Sections are independent occurrences. Repeated choruses can have different lyrics, counts, cues, and notes. Titles are generated from type and occurrence order unless a custom title is supplied. Re-Intro is a distinct type. Older custom titles and frozen versions are retained.

Splits happen inline between source lyric lines. New counts are left unknown for review; previous annotations are preserved in notes. Moving a boundary clears affected counts and retains their old values in notes. Merge/split operations preserve annotations or refuse an operation they cannot safely represent. Counts are positive whole numbers or unknown; pickups have separate annotations. Lyric length never determines musical counts.

New charts assume editable 4/4. BPM and bar counts start unknown. Tempo includes an explicit beat unit; tempo/meter changes continue through the arrangement until changed again. Chart-wide settings, section overrides, and within-section bar changes are distinct. **Tap BPM** measures user taps and applies the displayed tempo as one undoable edit; it does not analyze audio or rewrite frozen versions.

Arrange shows a compact roadmap with an inspector beneath the selected row. The live preview toggle sits at the right of the toolbar. At desktop widths of 1200 px and above, the docked preview fills the right half of the workspace alongside the song title and toolbar; the entire left editor pane (song title, toolbar, arrangement, and section inspector) scrolls together, independently of the document, within the available viewport height. Drag the divider or focus it and use Left/Right arrows to resize the panes. The preview open/closed state and preferred width are saved in this browser across editor visits and reloads; temporary viewport constraints do not overwrite it. Double-click or press Enter to restore and save equal widths; the editor retains at least 560 px and the preview at least 360 px. Table text columns shrink to keep section actions inside the arrangement. Smaller desktop screens retain a compact side preview; phones have Arrange/Edit/Preview controls. Lyric-line buttons select export cues. Hiding lyrics or notes in the sheet preserves their editable source.

### Original analysis and separate drafts

| Action                   | Effect                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Duplicate chart          | Copies current content and its analysis baseline into an independent variant under the same song; starts without a pending slicing draft. |
| Revert to analysis       | Restores the persisted original sections for this source as one undoable edit. It does not rerun analysis or change chart-wide settings.  |
| Create analysis baseline | Explicitly analyzes a legacy chart’s source and saves a missing baseline without replacing existing work.                                 |
| Slice original lyrics    | Opens an isolated, locally saved cut draft starting from the raw source; existing saved drafts can be resumed.                            |

The isolated draft has its own persisted cut undo/redo. Its exits are **Create new chart variant**, **Replace current sections**, and **Discard draft**. Closing/Escape keeps the draft. Replacement swaps section metadata, including types, counts, and notes, in one undoable chart edit. If chart sections changed since the draft began, replacement is disabled; creating a variant remains available.

Chart undo/redo is session-local. Only the isolated slicing draft’s history is persisted. Saved versions and pinned setlists are unchanged by working-chart edits, analysis restoration, and draft replacement.

## Sectioning engine

`src/lib/sectioning.ts` parses plain/LRC text, recognized headings, stanza breaks, and timestamps while retaining the raw import. Stable lyric-line IDs support cue mapping and text edits. Standard LRC metadata is excluded from sung lines; explicit Re-Intro spelling variants are recognized.

The current analyzer uses heading/stanza boundaries, bounded repeat-span discovery when stanza formatting is absent, sequence similarity, and contextual role assignment. `suggestSectionRoles` is used inside the initial analysis; the editor does not run a second naming pass after manual cuts. A lone opening/closing reprise remains conservatively labelled rather than automatically becoming a chorus.

Sections carry repeat-family IDs, evidence, provenance, and separate boundary/label confidence bands. Families are analytical relationships, not shared editable content. Confidence bands are heuristic evidence categories, not calibrated probabilities. The structure lab provides a small source-annotated text benchmark; representative recording-verified accuracy remains unestablished.

Optional Intro?/Outro? template candidates stay visible for confirmation or removal and are excluded from Arrange and exports until confirmed. Explicit source headings can create instrumental sections. Aligned synchronized lyrics, empty timed cues, and the same lyric record’s duration can also suggest low-confidence intro/interlude/outro candidates. Their evidence explains uncertainty about sustained vocals, omitted lyrics, and recording identity. Parsed timestamps do not establish bar counts, BPM, or meter. Joint segmentation search and in-place reanalysis diffs are retained research ideas.

The Worker is bounded and cancellable; failures leave manual editing available. `slicing-state.ts` guards initial application and baseline restoration using source/content keys. Baselines are optional in schema-v1 backups, are captured once per source, and are cleared when source imports are replaced. An unreviewed flag alone never authorizes overwriting an edited arrangement.

## Data and local saving

The implemented model is defined in `src/lib/model.ts`:

| Record       | Stored content                                                                                                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Song         | Recording title/artist/album/version, provider reference, optional artwork URL, and stable preview selection metadata.                                                              |
| Chart        | Song ID, source lyrics and permission/provenance, mutable content/profile, optional slicing workspace, and original-analysis baseline. Multiple charts are variants under one song. |
| ChartVersion | Immutable numbered snapshot of song metadata, chart content/profile, lyric permission, attribution, and warnings.                                                                   |
| Setlist      | Ordered entries pinning version IDs, including repeated songs, entry transition notes, and setlist notes.                                                                           |
| Library      | Schema version, library revision, arrays of songs, charts, versions, and setlists, plus optional chart-look defaults and presets.                                                   |

There is no separate Recording table, library-membership entity, shared section-definition model, or independent export-profile store. Profiles are embedded in chart content and its saved snapshots. The optional library `looks` field holds a default profile for new charts and up to 100 named preset profiles; each use copies the profile so later preset changes do not restyle existing charts.

`storage.ts` stores the validated library as one `root` record in the `library` IndexedDB object store. Writes compare the library revision and commit atomically; existing saved-version content cannot be changed. `WorkspaceProvider` debounces saves and uses BroadcastChannel notifications alongside transaction checks to detect conflicting tabs. A save error/conflict pauses writes and offers recovery download/reload; storage-unavailable editing can continue in memory.

Project/setlist backups include required dependencies, including pinned versions whose original chart/song was removed. Imports validate size, schema, and references, deduplicate identical records, remap conflicting IDs together, and preserve existing work. The import limit is 20 MB. Browser-profile scope, storage-loss risks, and unencrypted backups are described in the [README](../README.md#keep-your-work).

Deleting a chart keeps its song and sibling variants. Deleting the current chart in the editor opens the next chart for that song in picker order, wrapping to the first remaining chart at the end. Deleting the last chart returns to the library. Removing a song removes its charts. Both retain versions pinned by setlists, including their recording snapshots. Deleting a setlist leaves songs/charts/versions intact. Deletion requires confirmation and offers backup; recovery uses a downloaded backup rather than trash or deletion undo.

## Rendering and exports

`buildRenderDocument` resolves the same sections, effective musical settings, cues, notes, warnings, and attribution for HTML preview/print and Markdown/plain-text serializers. Lyrics require the source’s permission acknowledgment. Unsupported/unknown data and unconfirmed instrumental candidates produce visible warnings.

Chart profiles control all/opening/selected/no lyrics, title/section emphasis, note/metadata visibility, density, font size, and A4/Letter paper. **Customize chart look** opens a dedicated look page with a live section example from the editor or export page; **Settings & backups** also offers a default-look editor. Five starter looks cover Classic, Stage reader, Just the roadmap, Ink saver, and Session notebook. The optional appearance object adds font family, ink/accent colors, section-type or single-accent tints, heading case and count placement, independent title/heading/count/cue/note/detail scales, section padding/gaps, line height, rule weight, and corner radius.

Visibility choices for section names/numbers, counts, musical settings, lyrics, pickups, changes, artist, chart name, and footer apply through the shared render model. Hiding information preserves editable source, and hidden tempo/meter changes still propagate to subsequent sections. Source attribution and review warnings remain visible. Markdown/plain text honor content visibility; typography and color apply to HTML/PDF. The existing output-only monochrome override remains available.

The preview stays visible while controls scroll independently, including on phones. Its sheet fills the available width without content-dependent scaling; taller examples scroll vertically at the selected font size. Switch between the section and full example to inspect document details. Appearance edits stay in the example until **Apply to chart**, with Cancel discarding the draft. Preset/default actions explicitly save to the library immediately. Presets can be loaded, updated, renamed, and deleted; **Use for new charts** copies the current look into the default for all new-chart entry points. Duplicated/imported charts and immutable versions keep their own profiles. Backups include looks, and imports merge preset ID conflicts without replacing an existing default. Legacy profiles omit the appearance object without migration, preserving saved-version equality. Setlists render their pinned content/profile snapshots and currently print on A4. Newer saved versions appear as an explicit update option; later working-chart edits cannot change a pinned version.

Print styling is separate from interactive workspace styling. Every page fragment retains a 14 mm internal gutter; use no additional browser margins to match preview. Output is browser **Print / Save as PDF**, Markdown, or plain text, with a selectable-text fallback for clipboard denial. Source/configuration is saved; generated documents, render models, and audio are not. Browser/font changes can alter future pagination, so retain downloaded PDFs when a fixed visual archive matters.

## Code map

| Location                                                                             | Responsibility                                                                 |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| `src/app/`, `src/components/app.tsx`                                                 | Shell, catch-all workspace route, view selection, provider API.                |
| `src/components/workspace.tsx`, `src/lib/storage.ts`                                 | Library state, autosave, conflicts, backup/import, validation.                 |
| `src/lib/model.ts`, `src/lib/lines.ts`                                               | Schemas, chart/version semantics, section titles, stable lyric/cue identities. |
| `src/components/editor.tsx`, `structure.tsx`, `manual-slicing.tsx`, `roadmap.tsx`    | Chart authoring, direct slicing, isolated drafts, arrangement.                 |
| `src/lib/sectioning.ts`, `slicing-state.ts`, `analyze-client.ts`, `src/workers/`     | Parsing/inference, source/history safeguards, Worker execution.                |
| `src/lib/render.ts`, `src/components/document.tsx`, `exporter.tsx`, `setlists.tsx`   | Canonical document, print/text export, prepared sets.                          |
| `src/lib/server/music.ts`, `src/lib/preview-matching.ts`, `src/components/audio.tsx` | Provider adapters, preview identity matching, shared playback.                 |
| `src/app/globals.css`, `workspace.css`, component CSS modules                        | Document/print styles and scoped screen workspace styles.                      |
| `src/**/*.test.ts`, `e2e/`                                                           | Domain/storage/provider tests and browser/accessibility/PDF checks.            |

See [providers and deployment](providers.md) for network boundaries and [development](development.md) for verification commands.
