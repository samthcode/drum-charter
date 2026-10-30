# DrumCharter UX specification

> Original independent subagent proposal. See the [consolidated plan](../README.md) for reconciled decisions, particularly the account-free/device-local MVP, local setlists and backup/import, generated-on-demand exports, simplified initial print controls, and conditional lyrics integration. This report is supporting analysis, not an approved implementation specification.

## 1. Product boundaries and audience

**Facts from the brief:** DrumCharter is greenfield, with no established stack. It needs free-API discovery, editable drum charts, export, saved songs, chart variants, and setlists. No implementation or provider validation is part of this plan.

**Recommendation:** Build a performance-preparation tool, not a notation workstation. Primary users are working, worship, rehearsal, and cover-band drummers who need readable song-roadmap sheets quickly. Secondary users are musical directors preparing consistent documents for several musicians. Their core tasks are finding the correct recording, mapping sections and counts, recording groove/fill reminders, and exporting a dependable rehearsal or stage document.

**Assumptions:** Initial use is personal, English-first, and single-editor. The MVP has no user accounts, login/signup prompts, anonymous cloud libraries, or cloud sync; all editing/library/setlist/export features work without signup. Optional accounts, collaboration, and public publishing are deferred. A “chart” is structured text, counts, and cues, not a full drum score. Search metadata, lyrics, structure, and sheet-music discovery may come from different sources. Free API access does not establish permission to display, store, or export lyrics. Automatic lyrics-based sectioning is a core first-release feature: inferred boundaries/labels are reviewable, with unknown musical counts retained. Full-audio transcription and guaranteed complete musical structure detection remain out of scope. See the [automatic sectioning specification](../automatic-sectioning.md).

## 2. Information architecture and first visit

Use a persistent desktop navigation rail: **Search**, **Library**, **Setlists**, and **Settings**. Include a prominent **New blank chart** action, so provider availability never gates creation.

Recommended routes:

- `/search`: recording discovery, filters, and results.
- `/songs/:songId`: recording identity, source links, and chart variants.
- `/charts/:chartId/edit`: structured editor and live preview.
- `/charts/:chartId/export`: accessible preview and export options, also reachable as an editor panel.
- `/library`: saved songs, recent charts, search, tags, and sorting.
- `/setlists` and `/setlists/:setlistId`: ordered performance packages.
- `/settings`: appearance, export defaults, local storage information, project/library backup and import, explicit local deletion, and keyboard help.

First visit offers **Find a song**, **Create a blank chart**, and **Explore an explicitly labeled demo**. Use three short inline tips rather than a blocking tour. Explain that a song holds recording information, while each chart is an independently editable interpretation. Empty Library says “Save your first song or create a blank chart”; empty Setlists offers a sample outline without silently adding content. A short, nonblocking notice explains “Saved in this browser on this device”; there is no account funnel. Keep Download project / Back up library / Import project or backup easy to find. Explain that other devices/profiles will not have the library and clearing browser data can erase it; PDFs are presentation exports, not editable backups.

## 3. Search, recording selection, and sourcing

Search accepts title and artist, with optional recording type filters. Results show title, artist, album, release year, duration, and live/studio/remix labels when supplied. Distinguish recordings with identical titles. Provide **Select this recording** after a detail review; do not silently pick the most popular result. A selected recording becomes a visible editor header with an external listening link and **Play 30-second preview** when a matching Deezer excerpt is available—not a full-song streaming player.

**Song preview addition:** show a compact Deezer preview control in search results, recording details, and the editor header. Include accessible play/pause, elapsed time/progress, **Preview provided by Deezer**, and **Open in Deezer**. Start only after user action; starting a new preview stops the previous one, and changing the selected recording stops and resets playback. Match by ISRC when available and confirm title/artist/version, album, and duration; never silently preview the wrong recording. Missing, region-unavailable, expired, or failed media displays an honest status with retry/external-link fallback and never blocks charting. Do not assume the excerpt is the first 30 seconds or synchronize full-song lyric timestamps against it. No audio downloads/offline caching; playback controls and temporary media URLs are excluded from print/export. Confirm Deezer application/use and branding requirements before deployment; default API terms are noncommercial. The [consolidated plan](../README.md) specifies the adapter and test requirements.

