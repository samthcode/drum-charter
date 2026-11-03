# DrumCharter architecture plan

> Archived on 2026-11-03 during documentation consolidation. This snapshot contains superseded workflows, proposals, and historical validation claims; it is not a current specification or test report. Use the [current architecture and workflow](../../../architecture.md) and [roadmap](../../../roadmap.md) for ongoing work.

> Original independent subagent proposal. See the [consolidated plan](../README.md) for reconciled decisions, particularly the account-free/local-first MVP, independent repeated sections, generated-on-demand exports, and unified release milestones. The relational cloud schema below is a future alternative, not an MVP requirement. This report is supporting analysis, not an approved implementation specification.

## 1. Basis and scope

**Planning-time basis:** The repository initially contained only `.git`; there was no established implementation or stack. A working first implementation now exists; see [implementation status](../../implementation-status.md). Required workflows combine song discovery, editable drum-oriented charts, reusable saved documents, setlists, and customizable export. Provider availability, coverage, licensing, quotas, and authentication requirements were researched separately. Follow-up: LRCLIB is the planned free lyrics API with mandatory client identification, and 30-second Deezer previews are planned where available and permitted. No free service is assumed to supply reliable section boundaries, BPM, bar counts, or downloadable scores. DrumCharter's own automatic lyric-sectioning engine is now a core first-release capability, independent of whether APIs supply structure labels; consult the consolidated plan and [sectioning specification](../automatic-sectioning.md) for current decisions.

**Recommendations:** Build a TypeScript application with a local IndexedDB project library and a small Next.js backend for public provider requests; no accounts or cloud chart database in the MVP. Make manual entry a complete, first-class path; enrichment should accelerate chart creation, never block it. Distinguish musical works, particular recordings, editable arrangements, and saved chart versions. Build automatic sectioning from explicit lyric headings, exact/approximate repeated passages, and arrangement context, with reviewable evidence and confidence rather than assuming all lyrics yield an accurate complete musical arrangement.

**Assumptions:** Initial users are individual musicians; collaborative editing, transcription from audio, notation engraving, billing, and offline cross-device synchronization are outside MVP. All users edit, save songs/charts/setlists, and export without any signup or anonymous cloud account. Optional accounts/cloud sync are deferred; versioned project/library backup/import is core. Printable browser output qualifies as PDF export initially, with the interaction labeled “Print / Save as PDF.”

**Unresolved decisions:** Approved providers and attribution requirements; account-free application hosting/quota strategy; supported browser/storage baseline; whether direct PDF downloads are a launch requirement. Authentication vendor selection is deferred. None should prevent building the manual chart workflow.

## 2. Stack, modules, and deployment

Use Next.js App Router, React, strict TypeScript, IndexedDB behind a typed repository (optionally `idb`), and Zod for request/domain/backup validation. This is one deployable application, not microservices. Next.js supplies the UI and bounded public provider endpoints; React and local domain services support editing, versions, library, setlists, and on-demand exports. IndexedDB provides atomic local transactions, stable-ID records, and versioned migrations. No authentication provider, chart server CRUD, PostgreSQL, or Drizzle is required in the MVP; PostgreSQL/Drizzle are future cloud-storage options if optional accounts are introduced.

Use CSS variables and a small accessible component layer, with restrained square-to-mildly-rounded surfaces and no gradient backgrounds. A heavy rich-text editor is unnecessary: structured section fields and plain-text lyric/notes inputs are easier to validate and export reliably.

Keep boundaries explicit:

- **Catalog:** song/recording identities, external references, search normalization, duplicate candidates.
- **Enrichment:** provider adapters, provenance, cache policy, enrichment proposals.
- **Sectioning:** pure versioned lyric analysis, repeated-block families, candidate boundaries/roles, instrumental candidates, confidence/evidence, and safe proposal application.
- **Charts:** draft mutation, ordering, musical validation, version publication.
- **Library:** device-local saved songs, chart source/configuration, project/library backup/import, reference integrity, and deletion.
- **Setlists:** ordered entries, stable version references, local overrides.
- **Rendering/export:** canonical render model, export profiles, format serializers.
- **Platform:** local persistence/recovery, schema migration, configuration, logging, and public-endpoint validation/abuse limits; user identity/sync is deferred.

