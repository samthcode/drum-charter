# DrumCharter — consolidated project plan

> Archived on 2026-11-03 during documentation consolidation. This snapshot contains superseded workflows, proposals, and historical validation claims; it is not a current specification or test report. Use the [current architecture and workflow](../../architecture.md) and [roadmap](../../roadmap.md) for ongoing work.

Status: product/architecture direction, not a legal clearance. A working initial MVP is now implemented; see the [setup guide](../../../README.md) and [implementation status](../implementation-status.md) for shipped features, validation, and remaining work. The plan below still includes capabilities beyond the first build.

Three independent subagents produced [architecture](proposals/architecture.md), [UX](proposals/ux-flow.md), and [API/content feasibility](proposals/api-feasibility.md) reports. This document reconciles their recommendations and is the starting point for implementation; the reports preserve the original proposals and their alternatives.

## 1. Product direction

Build a **drummer's song-roadmap editor**, not a full notation workstation. Users should quickly turn a particular song recording into a readable chart containing sections, counts, lyric cues, groove/fill notes, and performance instructions, then save/export it or assemble it into a setlist.

The complete first-release scope includes song search, **automatic lyrics-based song sectioning with review**, **manual lyric slicing with optional section-name suggestions**, **30-second Deezer song previews where available**, editable charts, a device-local library with no account requirement, multiple chart variants, PDF-through-print/Markdown/plain-text export, setlists, and light/dark themes. **LRCLIB is the planned free lyrics API**, with DrumCharter identifying its client as required by its documentation; API access does not require a paid subscription or mandatory registration. Lyrics retention/export policy remains a separate content-rights consideration. Sheet-music discovery starts with honest outbound search/resource links. A complete manual workflow is mandatory, not merely an error fallback.

### Feasibility boundaries

- **Core feature to build and validate:** automatic lyric-section boundaries and likely chorus/pre-chorus/verse labels using explicit headings, exact/approximate repeated passages, and arrangement context. This does not require an API to provide section labels. Accuracy/coverage must be evaluated; reviewable uncertainty is part of the design.
- **Feasible supporting workflows:** free metadata search, editable section arrangements, manual BPM/meter/bar entry, private saving, text/print exports, and setlist composition.
- **Conditional:** third-party lyrics display, retention, excerpts, and export; those are distinct permissions. A free API or open-source API server is not a blanket license for song lyrics.
- **Separate limitations:** the researched APIs do not themselves supply a reliable complete arrangement. DrumCharter will infer lyric structure locally; lyrics alone cannot establish precise instrumental passages, bar counts, time signatures, or tempo. Imported headings and inferred roles are evidence-backed proposals, not confirmed musical facts.
- **Limited coverage:** free, lawfully reusable contemporary drum scores. Finding a page is not permission to reproduce its score.
- **Preview playback:** Deezer documents 30-second extracts for unlogged users. Availability varies by track/territory; confirm its application/access and use terms before deployment, especially commercial use. This is a short listening aid, not full-song streaming.
- **Deferred:** user accounts/authentication, cloud backup/sync, audio transcription, full-song streaming, full notation engraving, collaboration, public chart sharing, and MusicXML/MIDI output.

## 2. UX and information architecture

### Main navigation

**Search · Library · Setlists · Settings**, with **New blank chart** always available.

Suggested routes: `/search`, `/songs/:id`, `/charts/:id/edit`, `/charts/:id/export`, `/library`, `/setlists`, `/setlists/:id`, `/settings`.

### Primary journey

1. **Find a song.** Search title/artist. Results identify artist, recording/version, album, duration, and source where available. Use **Play 30-second preview** on a matched Deezer recording to help confirm the version before creating a chart; a live version may have a different arrangement. Do not silently choose the recording.
2. **Generate or slice a structure.** Import LRCLIB lyrics or paste original/permitted text. Choose **Auto-section lyrics** to review boundaries/labels from headings and repeat patterns, or **Slice lyrics myself** to place cuts between lyric lines and name the resulting blocks. Optionally run **Suggest section names** after slicing without changing any cuts or overwriting chosen names. Review Intro?/Outro? candidates or add instrumental sections explicitly. Starting with sections only or a clearly generic instrumental outline remains available; missing lyrics never blocks manual creation.
3. **Refine the chart.** Split/merge/relabel/reorder sections and add Intro, Verse, Pre-chorus, Chorus, Bridge, Solo, Interlude, Outro, or Custom passages. Edit bars, inherited/overridden tempo and meter, lyrics/cues, and notes. Unknown values stay unknown; reanalysis cannot overwrite confirmed edits.
4. **Preview and customize.** Choose lyrics mode, highlights, notes, print density, and metadata visibility. Preview reflects the same content that exports use. Show missing-data and rights restrictions before export.
5. **Save/export.** Autosave a working draft; use **Save version** to freeze a named revision. Offer Print / Save as PDF, Markdown, and plain text, with copy and download actions for the text formats.
6. **Reuse.** Library groups saved songs and chart variants. Duplicate a chart for a gig/rehearsal arrangement without altering the original.
7. **Build a setlist.** Add chosen saved chart versions, reorder them, add transition notes, review newer-version notices, then export a combined performance document.

