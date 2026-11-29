# Architecture and workflow

This describes the chart-sheet and live-setlist implementation. `AGENTS.md` is the product contract. The earlier four-step editor and separate single-chart preview have been removed.

## Application boundary

Next.js 16, React 19, strict TypeScript and Zod 4. A client workspace owns the device-local library. The Node backend only mediates bounded music-provider requests through `/api/music`; there are no chart CRUD endpoints, accounts or server chart database.

The catch-all page renders `DrumCharterApp`, which selects the client view:

| Route                                | Behaviour                                                                                      |
| ------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `/`, `/search`                       | Home: recent songs, setlists and floating search.                                              |
| `/songs`, `/library`                 | Songs library: main-chart shortcuts and inline arrangement comparisons.                        |
| `/new`                               | Create a blank chart, then open it.                                                            |
| `/songs/:id`                         | Song hub: full timeline previews and arrangement management; optional `current` chart context. |
| `/charts/:id/edit`                   | The single chart sheet and lyrics page.                                                        |
| `/setlists`, `/setlists/:id`         | Setlist library and running order.                                                             |
| `/setlists/:id/play/:entryId/:view?` | Gig reading view; optional `chart` or `lyrics` preference.                                     |
| `/settings`                          | Appearance, backup and import.                                                                 |
| Legacy `/export` and `/look` routes  | Redirect to the chart or settings.                                                             |

Home search combines local setlists, saved songs and Apple catalog results. Saved song results require at least one working arrangement; retained song records and immutable setlist snapshots remain available for recovery without resurfacing deleted working charts. Manual charts and permitted pasted lyrics remain available when discovery providers fail. Home retains its direct chart-opening shortcut. The `/library` bookmark opens Songs; `/search`, chart `/export` and `/look`, and settings `/look` bookmarks continue to reach their current destinations; the unused standalone score-link component has been removed. More → Browse arrangements and the reading song title open the song hub. Generated arrangement names follow creation order; explicit names remain custom. Setlists link to a specific arrangement and do not follow later changes to a song's primary arrangement.

The Songs library uses the same app bar and heading style as Setlists. It links each song directly to its chosen main chart. Without an explicit preference it uses the most recently edited arrangement. Expanding alternatives selects the first alternative; a slightly separated main tab remains on the left for comparison. Search filters local song and arrangement names first; when no saved match exists, the shared search pill offers catalog discovery and blank-chart creation. Songs with no working arrangements are omitted from the list and count; their metadata and prepared setlist snapshots remain available for recovery. Edit mode deletes songs through the existing confirmation and backup flow. The empty state has a primary New chart action. Single-arrangement songs open directly. The crown chooser in the inline preview or song hub saves optional `Song.mainChartId`, without editing chart timestamps, lyrics or setlist snapshots. The crown is the visual main indicator. Home and navigation Recents continue to open the most recently edited chart. Deleting a preferred chart clears the preference; older backups and projects containing only another arrangement use the recent-chart fallback. Import remaps preferred chart IDs and retains an existing local main choice.

`CollectionSortControl` and `sortCollection` share name and edit-date ordering across Songs, Setlists and the song hub's arrangement list. Arrangements also offer their original creation order. Each collection remembers its own reading preference in versioned local storage; sorting does not rewrite library records. Recents, catalog relevance, inline comparison tabs and gig running order keep their existing order.

The song hub lists full compact timelines for every arrangement: sections, bar expressions, notes, musical highlights and pinned cue lyrics. `arrangement-preview.tsx` and `chart-timeline-reading.tsx` share the reading markup, marker shapes and highlight resolution with the inline library and editor, without mounting editing inputs, IDs or popup observers in each preview. Phones use one column; wide screens use two. Empty and lyrics-only arrangements show appropriate text previews. Opening a preview follows the arrangement's own Chart / Lyrics preference. The `current` query parameter preserves the originating chart; browsing and renaming never silently switch it. Direct hub links use the most recently edited arrangement as context and never create a chart automatically. Main and Current remain separate labels.