Local domain services own invariants and IndexedDB transactions; public provider route handlers validate, rate-limit, and delegate without a login. Provider DTOs and React components must not become persisted domain models.

Deploy one Next.js/Node application. Keep provider API secrets server-side and private charts/notes local. Start with bounded provider requests, permitted metadata caching, and a constrained single-instance quota coordinator; multi-instance/serverless scaling requires shared quota state or a centralized gateway before deployment. This is independent of user accounts and does not justify a cloud chart database. Defer object storage, queues, search infrastructure, and WebSockets. Validate user-controlled project/library backup restoration. Logs must exclude chart content, lyrics, tokens, and search history by default.

### Automatic sectioning, manual slicing, and naming domain

Implement `analyzeStructure(input, config) -> StructureProposal` as a pure shared TypeScript module, initially run in a browser Web Worker with bounded input/candidate processing. It needs neither another structure API, an LLM, nor full audio. Inputs retain original lyric-line IDs and optional headings/full-song timestamps plus user-confirmed constraints; normalization is comparison-only. Use indexed exact/fuzzy repeated-block discovery, joint boundary selection, and contextual chorus/pre-chorus/verse role assignment. Preserve near-repeat variations and ambiguous neutral sections. Repeat-family identity is analytical and must not link editable occurrences.

Manual slicing is an equal first-release path: line-based cuts, stable section IDs, move/remove/merge/name actions, undo, and local recovery, using the same source map. Partition/boundary and custom-label locks are independent. A separate `suggestSectionRoles(segmentedInput, config) -> RoleProposal` operates on a frozen partition and returns section-ID-keyed label/evidence suggestions only—not ranges/order—so it cannot move cuts. Source/partition hash and revision checks reject stale labels. Existing custom/chosen names remain locked; explicit boundary re-detection is a different operation.

A proposal stores source hash/recording identity, expected draft revision, algorithm/config version, source-line ranges or non-lyric insertion anchors, alternate labels, separate boundary/label confidence, and evidence provenance. Keep pending proposals separate from accepted chart content; validate non-overlapping ordered lyric coverage. Confirmed user boundaries/labels are locks. Reject stale results and apply selected changes in one undoable, revision-checked draft update; reruns never rewrite saved versions/setlists.

Offer Intro?/Outro? candidates during generation; explicit instrumental headings/timing gaps can strengthen evidence, but untimed lyrics alone cannot establish instrumental existence or lengths. Unknown bar counts stay unknown and unconfirmed candidates do not enter performance exports. See the [automatic sectioning specification](../automatic-sectioning.md) for the authoritative algorithm/review/evaluation details; this feature belongs in the first editor milestone, not later enrichment.

## 3. Local document model, musical semantics, and future cloud option

**MVP:** store schema-versioned, JSON-serializable records in IndexedDB for songs/recordings, library membership, chart drafts, immutable saved versions, export configurations, and setlists. Preserve UUIDs, source-line/cut mappings, revision counters, and pinned-version references. Validate relationships in the repository layer; use atomic writes and no fake user records. Store chart content plus resolved configuration for saved document versions, not generated PDF/Markdown/text files. Domain records and backup envelopes should be portable to a future storage adapter.

### Future relational alternative — not MVP scope

If optional accounts/cloud storage are justified later, PostgreSQL may use UUID identifiers, UTC timestamps, foreign keys, and explicit ownership. The following is retained as future schema analysis, including shared-section definitions that are also deferred:

- `users`; `library_songs(user_id, song_id)` for bookmarking independently of documents.
- `songs`: musical-work title and credited artists. Avoid treating title/artist equality as unique identity.
- `recordings`: optional song reference, display artist, recording/version name, duration, release metadata. Live, studio, remastered, and edited recordings remain distinguishable.
- `external_references`: provider, entity type, external ID, and URL, linked through typed song/recording foreign keys with a check requiring exactly one target. Provider IDs are unique within provider/entity type.
- `metadata_observations`: target, field, value, provenance, fetch time, and user-confirmation state. Store only provider content that policy permits; retain an attribution or link instead when necessary.
- `charts`: owner, song/optional recording, document name, current draft, and optional latest published-version pointer. Multiple charts can represent different arrangements of one recording.
- `chart_drafts`: one mutable working copy per chart, revision counter, default tempo/meter, notes, and timestamps.
- `draft_section_definitions`: chart-local reusable musical content, label/type, lyrics or cues, and default instructions.
- `draft_section_occurrences`: ordered references to definitions, effective bar count, optional local lyric/instruction overrides, and tempo/meter events.
- `chart_versions`: chart, immutable version number, schema version, canonical content snapshot, creation time, and optional derivation reference. Unique `(chart_id, version_number)`.
- `export_profiles`: owner, name, schema version, and validated settings.
- `setlists`, `setlist_entries`: ordered entries referencing immutable chart versions, with entry notes and validated presentation/content overrides. Published setlists add immutable snapshots of order, entry references, resolved settings, and overrides.

Relational draft children support targeted edits; immutable version JSON snapshots preserve the exact arrangement without copying many relational tables. Version snapshots are validated domain documents, not opaque editor state. Saved versions never mutate: further editing produces a draft and then another version. Database roles or triggers should reject version-content updates.

A definition represents reusable material; an occurrence represents one actual passage in playback order. “Chorus 1” and “Chorus 2” can reference one definition while differing in bar count, lyrics, ending, or notes. Resolve overrides as inherit, explicit replacement, or explicit empty—not ambiguous null values. Definition edits affect inheriting occurrences, with an impact preview. “Make independent” clones the definition. Versions materialize effective content for every occurrence while retaining source identity.

### Musical semantics shared by local and future cloud storage

Use occurrence IDs plus sortable positions; reorder within a transaction and normalize positions. MVP expands repeats into explicit occurrences rather than introducing nested repeat/jump notation. Display repeat badges only as presentation shortcuts.

Store BPM as optional positive decimal and meter as numerator/denominator, not a single string. Defaults apply until changed; occurrence events identify one-based bar and optional beat positions. Restrict MVP changes to bar boundaries; preserve a schema extension point for intra-bar changes. Store optional bar counts: unknown is not zero. Model pickups explicitly rather than silently counting them as full bars. Reject events outside known lengths, unsupported denominators, and invalid tempos; warn about incomplete information without inventing totals. Duration estimates are labeled estimates and unavailable when inputs are insufficient.

## 4. Saving, concurrency, and stable reuse

All users save their library, drafts, saved chart versions, presets, slicing/review state, and setlists in IndexedDB without signing in. Explain browser-profile/device scope, private-browsing/clear-site-data/eviction risks, and shared-profile privacy; local saving is not cloud backup or encryption. Offer prominent single-project and full-library JSON backup/import, including all pinned-version/config dependencies. Validate schemas/size, detect duplicates/conflicting IDs, remap dependent references for import-as-copy, and restore atomically without silently replacing current work. Request persistent storage where supported but do not promise permanence.

Autosave after a short debounce and meaningful edits. Compare `baseRevision` and update within one IndexedDB read/write transaction; stale-tab writes return a conflict. `BroadcastChannel` may announce changes but is not the correctness boundary. Expose Saving / Saved on this device / Save failed / Conflict; never show Synced or Backed up for a local write. Do not rely on tab-close saving. If storage fails/is unavailable, preserve the in-memory working state, warn persistently, and offer recovery download. Optional later accounts require a separately designed, explicit local-to-cloud import and cloud security/sync policy; no hidden anonymous server library is created now.

MVP avoids automatic merging of structural edits. A conflicting tab offers reload or save-as-copy, keeping local work recoverable. Publishing a version is a separate explicit transaction based on the expected revision; autosave is not version publication.