### Account-free MVP

**No signup, login, email address, password, or anonymous cloud account is required for any MVP feature.** People can search, analyze/slice lyrics, create charts, save songs/chart versions locally, assemble setlists, and export immediately. There is no signup gate, including when saving a library or setlist.

- **Save on this device:** persist the full library, drafts, saved versions, setlists, export profiles, and in-progress slicing/review state in IndexedDB for this site's browser profile. Say **Saved on this device**, not “Synced” or “Backed up.”
- **Be transparent:** another device/browser/profile will not have that library. Clearing site data, browser eviction, private browsing, or device loss can remove it. Local storage is not durable backup or encrypted/private from other people using the same browser profile.
- **Make backup/import core:** prominent **Download project**, **Back up library**, and **Import project/backup** actions provide versioned JSON files. A project includes the dependencies needed to reopen it, including pinned chart versions for setlists. Restore/import must be tested; PDF/Markdown exports are not editable project backups.
- **Handle unavailable storage:** editing/export can continue in memory where practical, but show a persistent warning and offer a recovery download. Never report a failed write as saved. Request persistent browser storage where supported without promising it prevents deletion.
- **No cloud draft storage:** the backend handles provider requests/rate limits, not a hidden anonymous user library. Discovery, lyric lookup, and Deezer previews still need network access; an account-free app is not automatically a fully offline app.
- **Later, optional accounts:** add cloud backup/cross-device sync only if demand justifies it, keeping the account-free workflow. Stable IDs, schema versions, and a storage-repository interface allow an explicit local-to-account import later; do not build authentication or synchronization now.

### Desktop editor

```text
+------------------------------------------------------------------------+
| DrumCharter  Search  Library  Setlists                  Theme  Settings  |
+------------------------------------------------------------------------+
| Song — Artist · recording/version                  Saved on this device |
| Chart: Rehearsal     [Duplicate]   [Undo] [Save version] [Preview/Export] |
+------------------+-----------------------------+-----------------------+
| ARRANGEMENT      | SECTION DETAILS             | PRINT PREVIEW         |
| [+ Add section]  | Chorus 2                    | Song — Artist         |
| 1 Intro    4     | Bars [8]   Meter [4/4]      | 112 quarter-note BPM  |
| 2 Verse 1  8     | BPM [112]  [Add change]     | INTRO · 4 bars        |
| 3 Chorus 1 8     | Lyrics / cue selection      | Tight hats; count in  |
| 4 Verse 2  ?     | Notes: Open hats, big fill  | VERSE 1 · 8 bars      |
| 5 Chorus 2 8     | [Duplicate] [Move] [Delete] | Opening lyric cue…    |
+------------------+-----------------------------+-----------------------+
| Verse 2: bar count unknown                       [Review warnings]      |
+------------------------------------------------------------------------+
```

On mobile, use **Arrange / Edit / Preview** tabs instead of shrinking three columns. Preserve the selected section across tabs. Reordering works with buttons as well as drag gestures, on desktop and mobile.

### Automatic sectioning — core experience

Automatically analyze imported/pasted lyrics into a proposed arrangement. Start with explicit headings and exact/near-identical lyric repeats; use repeated transitions into chorus candidates to identify likely pre-choruses, and analogous intervening passages as verse candidates. Consider the whole arrangement instead of simply naming the most repeated text Chorus. Support refrains, repeated verses, changed final choruses, and songs without choruses.

Provide **Review detected sections** with explanations, separate boundary/label confidence, compare-repeats, split/merge/relabel controls, and undo. Every lyric occurrence stays intact and in order. Similar passages are related for analysis, not linked for editing. Reruns offer a diff and respect user-confirmed boundaries, notes, saved versions, and setlists.

Always offer Intro?/Outro? candidates in generation unless already covered; explicit instrumental headings or full-song lyric-timing gaps can add evidence. Untimed lyrics cannot prove an instrumental passage exists: template candidates need confirmation, bar counts stay unknown, and unconfirmed candidates do not silently enter performance exports. Full-song lyric timestamps are optional hints, not measures or guaranteed vocal end times. Deezer's excerpt is not a full-song analysis source.