Each arrangement menu offers Rename, Make a copy and Delete. Creation and copy naming commit only on Save; Cancel/Escape are inert. Copying deep-clones source, original source, section text, cues and chart settings into a new chart ID, leaving saved versions unchanged. Deleting a working arrangement uses the existing deletion flow, retains pinned setlist snapshots and stays in the hub without selecting a replacement. The song survives deletion of its last arrangement. New explicitly creates a blank arrangement.

## Chart and lyrics

`chart-sheet.tsx` owns one editorial Section / Bars / Notes table with a timeline spine, sticky song header and lyrics view. The pencil enables editing. Bar counts are optional; expressions and performance notes are independent. Chorus anchors use orchid ringed nodes, cues use coloured diamonds, and highlights use the restrained dual-edge spotlight. Stored roles retain their data even when display labels are shared.

Chart, lyrics and gig sheets use one merged header instead of stacked app and song headers. It combines the shared navigation menu with song identity and the existing Edit / More controls; gig sheets use that space for the setlist link and position. Artwork stays on desktop and gives way to song text on phones. Single views retain their reading width; the desktop paired view widens for aligned lyrics. New chart is available inside the shared menu, which restores focus to the button that opened it.

Section names open that occurrence's lyric copy on phones, with previous/next section controls. Each line pin toggles independently, allowing several cues under one chart row. Repeated sections keep separate choices. On wide screens, Both aligns each mounted chart row with its own lyrics in the same scroll container. The selected row's Lyrics action and section reader's pencil open Lyric sheet. It supports two-tap ranges across any source boundaries, individual checkboxes and word search that jumps through matching occurrences without filtering away context. Edit copy changes only a local draft. Save commits that section's lines/cues in one undo step; Cancel and Escape discard it. Native modal focus, keyboard-aware sizing and reduced motion are preserved. Sections can also have their own text when the main source is empty.

The dock reuses the existing pill geometry with a moving selection background, with its focus control inside the pill in both editing and gig views. Focus smoothly collapses the header and dock clearance, hides Search/BPM/the atmosphere and retains a compact view/exit pill. Escape restores normal controls after any open modal or view selector has closed. Gig BPM is shown outside focus, with an unset indication when missing; focus stays active through song navigation using `?focus=1`. Whole song lyrics and source editing remain separate.

Whole-song lyric editing fills the available sheet height. More → Lyric text size saves an optional `content.lyricSize` (14–30px, default 18) for whole-song and section reading/editing. It follows content through copies and snapshots without changing lyric strings. Existing v1 backups need no migration. The expandable Ribbon pill beside Search contains preview playback and tap BPM. It uses the same width/opacity transition as Search and returns focus to its trigger on X/Escape. Four steady taps apply the existing smoothed tempo immediately as one undo step. Preview, More → Tempo and More → Song preview open the same detailed drawer, containing playback/seek, recording correction, tapping, manual tempo and count-in. Temporary media URLs never enter chart or library content.

The shared text-size slider stays visible in a slim fixed row above the bottom pill on chart and gig pages, including whole-song, section and paired views. Gig BPM/count-in shares that row. The track, fill, thumb and focus outline are custom styled for WebKit/Blink and Firefox, retaining native range keyboard/touch semantics. Focus hides the bottom row; Type popovers remain beside focused lyric readers and in both lyric dialogs. Normal edits retain one undo step per drag or held key. Gig sizing follows `?lyricSize=14…30` across songs, view changes and reloads, without changing a working chart or fallback snapshot. Choosing Lyrics from the gig dock resets the section selection to the whole song; opening a section directly retains section-specific reading. Without a main lyric source, the whole-song reader assembles confirmed section copies for display only. Lyric picking lives in edit mode; reading pages show neither Choose different lyrics nor an editable empty lyric field.