Setlist entries always reference a stable saved version, never “latest.” Updating to a newer chart requires confirmation. Per-entry overrides can change cue selection, performance notes, title, tempo annotation, or presentation without modifying the source. Clearly distinguish a displayed tempo note from a true musical tempo override. Resolve and freeze export settings when publishing a setlist; future profile edits must not change it. Archive referenced versions rather than allowing accidental cascading deletion. Deleting the local library is explicit/destructive and offers backup first. No account-erasure flow exists in the MVP.

## 5. Provider integration, uncertainty, and rights

Adapters expose declared capabilities: search, recording lookup, lyrics lookup, short-preview lookup, metadata enrichment, or score-link discovery. Unsupported capabilities return typed “unsupported,” not fabricated results. Normalize success, no match, unavailable, rate-limited, and forbidden outcomes. Add timeouts, bounded retries, request deduplication, per-provider quotas, and caching only where terms permit.

**LRCLIB client:** use free/keyless public access with `User-Agent: DrumCharter/<version> (<project URL or contact email>)` from the server; replace placeholders before deployment. In browsers, use the documented `Lrclib-Client` or `X-User-Agent` alternative. Registration is optional; keep any optional secret API key server-side. Debounce/deduplicate matching lookups, send sequential requests with the documented short delay, and honor `429`/`Retry-After` with backoff/jitter. No paid API subscription is a prerequisite; returned lyrics' content-use policy is separate from API access.

**Deezer preview adapter/player:** resolve the selected recording to a Deezer track (ISRC where available, plus version/artist/title/album/duration checks). Through a bounded allowlisted metadata endpoint, return stable provider ID/source link and a transient provider `preview` URL. Persist stable IDs, not signed/expiring media URLs. Use one shared browser `<audio preload="none">` controller for user-initiated 30-second clips; starting another stops the previous one. Stream directly from the provider, with no server audio proxy, persistent/offline audio cache, downloads, analysis, or audio/media URLs in document snapshots/exports. Handle media errors, unavailable clips, and expiring URLs with a bounded refresh/retry and external Deezer link. No full-song SDK or audio storage infrastructure is needed. Verify current application/access, attribution/branding, and intended-use terms (default API terms are noncommercial), plus browser CORS/playback before deployment. This preview does not establish song-time offset, full-song structure, or lyric synchronization.

Every suggestion carries source, retrieval time, and uncertainty. “Unknown,” “user entered,” and “provider suggested” remain distinct. Users confirm enrichment before it overwrites chart fields. Automatic structure proposals are explicitly reviewable: recurrence supports lyric-section boundaries/roles, while exact musical transitions and bar counts require separate evidence or musician confirmation. Provide explanations and preserve corrections rather than treating absent provider structure as a reason not to infer it. Free sheet-music discovery means outbound links with source and license/availability information where known—not an assumption that linked scores can be downloaded or redistributed.

There are no server-side chart/profile/setlist CRUD endpoints in the MVP. Validate local imports and escape user text; restrict any supported markup. Public provider endpoints still need request/payload limits, rate/abuse controls, and allowlisted upstream requests; never fetch arbitrary supplied URLs server-side. Keep provider secrets out of browser code/backups. Future cloud accounts must add authenticated ownership checks and appropriate session/CSRF/database controls when scoped, not reuse public endpoints to expose private content.

Lyrics and scores can be copyrighted even when discoverable without payment. Provider-specific rules must gate fetching, caching, display, attribution, and export separately. A provider response does not imply reproduction rights. Do not silently include restricted lyrics in exports; provide manual cue entry and clear messaging. Keep libraries device-local; defer public sharing until rights, identity/access controls, and abuse handling are designed.

## 6. One rendering contract, multiple outputs

Create a pure `buildRenderDocument(snapshot, overrides, profile)` function. It returns an ordered, schema-versioned model containing headings, attribution, metadata, section occurrences, lyrics/cues, notes, highlights, and break hints. It performs no network requests. Preview, export, and setlist composition consume this same resolved model.

Profiles specify title/section highlighting, lyric mode (`all`, `opening`, `selected cues`, `none`), per-section overrides, note visibility, metadata visibility, page size, density, and break preferences. Opening cues have explicit line/character limits; selected cues are stored deliberately rather than regenerated unpredictably. Per-section custom notes remain chart content; profile settings control visibility.