**Lyrics provider clarification:** LRCLIB is the planned free provider, not a paid subscription dependency. DrumCharter must identify its client with name, version, and project URL/contact, for example `User-Agent: DrumCharter/<version> (<project URL or contact email>)` on the server or the documented `Lrclib-Client`/`X-User-Agent` alternative in a browser; registration is optional. Missing lyrics, instrumental records, throttling, or content-use restrictions still need usable UI states.

Display independent availability indicators for metadata, lyrics, song preview, and sheet-music links, plus an analysis state for DrumCharter's own structure proposals (not analyzed / ready to review / confirmed / insufficient evidence). Unknown is not the same as unavailable. Explain provider attribution and data confidence near imported material. External sheet-music results identify publisher, format, and reported access terms; label uncertain results “Check availability,” not “Free download.” Never scrape around access restrictions.

After selection, allow lyrics import/paste, then offer peer actions **Auto-section lyrics** and **Slice lyrics myself**, plus **Start with sections only**. Automatic mode opens **Review detected sections**, using headings, exact/fuzzy repeats, and transition context to propose lyric boundaries and roles. Manual mode skips analysis and opens the same lyric source as a slicing canvas, without retyping or accepting automatic output. Missing or restricted lyrics retain recording metadata and allow user-authored notes, section labels, and counts. Explain applicable limitations without implying pasted content is automatically licensed. If analysis lacks evidence, preserve neutral blocks or offer an explicitly generic outline; never present a template as detected structure.

**Structure review:** show a proposed arrangement with source-heading/repeat-pattern/timing-gap/template provenance, separate boundary/label confidence, and **Why?** explanations. Users can compare recurring passages, correct labels, move a boundary, split/merge, and undo. Similar choruses retain their distinct lyrics. Always offer Intro?/Outro? candidates unless already covered; let users confirm or remove them, add other instrumental passages, and enter counts. Untimed lyrics cannot establish instrumental existence, and timestamp gaps do not prove instrumental duration. Keep unconfirmed instrumental candidates out of performance exports; allow an explicitly marked draft for unresolved lyric labels. Accept reviewed changes as one undoable edit. Reanalysis previews a diff and preserves user-confirmed boundaries/labels, notes, saved versions, and pinned setlists. The [sectioning specification](../automatic-sectioning.md) defines the full flow.

Instrumental songs have a first-class **Instrumental / no lyrics** setting. Provider failures preserve search input and existing work, identify which source failed, and offer retry, another source where supported, or manual entry. An empty search result includes spelling guidance and manual creation, not a dead end.

### Manual slicing and naming

Keep **Slice lyrics myself** prominent before and during automatic review. A readable lyric canvas lets users click/tap between source lines to add cuts, select a line and use a keyboard/touch **Split after this line** action, move/remove cuts, merge neighbors, and undo/redo. Wrapped screen rows are not lyric-line boundaries. Show resulting section cards immediately with editable names/types and neutral defaults such as Section A/B; preserve all original lyrics and occurrence order. Allow starting from existing headings/paragraph breaks or automatic cuts, but never require it. **Use these sections** applies the partition as one recoverable edit, with draft cuts/names retained across reload and mode switching. Add instrumental sections explicitly without lyrics or invented counts.

After slicing, **Suggest section names** optionally proposes chorus/pre-chorus/verse/refrain/bridge roles from repetition/context. It returns explanations/alternatives for the existing slices only: no split/merge/reorder/moved boundaries, no automatic overwrite of custom or chosen names. Accept/reject per section or accept eligible suggestions together; ambiguous combined roles get a separate **Review boundary** action. Distinguish this naming-only operation from **Re-detect boundaries**. Preserve/remap notes/cues safely; unresolved counts or annotations after a split/merge stay visible for review rather than being guessed or dropped. See the [sectioning specification](../automatic-sectioning.md).

## 4. Chart editor and arrangement model

The editor treats the arrangement as an ordered sequence of section occurrences. Each occurrence has a label, optional custom name, bar count, meter, tempo, lyrics/cues, and notes. Imported content remains editable and carries provenance. Unverified values display “Unknown,” never invented defaults disguised as facts.