An independent optional `chartSize` setting scales chart section/count/note/cue typography and row padding; `lyricSize` affects lyrics only. Chart sizing displays a percentage (100% keeps the original chart design); lyric sizing displays pixels. Larger phone charts place notes beneath the section/count pair instead of breaking section names into fragments. Empty charts hide the unused slider. Both optional fields remain compatible with schema-v1 backups. Gig reading URLs carry `chartSize` and `lyricSize` independently. The bottom row fades without translating during focus changes, while a mounted Type-control row and a header with matching explicit height transitions prevent lyric reflow jumps.

`use-visual-viewport.ts` supplies shared keyboard-aware dimensions to song search, the chart dock and native dialogs, replacing the drawer's private viewport listener. Home, setlist and revealed searches pin above the visual viewport's bottom inset; expanded chart search follows that inset without a trailing bottom transition. Result lists and lyric/song-picker dialogs fit the remaining visible height, including Safari's viewport panning. Search-pill inputs retain 16px fonts to avoid Safari focus zoom. Request-animation-frame updates avoid redundant work, and pinch zoom is left to the browser.

An empty editable chart offers Add first section and Add lyrics; saved-copy/gig sheets remain read-only. The section-type selector includes Custom title…, which changes only the name/naming mode while retaining role, lyrics and explicit highlight. Use automatic title resumes the existing role-based numbering.

The timeline's rail and markers use a shared animated horizontal coordinate. Each marker is anchored to its section's own grid row; cue text occupies a separate row and paired lyrics cannot affect that centre. Marker positioning is independent of node size/rotation, and its vertical transition follows the section pill. The marker slot spans its primary grid row and translates by half its height, avoiding layout rounding at fractional centres. Nodes use physical dimensions and unscaled 1px borders for sharper reading shapes.

Chorus and bridge start purple. The optional v1 highlight field accepts an explicit `none` so Off overrides the role default across saves, reloads and role changes. The existing colour cycle remains available for every section.

Sectioning already copies lyric lines into sections. `lyric-links.ts` keeps source text, original source, section copies and cue choices separate: section edits never alter main text or other copies, and source edits never silently refresh section copies. Selecting replacement source lines is an explicit copy operation. Line identities survive unambiguous edits so pinned cues stay on the intended occurrence. No new persistence fields or schema migration are required.

`chart-timeline.tsx` keeps each row mounted between reading and Selection cap editing. The reading text crossfades into a unified pill with inline type, count and note fields and a separate selection radio. Row positions animate across mode changes and insertion; reduced motion skips that movement. Selected sections expose borderless Add above/below tags. Their connectors match the selected spine colour, and the spine remains 1px in both modes. Timeline markers grow into 44px highlight controls without changing the musical section type. Counts offer 8, 16 and 32 in a floating preset pill while retaining free-form input. Focused text edits coalesce into one undo step; insertion, removal, role and highlight changes remain separate steps. The former expanding chip editor is removed.

Adding lyrics to an untouched chart runs `analyzeInWorker` and the existing `analyzeStructure` heuristic. `captureAnalysis` guards against late results overwriting edits, captures a baseline once per source and applies only to an untouched lyric start. Auto-detect appears only before first detection. Re-detect and Revert to detected live in More. Lyrics-only songs do not auto-detect. The optional older slicing workspace remains valid data but has no parallel editor surface.

The detector parses plain/LRC lyrics and source headings, retaining line IDs, stanza boundaries, timing and repeat evidence. It does not infer musical bar counts from text length. Unconfirmed candidates stay out of the performed/exported chart. The Worker is cancellable with a bounded timeout. This engine is independent of setlists and remains unchanged by Phase 4.

Chart editing retains session undo/redo. Chart / Lyrics preferences are optional in v1 data. Lyrics with no sections default to Lyrics; otherwise the preferred or last chosen view applies. The count-in uses Web Audio from Ribbon’s drawer; gigs retain their read-only floating count-in above the dock. Time signature and the link to arrangement management remain in More.