See the [sectioning specification](automatic-sectioning.md) for the algorithm, automatic/manual flows, data contract, edge cases, and evaluation gates. Benchmark the first engine early; do not defer this feature until after library/setlist work.

### Manual lyric slicing — equally accessible alternative

Offer **Slice lyrics myself** before analysis and throughout automatic review; switching must retain source lyrics and user edits, with no retyping or requirement to accept automatic output. A readable lyrics canvas supports cuts between lines, immediate neutral/named section cards, move/remove-cut and merge controls, undo/redo, and reload recovery. Provide explicit keyboard/touch actions as well as pointer interaction; cuts refer to source lines, not visual word wraps.

Users can name each slice themselves or choose **Suggest section names**. This optional pass classifies the existing slices using repetition/context, proposes alternatives with explanations, and leaves boundaries/order and user-chosen names unchanged. If a slice may contain multiple roles, flag it for separate boundary review—do not silently split it. Manual partitions and labels have separate locks; **Re-detect boundaries** is a different action. Add empty instrumental sections before/between/after slices without fabricating lyrics or counts.

### Song audio preview

- Keep an inline **Play** control, time/progress, and three-dot preview chooser directly below the selected song title, including in recording confirmation. Automatically look up and preselect a suitable preview; do not require a separate Find/Select step. Distinguish this audio action from document/print preview.
- Show play/pause, elapsed time/progress, **Preview provided by Deezer**, and an **Open in Deezer** link. Playback starts only after a user action; starting another track stops the previous one. Stop/reset when changing the selected recording.
- Prefer the original studio recording. Normalize featuring credits and primary/full artist aliases for lookup without rewriting saved credits; rank core title, artist, album, and duration. Exclude covers, remixes, karaoke, instrumental, live/acoustic and other alternate performances unless the requested recording explicitly calls for that version. Weak matches need manual correction rather than a silent substitute. ISRC matching remains a future improvement.
- Clearly label unavailable, loading, and failed/expired previews; keep the inline controls/options discoverable even when no match exists. Offer retry and editable title/artist search without blocking chart editing. Remember explicit corrections as stable track IDs/metadata, never signed media URLs. Playback and the chooser work by keyboard and on mobile.
- The clip is not necessarily the beginning of the song. Do not assume a known full-song offset, synchronize full-song lyric timestamps to it, or derive a complete arrangement from the excerpt.
- Stream only the provider-supplied excerpt. No audio download feature, persistent/offline audio caching, or inclusion of audio/temporary preview URLs in chart versions, backups, or exports.

### Editing and export rules

- Repeated passages are explicit occurrences: Chorus 2 can differ from Chorus 1. **Duplicate creates an independent copy by default.** Shared-content linking is a later enhancement with explicit edit-scope controls.
- Global tempo and meter can be overridden at a section or bar boundary. Chart settings include a compact **Tap BPM** control with an explicit Apply action and an optional expanded dialog containing the song preview for tapping along. Both measure user taps with an initial estimate after four taps, an average over up to 16 intervals, smoothed whole-BPM updates with a rounding deadband, reset after a three-second pause on the next tap, explicit beat unit, and a single undoable apply action. Encourage 8–16 steady beats to settle the estimate and Reset when switching tempo; the applied BPM is exactly the displayed value. This does not analyze audio or rewrite section overrides/saved versions. Model the BPM beat unit explicitly, particularly for compound meters. Allow expressive instructions such as rubato without pretending they are numeric timing.
- Bar count is a positive integer or unknown. Counts can be entered when adding a section/passage, directly in structure review, and for both sides of a split; blank stays unknown and counts are never derived from lyric lengths. Preserve counts in draft/history/export, and require review after boundary changes. Pickups/partial bars have explicit annotations; do not hide them inside a fractional full-bar count.
- Lyric modes: **All / Opening cue / Selected cues / None**, globally and per section. Opening-cue length is configurable. Hiding lyrics never deletes them.
- Title and section highlighting are independent; support bold/rules and restrained solid fills. Print must remain understandable in grayscale.
- Chart-wide and section-specific notes are distinct. Visibility is an export setting, not deletion of source notes.
- Start print settings with A4/Letter, font size/density, margins, and page breaks. Defer multi-column layout unless cross-browser print tests establish it is reliable.
- Markdown represents emphasis with headings/bold; plain text preserves hierarchy and counts without promising colored highlighting.

## 3. Visual direction and accessibility

Take inspiration from Spotify's library organization, Apple Music's metadata hierarchy, and Ableton Live's functional editing density—not their branding.

Use solid backgrounds, subtle separators, a single restrained accent, and **2–6px corner radii**. No gradient backgrounds or pill-heavy interface. Charts and counts take precedence over album artwork.