```text
+--------------------------------------------------------------------------+
| DrumCharter | Search | Library | Setlists                Theme | Settings |
+--------------------------------------------------------------------------+
| Song — Artist · Studio, 2021   [Source]      Saved on this device · 12:40  |
| Variant: Rehearsal v [Duplicate]            [Undo] [Redo] [Preview/Export] |
+-------------------+------------------------------+-----------------------+
| ARRANGEMENT       | SECTION DETAILS              | PRINT PREVIEW         |
| [+ Add section]   | Chorus 2                     | Song — Artist         |
| 1 Intro     4     | Bars [8]  Meter [4/4]        | 112 BPM · 4/4         |
| 2 Verse 1   8     | BPM [112] [Add change]       | INTRO · 4 bars        |
| 3 Chorus 1  8     | Lyrics / selected cue lines  | Closed hats; count in |
| 4 Verse 2   8     | [editable structured text]   | VERSE 1 · 8 bars      |
| > Chorus 2  8     | Notes: [Open hats, big fill] | First lyric cue…      |
| [Move up/down]    | [Duplicate] [Link content]   | …                     |
+-------------------+------------------------------+-----------------------+
| Warnings: Verse 2 bar count unknown                    [Review warnings] |
+--------------------------------------------------------------------------+
```

Adding a section offers Intro, Re-Intro, Verse, Pre-chorus, Chorus, Bridge, Solo, Interlude, Outro, and Custom. Support duplicate, move, delete with undo, and an optional compact repeat summary. Keep expanded occurrences as the authoritative editing model: Chorus 2 can use different lyrics, four extra bars, or a different ending. Duplication creates an independent occurrence by default. Explicit **Link shared content** explains which fields stay linked; an override badge identifies differences. Editing one chorus must never unexpectedly overwrite another.

Bar counts accept positive whole numbers or Unknown. Label pickups and partial-bar passages explicitly rather than treating decimals as ordinary bars. Provide a simple partial-bar annotation in the first release; defer sophisticated count arithmetic. Chart-level BPM and meter supply defaults, with inherited values visually distinguished from overrides. Changes can occur at a section boundary or a named bar within a section. Allow meters such as 6/8 and 7/8, and free-text rubato/ritardando instructions alongside numeric tempo. Do not imply playback timing from expressive notes. Flag changes outside known bar ranges without deleting them.

Provide chart-level performance notes and per-occurrence notes. Lyrics remain separate from annotations so changing export mode never destroys text. Variants such as “Rehearsal,” “Gig cues,” and “Acoustic arrangement” are separate editable documents under one song; duplicating a variant copies content and records its origin.

## 5. Preview and export

Export customization belongs in a persistent settings panel with immediate preview:

- Lyrics: **All**, **Opening cue per section** with configurable line count, **Selected cues** chosen by line, or **None**. Show empty selections and retain hidden lyrics in the editor.
- Title emphasis and section emphasis are independent: none, bold/rule, or restrained solid highlight. A grayscale-safe option uses weight and borders rather than color alone.
- Include/exclude metadata, bar numbers, tempo/meter changes, chart notes, per-section notes, source attribution where required, and page numbers.
- Paper size A4/Letter, portrait/landscape, readable font size, margins, and one/two columns. Warn about clipped content and tiny print; do not silently shrink everything.

Phase-one output is print/save-to-PDF through the browser plus Markdown and plain-text copying/download. Use semantic headings and stable line ordering for text exports. Provide selectable text if clipboard permissions fail. Generated PDF/Markdown/text outputs are not stored by the app; save the editable chart source (including actual lyrics/cues, sections, counts, and notes) plus named export settings instead. Fixed document/setlist versions freeze the relevant content/configuration so later editing or provider changes cannot silently alter them. Project/library JSON backup/import restores editable work; a downloaded PDF cannot. Browser/font changes may affect regenerated PDF pagination, so retain the downloaded PDF if a fixed visual archive matters. DOCX can follow after demand validation. Never promise MusicXML or full-score output for this roadmap model.

Keep section headings with their first content lines, avoid splitting short sections, and show page boundaries. Preview must represent the actual print layout. Hide application chrome in print, preserve notes and counts in monochrome, and identify the variant and revision in an optional footer. Explain when a lyric provider’s terms restrict an export rather than allowing a download that silently omits content.