`preview-discovery.ts` owns a bounded, session-scoped metadata cache. Creation starts discovery alongside lyric retrieval; opening a chart subscribes without blocking its render. Eligible automatic matches populate the existing `song.previewMatch` only if the same song identity still has no saved choice. Manual selection wins over a late lookup. Invalid/uncertain matches stay out of automatic selection, errors can be retried, and session teardown aborts pending work. One app-wide audio element still requests its temporary URL only after Play. Stable audio actions are separated from playback state so time updates stay inside Ribbon rather than rerendering the chart timeline.

The reusable `Drawer` wraps the native `Modal` in `ui.tsx`, adding bottom/side placement and shared visual-viewport sizing. Audio details, recording selection, lyric import/local-copy editing and navigation use one raised charcoal surface. Native modal focus, backdrop/Escape dismissal, scroll locking, nested-dialog restoration and reduced motion remain shared. The old standalone preview presentation and its styling have been removed.

Lyric sheet's Edit copy view uses borderless growing line textareas with a cue pin aligned to the first line of each row. Enter, multiline paste and Backspace preserve identified lyric occurrences while editing only the local copy. Tabs retain focus without automatically invoking the keyboard. On phones, the drawer fills the visible viewport below a stable top inset, so keyboard entry contracts only the content area. Its list reveals the focused line as it resizes; modal focus changes use `preventScroll`. Shared dialogs fix the background body in place while open and restore its scroll position on close, preventing Safari's keyboard scroll from moving the page as well.

## Live setlists and performance

Entries retain an ID, a required immutable fallback `versionId`, an optional live `chartId`, and transition notes. New entries snapshot the chosen arrangement once when added. Working edits flow into gig view, print and text export. Legacy entries use the chart ID already recorded in their saved version; opening an older backup requires no migration or schema-version change.

If the chosen chart or song is unavailable, resolution uses the saved copy, never another arrangement. Gig mode renders it through the same chart sheet in reading mode and labels it as a saved copy. New snapshots optionally retain the lyric source, including lyrics-only songs. Older snapshots reconstruct lyrics from their sections. Importing a pre-deletion project can restore the working chart and reconnect the live entry.

The running order uses editorial rows with 44px artwork, inset hairlines, transition notes and numbered drag handles. A visible pencil opens the chosen live chart directly; saved-copy entries omit it. Combining position and drag handle leaves room for song titles on small phones. Pointer capture supports mouse and touch dragging. Reorder exposes keyboard-accessible Move up/down controls. Changes persist in the entries array; notes and identities travel with their entries. Repeated songs are independent entries.

Opening a row or Start set uses the gig route. Previous/next buttons and deliberate horizontal swipes move between adjacent entry IDs. The actual current view carries to the destination when supported, otherwise navigation falls back to its available view. A vertical gesture cancels swipe intent, and interactive controls do not begin a song gesture. First/last directions disable at the boundaries. Count-in stops on leaving a song. Entry options provide an Edit arrangement link.

The approved Shape-shifter dock is one 54px capsule. Its centred back arrow stays stationary while navigation slides left and the selector enters from the right over 360ms. A brief selection confirmation precedes the reverse transition. Inactive panels remain mounted and inert. View and Up next are left-aligned; the swap icon represents horizontal movement. Switching disables when only one view exists. The selection pill is the only selector background, with no competing hover/pressed fill or sticky tap feedback. Keyboard focus, Escape, arrow keys and reduced motion are supported. The normal search and Chart / Lyrics dock remains outside gigs.

Stage Pulse is shared with Home. On chart and gig sheets it stays masked to the dock band, clear of row highlights, with no opaque scrim. Screen chrome lives in `chrome.css`; printed documents keep their separate geometry.

## Data, saving and backups

