# Roadmap

This file records known technical gaps and longer-term ideas worth keeping, with no order, schedule or commitment. Current behaviour is described in the [README](../README.md) and [architecture](architecture.md); if this page disagrees with them, they win.

## Known gaps and retained improvements

### Sectioning and evaluation

The [local structure lab](structure-lab.md) now supplies source-annotated seed songs, heading-masked and unformatted benchmarks, simple baselines, reproducible proposals, human/model review history, and tuning/held-out experiment cycles. The engine combines matching formatted and synchronised lyrics and offers uncertain timing-gap candidates. This is an incremental evaluation foundation; the remaining work below concerns representative, recording-verified evidence and stronger inference.

- Benchmark real, correctly matched recordings/lyrics with musician annotations. Measure boundary/role accuracy, repeat-family grouping, confidence precision and coverage, false instrumental suggestions, correction effort, and Worker latency against simple baselines.
- Cover repeated verses, short refrains, extended/rewritten final choruses, unusual/through-composed forms, inconsistent stanza breaks, incorrect headings, repeat shorthand, ad-libs, multilingual text, and malformed timing. Keep tuning and held-out songs separate.
- Consider richer repeated-span detection and joint segmentation/role search if evaluation demonstrates a benefit. The current engine uses simpler heading/stanza/repetition heuristics.
- Validate automatic bar counts and Intro / Instrumental / Outro spotting (`bar-detection.ts`) against correctly matched recordings, especially vocal sustains, omitted lines, false instrumentals, tempo changes and real passage boundaries. They rest on lyric timestamps and a looked-up BPM, not on the audio, and are flagged when uncertain.
- Consider repeat comparison, alternative hypotheses, boundary-preserving naming assistance, and safe reanalysis diffs/rebasing. The old approval UI is historical; any future assistance needs a fresh workflow decision that fits direct editing.
- Preserve manual edits, original lyric occurrences, annotations, immutable versions, and pinned setlists through any analysis changes. An optional LLM refinement would need evidence of benefit and explicit privacy/content decisions before sending lyrics elsewhere.

### Editing, library, and storage

- Review long-song and mobile editing density, keyboard/touch operation, and large-section patterns.
- Improve heavy-library performance, backup-size feedback, and migration/legacy-format fixtures. Imports currently accept up to 20 MB per file; the entire library is saved as one revision-checked IndexedDB record.
- Consider richer version-history UI, archiving, library tags, and clearer arrangement organisation. Recently deleted supports batch recovery on this device.
- Consider clearer backup reminders/history and import summaries. A download timestamp cannot prove a backup was retained or restored successfully.

### Browser, accessibility, and print

- Broaden real-device Safari/WebKit and Firefox coverage, manual keyboard/screen-reader review, zoom/reflow checks, and native print-dialog/printer testing. Existing automated checks are described in [development](development.md#what-the-tests-cover).
- Exercise longer sections, greyscale output, and pagination across browser/font combinations.
- Consider landscape output, finer page-break controls and richer templates if useful. Setlists and single charts already share A4/Letter and the Stand chart, Roadmap and Two columns layouts; chart profiles and optional appearance settings still round-trip in backups.
- Retain DOCX and direct PDF as possible export additions. Direct reproducible PDF output would need a pinned renderer/font setup and layout tests; browser printing is the current implementation.

### Providers and deployment

- Resolve live preview access before host enablement. Deezer's terms require express developer approval and widget playback; the deployed preview keeps audio disabled. Ribbon playback is covered with local fixtures. See [the provider deployment check](providers.md#configuration).
- Improve recording identity matching, potentially using cross-provider ISRCs. Current preview matching uses title/artist/version/album/duration and allows explicit correction.
- Evaluate preview and lyric matching across representative repertoire and territories; prior sample smoke tests do not establish broad coverage.
- Decide deployment host/region/budget, supported browsers, commercial scope, territories, provider permissions/attribution, and lyric display/retention/export policy before public release.
- Add shared quota/cache coordination or a provider gateway before multi-instance/serverless scaling, plus host-level abuse controls for public provider endpoints. See [deployment constraints](providers.md#deployment).
- Consider additional licensed enrichment and repertoire-specific score discovery. Current score links are outbound searches/resources; deeper discovery/import needs validated coverage and content permissions.

## Larger possibilities retained from earlier plans

These remain ideas to revisit rather than an assumed next phase:

- Optional accounts, cloud backup/cross-device sync, and explicit local-to-cloud import while preserving account-free use. Cloud ownership, authorisation, conflicts, and migrations would need their own design.
- A stronger local privacy/encryption model. Discovery still needs network access; Deezer previews are never stored.
- Explicit linked/shared section content with clear edit scopes and a way to make occurrences independent. Current repeated sections are independent copies.
- Collaboration and public chart publishing, including rights, access control, moderation, and abuse handling.
- Better templates, performance packages, setlist presentation overrides, and duration estimates that distinguish recording length from chart-performance estimates.
- MusicXML/MIDI, audio transcription, audio-based metre and bar detection, and streaming of our own remain outside the present product scope. (Today's automatic BPM comes from provider metadata and bar counts from lyric timestamps. A tempo read from a drummer's own audio file is only offered, and full songs play from that file or in YouTube's player.) Revisit only with an explicit change of direction and suitable technical/provider arrangements.