| Token      | Light     | Dark      |
| ---------- | --------- | --------- |
| Canvas     | `#F7F8FA` | `#11161D` |
| Surface    | `#FFFFFF` | `#1B2430` |
| Text       | `#17212B` | `#F1F5F9` |
| Muted text | `#526071` | `#B6C2D1` |
| Border     | `#D5DBE3` | `#455367` |
| Accent     | `#175CD3` | `#8AB4FF` |

These are proposed tokens; verify contrast in actual component combinations. Follow system theme initially and persist explicit overrides. Print uses a separate light palette regardless of editor theme.

Require semantic headings/fields, visible focus, keyboard-complete editing, non-drag reorder controls, textual status/warnings, restrained screen-reader announcements, reduced-motion support, and mobile-sized touch targets. Keep headings with their first content lines in print and warn about overflow rather than silently shrinking text.

## 4. Technical architecture

### Recommended stack

- **Next.js + React + strict TypeScript**: one full-stack application and deployable unit.
- **IndexedDB behind a typed repository interface**: all local songs, drafts, immutable saved versions, setlists, profiles, and recovery state; use a small wrapper such as `idb` if useful, with versioned migrations and atomic transactions.
- **Zod**: API input, structured chart documents, export profiles, persisted records, and project-backup validation.
- **CSS variables + accessible component primitives**: theme control without a heavy bespoke design system; Tailwind/shadcn-style primitives are compatible if corners and colors are deliberately configured.
- **Versioned JSON project/library files**: editable portability and user-controlled backup/restore, with stable IDs and dependency closure.
- **No authentication provider or cloud chart database in the MVP.** PostgreSQL/Drizzle remain possible later additions for optional account-backed storage, not launch prerequisites.

Deploy one Next.js/Node application for the UI and bounded public provider endpoints. Begin with a constrained single-instance deployment for coordinated provider throttling; a shared server-side quota/cache store is only needed if deployment scales across instances, independently of user accounts. No microservices, search cluster, audio-analysis service, or dedicated export worker initially. Free API access does not imply free hosting or unlimited production capacity.

### Module boundaries

```text
Browser
  Search / structured editor / library / setlists / preview
  Charts & versioning / sectioning Worker / pure rendering
  IndexedDB local library + project/library JSON backup/import
       |
Next.js server
  Public provider adapters / validation / abuse and quota controls
       |
Approved external providers

Optional later: accounts + authenticated cloud storage/sync
```

Use local domain/repository services for chart invariants and atomic IndexedDB transactions; public provider route handlers validate, rate-limit, and delegate without requiring a user session. A shared, versioned pure TypeScript sectioning module runs first in a browser Web Worker, with bounded comparisons and input limits; it does not require an LLM, full audio, or another service. It returns reviewable proposals and can also run on the server. Separate segmentation from classification: `suggestSectionRoles` receives a frozen manual partition and returns only section-ID-keyed naming suggestions, so a naming pass cannot alter cuts. External DTOs must not become the chart schema. Keep any provider secrets on the server. Do not expose server-side chart CRUD endpoints or upload private chart/notes content in the MVP; public provider endpoints need quotas, request bounds, and abuse controls even without login. Escape all user text; avoid raw HTML and arbitrary server-side URL fetching. Keep lyrics, chart content, and secrets out of logs.

### Provider strategy

| Need                             | Initial plan                                                                                                                            | Constraint/fallback                                                                                                                                                                                                                     |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Song/recording search            | Apple iTunes Search by default; MusicBrainz as a user-selected alternative                                                              | Early user testing found MusicBrainz throttling too disruptive for the primary search flow. Apple also has quotas: retain caching, request deduplication, and throttling. Confirm service terms/attribution; manual entry always works. |
| Lyrics                           | LRCLIB as the planned free provider; identify every request as DrumCharter                                                              | No payment/API key required for anonymous access; registration optional. Respect identification and rate-limit requirements; keep lyric retention/export policy distinct from free API access.                                          |
| Song previews                    | Deezer track lookup/search and its provider-supplied 30-second `preview` URL                                                            | User-initiated playback only, when a matching preview is available. No persistent audio storage/export; confirm application access, territory, attribution/branding, and noncommercial/commercial terms.                                |
| Lyric sectioning                 | Core DrumCharter engine: source headings, exact/fuzzy repeated lyric blocks, candidate-boundary scoring, and contextual role assignment | Reviewable boundaries/labels with confidence and explanations; validate accuracy/coverage on matched songs. No external structure API dependency.                                                                                       |
| Instrumental sections and timing | Explicit source markers, user confirmation, optional full-song lyric-timing gap hints; Intro?/Outro? candidates                         | Lyrics-only candidates do not prove instrumental passages or provide BPM/meter/bar counts. Confirm candidates; keep unknowns explicit.                                                                                                  |
| Sheet music                      | Curated resource links and user-initiated external searches; IMSLP/OpenScore where relevant                                             | Clearly distinguish a search link from a verified matching score. Modern drum-kit coverage is limited; no mirroring or promised free download.                                                                                          |