| Record       | Stored content                                                                                                 |
| ------------ | -------------------------------------------------------------------------------------------------------------- |
| Song         | Recording metadata, provider reference, optional artwork and preview match.                                    |
| Chart        | Song ID, lyric source and provenance, mutable content/profile, optional workspace, analysis baseline and view. |
| ChartVersion | Immutable song/content/profile snapshot, permission, attribution, warnings and optional lyric source.          |
| Setlist      | Name, notes, update time and ordered entries with fallback version and optional chosen-chart link.             |
| Library      | `schemaVersion: 1`, revision, songs, charts, versions, setlists and optional appearance defaults/presets.      |

`storage.ts` stores one validated root record in the IndexedDB library store. Saves compare revisions and commit atomically. Existing version IDs cannot be rewritten with different content. `WorkspaceProvider` debounces saves, uses BroadcastChannel and transaction checks for tab conflicts, and preserves unsaved work for recovery on failure.

Backups are unencrypted JSON, limited to 20 MB on import. A setlist backup includes its live charts and fallback versions, including snapshots whose originals were deleted. Imports deduplicate matching records and remap conflicting song, chart, version and setlist IDs together. A missing imported chart cannot bind to an unrelated working chart whose ID happens to collide. Chart and song deletion retain versions referenced by setlists. Deleting a setlist retains its songs, charts and versions.

## Rendering and exports

`setlistDocument` resolves each entry from its working chart or fallback. `buildRenderDocument` remains the shared source for HTML/print, Markdown and plain text, including warnings and attribution. Lyrics-only arrangements produce a lyric section for print without modifying stored content. Permission and saved profile visibility still govern exported lyrics.

Combined sets print on A4, retaining 14 mm internal gutters. The output-only monochrome control remains available. The set cover shows current chosen arrangement names and transition notes. Saved snapshots stay immutable even though live output follows later edits. Browser/font changes can alter pagination; retain downloaded PDFs when a fixed visual archive matters. Generated documents and audio are not stored in the library.

## Code map

| Location                                                                                      | Responsibility                                                               |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/components/app.tsx`, `shell.tsx`, `home.tsx`                                             | Routing, shell, search and recent content.                                   |
| `src/components/chart-sheet.tsx`, `chart-timeline.tsx`, `src/lib/sheet.ts`                    | Shared chart/lyrics reading, Selection cap editing and transitions.          |
| `src/components/song-hub.tsx`, `chart-timeline-reading.tsx`                                   | Arrangement management and shared compact reading previews.                  |
| `src/components/setlists.tsx`, `setlist-detail.tsx`                                           | Setlist library, running order, entry controls and exports.                  |
| `src/components/gig.tsx`, `gig-dock.tsx`, `src/lib/setlists.ts`                               | Live/fallback resolution, gig routes, views, swipe intent and Shape-shifter. |
| `src/components/workspace.tsx`, `src/lib/storage.ts`, `model.ts`                              | State, schemas, autosave, versions and backup/import.                        |
| `src/lib/sectioning.ts`, `slicing-state.ts`, `analyze-client.ts`, `src/workers/`              | Existing local detection and baseline safeguards.                            |
| `src/lib/render.ts`, `src/components/document.tsx`                                            | Canonical document and setlist printing.                                     |
| `src/app/chrome.css`, `stage-pulse.tsx`                                                       | Shared screen controls and atmosphere.                                       |
| `src/app/globals.css`                                                                         | Document and print geometry.                                                 |
| `src/lib/server/music.ts`, `preview-matching.ts`, `src/components/audio.tsx`, `tap-tempo.tsx` | Provider adapters and preview identity/playback.                             |
| `src/**/*.test.ts`, `e2e/`                                                                    | Behaviour, backup compatibility, providers and browser smoke checks.         |

See [providers and deployment](providers.md) for network boundaries and [development](development.md) for verification commands. Offline PWA work remains a later phase.

View-pill choices always reset to whole-song lyrics; opening a section is an explicit separate action. Reading columns share the measured width of their longest label, leaving wrapping to notes first.