## 6. Library, setlists, and stability

Saving a song adds it to the device-local Library with no account/sign-in gate; the first chart is created explicitly during import/manual setup. Library items retain structured chart data/configuration and versions, not generated PDF/Markdown/text files. The same local persistence applies to setlists and export presets. Song cards show recording identity, number of variants, and last edited time. Offer rename, duplicate variant, archive, and recoverable deletion. Never merge different recordings merely because their titles match.

Setlists contain chart revisions, not just song titles. Add a chosen variant, reorder via drag or Move up/down, include the same song twice, add inter-song notes, and show total duration only when supported by known durations or user estimates. Missing duration is labeled rather than counted as zero.

**Recommendation:** Pin an immutable chart revision when adding it. If the source chart changes, show **Newer revision available** with explicit review/update controls; never change a prepared show silently. Setlist export combines the pinned revisions, supports a title/order page and optional page break per song, and shows missing/unavailable items before export. Deleting a working chart must not destroy its pinned setlist snapshot.

## 7. Visual system, mobile, and accessibility

Borrow Spotify’s library density, Apple Music’s metadata hierarchy, and Ableton Live’s restrained editing controls without copying branding or layouts. Use solid surfaces, clear separators, and 2–6px corners; no gradients, pill-heavy controls, or decorative album art competing with chart text.

Suggested tokens: light canvas `#F7F8FA`, surface `#FFFFFF`, text `#17212B`, muted text `#526071`, border `#D5DBE3`, accent `#175CD3`; dark canvas `#11161D`, surface `#1B2430`, text `#F1F5F9`, muted text `#B6C2D1`, border `#455367`, accent `#8AB4FF`. Validate actual contrast combinations. Use a system sans-serif UI, tabular numbers for counts, and a highly legible print face. Status always has text/icon labels. Follow system theme initially, with an explicit persistent override; print defaults to light.

On phones, replace three columns with **Arrange / Edit / Preview** tabs and retain section selection across tabs. Provide large move controls instead of requiring drag gestures, a sticky Add section action, collapsible metadata, and a full-screen export preview. Avoid squeezing a desktop page into an unreadable canvas; allow separate readable content view and page-layout preview. Target 44px touch controls.

All actions work with keyboard alone. Use semantic navigation, labeled fields, logical heading order, visible focus, skip links, and a real ordered section list. Offer button-based reordering and announce moves, save failures, and imports through restrained live regions. Restore focus after deletion to the next section or Add section. Support undo/redo and expose shortcuts in menus; avoid overriding browser shortcuts outside appropriate editing contexts. Screen readers receive inherited/overridden value descriptions and textual warning summaries. Respect reduced motion and support zoom/reflow without hiding critical actions.

## 8. Recovery and phased acceptance

Autosave locally after edits and display **Saving / Saved on this device / Save failed / Conflict**. Never show Synced or imply cloud backup. Already-loaded charts can be edited/exported locally where the running app permits; discovery/lyric lookup/previews need network, and full offline startup/PWA support is not promised. Explain browser-profile scope, storage eviction/private-browsing/clear-data risks, and lack of encryption from other users of the same profile. Request persistent storage where supported without claiming permanence. If IndexedDB fails/is unavailable, keep in-memory editing/export usable where practical, show a persistent warning, and provide a recovery download. Cross-tab conflicts preserve local work and offer reload/save-as-copy; no cross-device merging is included.

Make editable project and full-library backup/import core. Include pinned chart versions, actual source/cues, notes, configuration, and setlist dependencies; validate files and preview imports, retaining current work rather than silently overwriting ID collisions. Accept when a user can restore into a fresh browser profile without any account and regenerate their chart/setlist. Backup download time is distinct from local save time; the app cannot prove the user retained the file. Optional future accounts would provide explicit local-to-cloud import and sync, not retroactively create a cloud library for current users.