Adapters expose capabilities and typed results: success, no match, unsupported, forbidden, rate-limited, or unavailable. They carry provenance and content-use policy, not just text. Cache only as permitted; deduplicate requests, identify the client, honor `Retry-After`, and bound timeouts/retries.

**LRCLIB client requirements:** send `User-Agent: DrumCharter/<version> (<project URL or contact email>)` from the server, replacing placeholders with the actual version and contact before deployment. Browser requests use the documented `Lrclib-Client` or `X-User-Agent` alternative rather than trying to override the browser's User-Agent. Optional registration can raise quotas; public `Lrclib-App-Id` is suitable for a browser, while a secret `Lrclib-Api-Key` stays server-side. Debounce/deduplicate lookups, send sequential requests with the documented short delay, and honor `429`/`Retry-After` with backoff and jitter. Match the selected recording using title/artist plus album/duration where available. No paid lyrics-provider subscription is a prerequisite for this integration; free API access and rights in returned lyrics are separate questions.

**Deezer preview architecture:** add a `previewLookup` adapter returning provider track ID, source link, match details, availability, and a transient preview URL. Persist stable recording/provider IDs, not expiring signed media URLs. Resolve or refresh the URL when playback is requested through a bounded, allowlisted server metadata endpoint; play it directly from Deezer in a shared browser `<audio preload="none">` controller. Do not proxy, mirror, analyze, or intentionally persist/cache the audio; any future service worker must exclude it. Handle rejected playback promises, media errors, and expired URLs, with at most one refresh/retry per play attempt. Metadata CORS and browser playback must be tested rather than assumed. Keep the player outside the canonical document/export model and configure media-source restrictions for approved provider hosts. This adds no audio storage service or full-player SDK requirement.

MusicBrainz documents keyless public reads, a meaningful User-Agent, and at most one request/second per client application. Its hosted service is free for noncommercial use; commercial use requires checking its commercial arrangements. Core metadata is CC0, which is separate from service access and supplementary-data licensing. Coordinate provider-wide throttling in the initial constrained single-instance deployment. If moving to multiple replicas/serverless instances, introduce a shared quota/cache store or centralized provider gateway before scaling; a process-local limiter alone is insufficient. This infrastructure decision does not require user accounts or cloud chart storage.

## 5. Domain and persistence model

```text
Song ──< Recording
LocalLibrary ──< LibrarySong >── Song
LocalLibrary ──< Chart >── Song / optional Recording
Chart ── Draft + many immutable ChartVersions
LocalLibrary ──< ExportProfile
LocalLibrary ──< Setlist ──< SetlistItem >── ChartVersion
```

Keep musical-work identity optional rather than making users resolve music-catalog relationships. Titles/artists are display data, not unique identifiers. Retain provider IDs and recording disambiguation.

**Account-free MVP storage:** use validated, schema-versioned, JSON-serializable IndexedDB records for catalog/library entries, chart drafts, append-only saved versions, profiles, and setlists. Use stable UUIDs and explicit relationships, but no fake user records or authentication/session tokens. A chart is small and edited by one person, so whole-document revision-checked local saves are reasonable. Enforce version immutability and reference integrity in the repository layer and atomic writes. Keep domain types separate from storage so optional future cloud persistence can reuse them. Do not build PostgreSQL tables or shared section definitions for the MVP; the architecture proposal's relational schema is a future alternative.

A draft document contains:

- Chart identity/display metadata, chart-wide notes, default tempo with beat unit, and default meter.
- Ordered section occurrences with stable IDs, type/custom label, optional bar count, pickup annotation, lyrics and stable cue-line IDs, notes, and local display/lyric choices.
- Tempo/meter events at explicit section/bar boundaries and optional expressive instructions.
- Provenance and eligible content-use information for imported material, with user-confirmed values distinct from suggestions.
- Accepted sectioning evidence, original source-line mapping, stable manual cut anchors/section IDs, and independent user-confirmed boundary/label locks. Preserve authoring mode/partition hash for recovery and stale-result checks. Analytical repeat-family IDs do not create shared editable content.

Keep pending analysis proposals separate from accepted chart occurrences. Record algorithm/config version, source hash, expected draft revision, line ranges/insertion anchors, evidence, alternatives, and independent boundary/label confidence. Reject stale results and apply accepted changes as one undoable revision-checked draft edit; unconfirmed instrumental candidates are not actual performance sections. See the [sectioning contract](automatic-sectioning.md).