Render accessible HTML with dedicated print CSS for browser PDF. Markdown and plain text serializers preserve section order, bar/tempo/meter annotations, and selected content while translating highlighting into headings or emphasis. Provide copy and file download for both. PDF styling uses a print-specific light palette, independent of dark-mode editing. Defer DOCX, notation formats, and server PDF generation unless validated demand justifies their cost. Direct deterministic PDF would require a pinned browser engine and font set, not merely another MIME type.

**Persist source/configuration, not output files.** PDFs, Markdown/text downloads, HTML, and the intermediate render model are generated on demand and not retained by DrumCharter. Keep the lyrics/cues actually used, source/recording reference, ordered sections/counts/notes, and export settings; a song ID plus current API response is insufficient to restore user work. Freeze resolved presentation settings for a saved document/setlist alongside its content snapshot. Backups contain this editable source/config and dependencies, not redundant export files. No export-file/object storage is needed. Renderer/fonts/browser updates can affect later pagination, so users retain downloaded PDFs for a fixed visual archive; exact binary reproduction is not promised.

## 7. Delivery, migrations, and acceptance

**Phase 1 — automatic sectioning and reliable charts:** Establish the heuristic engine/review UI, local document/backup schema, account-free editing, project/library backup and restore, repeat-aware sections, musical fields, revisions, versions, and HTML/print/Markdown/text output. Validate repeat inference, changed final choruses, uncertain labels, confirmable instrumental candidates, safe reanalysis, manual lyric slicing, and optional boundary-preserving naming alongside manual editing. Accept when a user can create an incomplete chart, reopen it, vary repeated choruses, preserve an older version, and export matching content in all supported formats. Verify keyboard operation and light/dark layouts.

**Phase 2 — discovery and library:** Add approved search/enrichment adapters, identified LRCLIB lookup, Deezer 30-second previews where available and permitted, bookmarking, multiple documents per song, and score links. Accept when provider failure leaves manual editing usable, provenance is visible, missing values remain unknown, rights restrictions affect export correctly, and preview playback is accessible, single-active, user-initiated, and gracefully unavailable when needed. Verify audio/signed URLs never enter snapshots or exports.

**Phase 3 — setlists and polish:** Add stable-version assembly, entry overrides, reusable profiles, and published setlists. Accept when editing a source draft or profile cannot alter a saved performance document, and upgrading a version is explicit.

Test IndexedDB/document/backup migrations from previous formats, preserving recovery data. Test local domain/reference invariants, render fixtures, serializer escaping, provider contracts with synthetic fixtures, transaction races across tabs, import duplicate/collision handling and dependency remapping, and fresh-profile backup restoration. Regenerate exports from saved content/config without refetching lyrics or storing output binaries. SQL/auth tests belong to future optional cloud scope, not MVP gates. Playwright covers editing, autosave failure/conflict recovery, copying, print layout, and setlist stability. Include long lyrics, Unicode, unknown meters, pickup bars, and repeated sections. Track export failures and save latency without collecting content. For sectioning, test source-line conservation, exact/fuzzy recurrence, independent occurrences, stale proposals, user locks, candidate confirmation, and abstention. Test cut/move/merge/undo/reload integrity and prove that label-only passes leave partition/order/chosen names unchanged. Benchmark boundary/role accuracy, repeat grouping, confidence precision plus coverage, and correction effort on permitted musician-annotated inputs; no measured accuracy claim exists yet.

## Major decisions the UX plan must honor

1. Song, recording, document, draft, and saved version are distinct user concepts.
2. Unknown musical data is legitimate; manual correction always works.
3. Reusable sections and individual occurrences need visibly different edit scopes.
4. Autosaved drafts are not immutable published versions; setlists pin versions.
5. Account-free local persistence, browser-storage limits, backup/restore, and cross-tab save/conflict status must be explicit and recoverable; accounts/cloud sync are later optional features.
6. Export settings, cue selection, and rights restrictions must be visible before export.
7. Print uses its own accessible light styling; editing supports light/dark without gradients or excessive rounding.