**Phase 1 — automatic sectioning and dependable editing:** core lyric-analysis engine and structure-review UI, discovery adapter, recording selection, 30-second Deezer previews where available and permitted, manual/imported content, section editor, variants, IndexedDB autosave/recovery, project/library backup/import, device-local library, on-demand PDF/text export without output-file persistence, themes, and pinned-revision setlists. Acceptance: a keyboard-only user can create an instrumental chart, insert a mid-section meter change, duplicate a chorus with different notes, export without lyrics, reload without data loss, and reorder a setlist without dragging. A printed A4 and Letter chart has no clipped headings or lost notes. A keyboard/touch user can start/pause a preview, starting another stops the first, nothing autoplays, and unavailable/failed previews preserve editing. No player UI or audio is included in exports. In automatic mode, imported/pasted lyrics open a reviewable arrangement; users can correct a misidentified refrain, preserve an extended final chorus, confirm/remove Intro?/Outro? candidates, and rerun analysis without losing confirmed changes. Manual mode lets a keyboard/touch user bypass analysis, slice/name/revise lyrics, reload their partition, and optionally classify only those slices without changing boundaries or chosen names. See the consolidated milestones for the reconciled launch sequence.

**Phase 2 — enrichment and portability:** improve the already-core sectioning engine from evaluated failure cases, add further approved enrichment where useful, better sheet-music discovery, optionally accounts/cloud sync after the MVP if validated demand warrants it, additional conflict recovery, richer templates, and possibly DOCX. Acceptance: provider outages preserve drafts; restricted lyrics have a usable manual alternative; updating a chart leaves an existing setlist export unchanged until explicitly updated. Test both themes with automated contrast checks plus manual keyboard/screen-reader and mobile reflow review. Test clipboard denial, storage failure, long lyrics, unknown counts, and repeated songs.

## 9. Architecture/data requirements and unresolved decisions

UX requires separate Song/Recording, Chart/Variant, immutable ChartRevision, SectionOccurrence, optional shared-content reference, tempo/meter event, lyric line/cue selection, note, export profile, Setlist, and ordered SetlistItem entities. Store source identifiers, attribution/rights capabilities, import timestamp, unknown-versus-confirmed values, and revision provenance. Structure proposals additionally need source-line mappings/insertion anchors, analysis/source revisions, repeat-family IDs (not shared content), explanations, separate boundary/label confidence, pending instrumental candidates, and independent user-confirmed boundary/label locks. Manual drafts retain stable cut anchors, section IDs, partition hash, authoring mode, and names; naming-only proposals contain section-ID-keyed labels rather than new ranges. Export must consume a stable snapshot through the same presentation model as preview. Local persistence needs schema migration, recoverable save errors, and a future sync boundary. Provider adapters must expose partial success and actionable failures.

**Resolved MVP decision:** account-free, device-local library storage with editable backup/import; generated document files are not stored by the app.

**Unresolved product decisions:** choose and legally validate free providers; establish lyric retention/export policy; prioritize sheet-music discovery depth; confirm default print density and whether DOCX is necessary. These are explicit decision gates, not reasons to delay the manual workflow. Principal residual risks are changing provider access/rights, browser-storage loss, and platform differences in PDF pagination. No provider availability, legal permission, or print-engine behavior has been validated by this planning-only exercise.

The acceptance report below is the original subagent receipt, before the provider/sectioning, account-free MVP, and source-data-only document-storage amendments.

```acceptance-report
{
  "criteriaSatisfied": [{"id": "criterion-1", "status": "satisfied", "evidence": "UX report defines end-to-end flows, editor behaviors, accessibility, phased acceptance checks, data needs, and explicit residual risks."}],
  "changedFiles": [],
  "testsAddedOrUpdated": [],
  "commandsRun": [{"command": "Read-only Python word count of the UX artifact", "result": "passed", "summary": "Report contains 1,983 whitespace-delimited words, excluding acceptance report."}],
  "validationOutput": ["Planning-only review against the supplied UX requirements; no implementation or provider validation performed."],
  "residualRisks": ["Provider availability and lyric permissions remain unvalidated.", "Local persistence and cross-browser print fidelity require implementation testing."],
  "noStagedFiles": true,
  "diffSummary": "No repository changes; UX planning artifact only.",
  "reviewFindings": ["No planning blockers; provider rights and persistence scope are explicit decision gates."],
  "manualNotes": "Assumptions and recommendations are labeled. Only a read-only word-count command was run. No repository edits or shell mutation commands were made; no subagents were launched. Repository staging state was not inspected."
}
```