A local chart record has a song/recording reference, name, draft revision, and selected document/export configuration. A saved version stores a monotonically numbered immutable content snapshot and schema version; when preserving a particular document, include its resolved presentation settings rather than a mutable preset reference or generated file. **Autosave is not Save version.** Setlist items pin a particular version, never an implicit “latest.” Archive referenced versions instead of deleting them accidentally; **Delete local library** is an explicit destructive action with a backup prompt, not an account-erasure flow.

Setlist items have position, pinned version ID, transition/performance notes, and presentation overrides. Initial overrides do not alter underlying musical tempo or section content: create a new chart version for musical changes. An explicit “Newer version available” flow updates an item. Saving/exporting a setlist resolves and freezes profile settings so later profile edits cannot silently change a prepared performance document.

### Saving and recovery

- **Local autosave:** debounce edits into IndexedDB and report **Saving / Saved on this device / Save failed / Conflict** accurately. Compare `baseRevision` and write atomically within one read/write transaction. Keep the working state available for recovery if persistence fails; do not rely on tab-close saving.
- **Multiple tabs:** optionally notify with `BroadcastChannel`, but use transaction/revision checks as the correctness boundary. Offer reload or save-as-copy; do not silently overwrite structural changes.
- **Backup/export:** provide single-chart/setlist project files and full-library backups containing schema/version metadata, stable IDs, source/cue mappings, relevant draft/review state, saved chart versions, resolved setlist settings, and all required dependencies. Exclude secrets and transient media URLs/audio. Make the last downloaded backup time distinct from the last local save time; a download cannot prove the file is safely retained.
- **Import/restore:** validate schema, size, and reference integrity before writing; support old-format migrations and show an import summary. Detect identical records, offer import-as-copy for conflicting IDs, and remap all dependency references together rather than overwriting current work silently. Apply atomically and test round trips on a fresh browser profile. Files can be manually transferred to another device; this is not automatic sync.
- **Storage loss/privacy:** explain browser-profile scope and private-browsing/eviction/clear-data risks. Request persistent storage where supported; provide quota/error recovery and explicit local deletion controls. Backups may contain lyrics/notes, so disclose that downloaded files are not encrypted by default.
- **Network loss:** already-loaded local charts remain editable where the running app permits, and supported exports need no network. Do not promise a fully offline/PWA experience, cloud recovery, or cross-device merging in the MVP.
- **Optional later accounts:** use an explicit, consented, idempotent local-to-cloud import that retains local copies until acknowledged; cloud ownership/security and conflict resolution must be designed when that feature is scoped, not assumed to exist now.

## 6. Export architecture

Use one pure, network-independent contract:

```text
saved snapshot + setlist overrides + export profile + content-use policy
                                |
                       buildRenderDocument()
                                |
          HTML preview/print · Markdown · plain text
```

All renderers receive the same resolved sections, cue selections, metadata, highlights, notes, attribution, and break hints. Export restricted material only where an appropriate permission basis has been established; show restrictions before export, not silent omissions. Imported short/opening cues are not assumed exempt from rights requirements.

### Save editable projects, not generated document files

**PDF/Markdown/plain-text outputs are derived artifacts, generated on demand and downloaded/copied by the user. DrumCharter does not persist those generated files in the browser library or on a server.** The intermediate render document/HTML is also disposable; no file/object storage service or export-file table is needed.

A saved “document” means its editable source data and configuration:

- The selected song/recording identity and the lyrics/cues actually used, subject to content policy—not just a provider ID or instructions to refetch lyrics.
- Ordered sections and manual cuts, accepted labels/analysis corrections, BPM/meter/bar inputs, and chart/section notes.
- Named export configurations: cue mode/selected lines, visibility, highlights, layout/paper/font choices, and any per-section overrides. Saving a version intended to preserve a particular document freezes its resolved export configuration as well as chart content; reusable presets may continue evolving independently.
- For a prepared setlist, pinned chart-content versions plus resolved presentation settings/entry overrides, not a combined PDF.
- Schema/config versions needed to migrate and interpret the saved source. In-progress review/undo state is recoverable authoring data, not another generated output file.

Regeneration uses this saved data without re-fetching lyrics or re-running inference, so provider edits and algorithm upgrades cannot silently change the arrangement. A project/library JSON backup includes the required source/config snapshots and dependencies, not redundant PDF/Markdown/text copies. Saving data versions is still necessary for stable setlists; it is not storing exported documents. Browser/font/renderer changes can alter later PDF pagination, so byte-identical archival output is not promised—users should retain the downloaded PDF when a fixed visual archive matters.

Initial formats:

1. **Print / Save as PDF** using HTML and print CSS. Keep the same 14 mm internal document gutter in preview and print, clone that spacing across page fragments, and place setlist transition notes inside the document frame. Do not rely solely on browser page margins; use no additional browser margins to match preview spacing. This is a browser print interaction, not a promise of a direct PDF file download.
2. **Markdown** copy and `.md` download.
3. **Plain text** copy and `.txt` download, with selectable text fallback if clipboard access fails.
4. **Project/library JSON** export and import as essential recovery/editability backup and manual device transfer, not the primary presentation format.

Defer DOCX and server-generated PDF. Add direct PDF later only if required, with a pinned renderer/font set and layout tests. Browser pagination is a real test requirement, not something architecture alone guarantees.

## 7. Delivery milestones

These are incremental build milestones, **not a reduction of the requested first-release feature set**. No schedule estimate is implied.

### M0 — foundation and content policy

Confirm provider commercial scope/territories (including Deezer's noncommercial default terms), LRCLIB client identity and lyric handling policy, account-free deployment choice, local/project-backup schema, and supported browsers. Define the sectioning proposal/source-line schema, create permitted test fixtures, and run an early heuristic feasibility/accuracy pilot. Build the visual shell and accessible controls. Check Deezer's current application/access process and branding requirements before enabling previews in a deployed site. Unresolved third-party lyrics permission does not block engine work on original/permitted lyrics.

### M1 — automatic sectioning and complete chart workflow

Build the first sectioning engine and review UI alongside the manual slicing editor: headings, exact/fuzzy repeat families, candidate boundaries/chorus/pre-chorus/verse roles, neutral fallbacks, confirmable Intro?/Outro? candidates, and safe reanalysis. Ship line-based cut/move/merge/name/undo controls and optional boundary-preserving section-name suggestions in this milestone, not as later polish. Include blank-chart fallback, structured occurrences, BPM/meter/bar fields, notes/cues, repeated-section independence, themes, local autosave/recovery, project backup/import, preview, and text/print exports. Evaluate supported forms and correction effort early; test instrumental and incomplete charts, Unicode, pickups, long sections, and mid-section changes.

### M2 — discovery and device-local library

Approved song search, confirmed recording selection, LRCLIB lyrics lookup feeding automatic sectioning/review with required client identification and agreed content handling, **30-second Deezer preview playback where available**, saved songs in the local library, multiple chart variants, immutable local versions, library backup/restore, and curated score-discovery links. Verify preview access/use requirements before deployment. Ensure lyrics/preview/provider failure never disables chart creation.

### M3 — setlists and release hardening

Pinned-version setlists, duplicate songs, keyboard reorder, transition notes, explicit version upgrades, combined export, frozen profiles, public-endpoint abuse controls, cross-tab conflict/recovery checks, backup restore tests, and print/accessibility testing. This completes the intended core first release.

### Later

Optional accounts for cloud backup/cross-device sync, if demand justifies them, without removing account-free use. Also better licensed enrichment, repertoire-specific score discovery, explicit shared-section linking, richer templates/layouts, DOCX/direct PDF if validated, and potentially collaboration/public publishing after rights, authorization, and abuse controls are designed.

## 8. Acceptance and validation

- Imported/pasted lyrics automatically produce reviewable section proposals. Exact and near-repeat choruses/pre-choruses remain separate occurrences with their own text, ambiguous labels can abstain, and all lyric occurrences remain represented once in original order.
- Intro?/Outro? candidates are offered, can be confirmed/removed, never invent bar counts, and do not silently appear in exports before confirmation. Timing gaps are suggestions, not proof of instrumental duration.
- A user can skip/reject automatic output, slice a lyric source into named sections using keyboard/touch/pointer, undo/move/merge cuts, reload intact, and optionally request naming suggestions. Label-only analysis leaves the exact partition/order and user-chosen names unchanged; no text, cue, or notes are silently lost.
- Reanalysis respects confirmed boundaries/labels and notes, rejects stale results, and cannot alter saved versions/setlists. Benchmark boundaries, role labels, repeat families, confidence precision/coverage, and human correction effort against baselines before making accuracy claims; see the [evaluation plan](automatic-sectioning.md).
- Without any signup/session, a keyboard-only user can create an instrumental chart, enter 6/8 with an explicit tempo beat unit, add a meter change, give repeated choruses different notes, export it, and reopen a locally saved draft.
- Without an account, a user can save songs, maintain chart variants/versions and setlists, recover failed local autosave, and export a project or full-library backup that restores correctly in a fresh browser profile. No UI implies cloud sync/backup; storage failure or unavailable IndexedDB produces an honest recovery path.
- A setlist can contain the same song twice, reorder without dragging, pin different variants, and remain unchanged when a source draft/profile is edited. Updates are explicit.
- Preview, Markdown, and text contain the same selected sections/cues/notes. Print is readable in light/grayscale and passes A4/Letter tests without clipped headings or missing content. Reopening saved source/config regenerates the document without storing output files, refetching source lyrics, or rerunning sectioning; a version intended as a fixed document preserves its resolved export settings.
- Unknown bars/meter/tempo remain unknown; totals are withheld or clearly marked partial. Recording duration and chart-performance estimates are not conflated.
- LRCLIB requests identify DrumCharter with version/contact, handle `429`/`Retry-After`, preserve instrumental/no-match states, and never expose optional secret keys in browser code.
- A user can play/pause an available Deezer preview with keyboard or touch. A second preview stops the first; nothing autoplays. Missing/expired/region-unavailable previews fail gracefully, and no audio or signed media URL is retained in saved/exported documents. Test mismatched recordings, media errors, and denied playback.
- Provider errors, clipboard denial, storage failures, conflicts, and restricted lyrics present usable recovery paths.
- Unit tests cover document/backup validation and render fixtures; integration tests cover atomic IndexedDB writes, cross-tab revision conflicts, duplicate/conflicting imports and dependency remapping, and provider result normalization. Browser tests cover editing, reordering, themes, mobile layouts, print styles, storage failure, and fresh-profile restore. Manual print and screen-reader checks supplement automation.
- IndexedDB/document/backup migrations are tested on previous formats. Project/library backup round trips preserve setlist-pinned versions and settings; no cloud save/auth infrastructure is required for MVP acceptance.

The inline-preview update passed TypeScript/lint, a production build, all 79 unit/integration tests, and the full 18-test production Chromium browser suite. The opt-in live-provider test was skipped for this verification run; no additional tests were added. A focused muted Chrome session verified playback/pause of the matched original Gorillaz preview. A4/Letter PDF checks and live provider metadata checks also passed previously. Representative repertoire/territory coverage, a musician-reviewed sectioning accuracy benchmark, and deployment permissions remain unverified. See [implementation status](../implementation-status.md) for the exact scope.

## 9. Decisions to confirm before implementation

Defaults above allow prototyping without a questionnaire. Before production commitments, confirm:

1. **Commercial scope and territories:** personal/noncommercial prototype or a monetized public platform? Provider hosting terms and lyric rights depend on this.
2. **Lyrics handling:** LRCLIB is the planned free lyrics provider; confirm retention/export/content-rights policy rather than treating a paid API subscription as necessary.
3. **Hosting:** select the account-free application's host/region/budget and provider quota strategy. Authentication/cloud-library vendors are deferred; no account decision blocks the MVP.
4. **PDF expectation:** browser Save as PDF initially, or direct PDF/DOCX downloads required at launch?

## 10. Sources and supporting reports

- [Song sectioning specification](automatic-sectioning.md): core inference pipeline, manual lyric slicing, optional boundary-preserving naming, instrumental candidates, review UX, versioned data contract, and evaluation gates.
- [Architecture proposal](proposals/architecture.md): original technical analysis, including a more normalized draft schema alternative.
- [UX proposal](proposals/ux-flow.md): detailed journeys, interaction behavior, and original phased scope.
- [API feasibility research](proposals/api-feasibility.md): comparison matrix, primary sources, rights limits, and unverified areas.

Key primary sources:

- [MusicBrainz API and service scope](https://musicbrainz.org/doc/MusicBrainz_API)
- [MusicBrainz rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting)
- [MusicBrainz data licensing](https://musicbrainz.org/doc/About/Data_License)
- [Apple Search API](https://performance-partners.apple.com/search-api)
- [LRCLIB API reference](https://lrclib.net/docs.txt)
- [Deezer preview/access/storage guidelines](https://developers.deezer.com/guidelines)
- [Deezer API terms, including noncommercial scope](https://developers.deezer.com/termsofuse)
- [Public Deezer track response used for a metadata-only check](https://api.deezer.com/track/3135556)
- [IMSLP licensing policy](https://imslp.org/wiki/IMSLP:Licensing_Policy_and_Guidelines)
- [IMSLP API scope](https://imslp.org/wiki/IMSLP:API)
- [OpenScore Lieder license/repertoire](https://github.com/OpenScore/Lieder)

The parent independently rechecked MusicBrainz service/licensing and LRCLIB documentation after receiving the reports. A follow-up incorporated the user's LRCLIB client-identification requirement and Deezer preview feature, checked Deezer guidelines/terms, and fetched one track metadata response. Provider capabilities/terms may change; the plan does not replace permission review or representative integration tests.
