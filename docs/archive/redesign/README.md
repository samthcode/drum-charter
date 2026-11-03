# Compact workspace redesign

> Archived on 2026-11-03 during documentation consolidation. This snapshot contains superseded workflows, proposals, and historical validation claims; it is not a current specification or test report. Use the [current architecture and workflow](../../architecture.md) and [roadmap](../../roadmap.md) for ongoing work.

The current slicing workflow is documented in [Slice lyrics: direct editing and isolated drafts](slice-lyrics.md), including new screenshots and verification. The original screenshots below are retained as historical redesign evidence.

## Before / after

- [Before: desktop](evidence/before-desktop.png) · [Before: mobile](evidence/before-mobile.png)
- [After: 16-section desktop roadmap](evidence/after-desktop.png)
- [After: docked live preview](evidence/after-desktop-live-preview.png)
- [After: inline section editor and live preview](evidence/after-inline-editor-preview.png)
- [After: continuous slicing workspace](evidence/after-slicing-desktop.png)
- [After: mobile arrangement](evidence/after-mobile.png) · [360px dark](evidence/after-mobile-dark-360.png)
- [After: mobile slicing](evidence/after-slicing-mobile.png)

The previous 10-section demo produced a 1482px document at 1440×900. The new representative **16-section** fixture fits that viewport without page scrolling, including counts, cues, musical changes, notes, and add-section controls. Expanded editing and arbitrarily long songs can scroll; text is not scaled down to force the result.

## Interaction architecture

### Start with lyrics; finish with a sheet

1. Find a recording, review its lyrics/version, and enter the compact slicing workspace. Original algorithmic analysis initializes new lyrics; **Slice lyrics** stays first in the editing navigation.
2. Work on continuous lyrics, not a grid of large cards. A desktop outline and mobile disclosure jump to sections only when requested; opening the tab does not auto-scroll. Cuts, types, bar counts, BPM, meter, and notes edit the chart directly using shared chart history. Optional intro/outro placeholders are explicitly distinguished from confirmed sections and excluded from the working roadmap/export until confirmed. Unassigned sections get automatic type suggestions; **Use type** accepts one and **Apply all type suggestions** accepts the applicable batch as one undoable edit.
3. **Duplicate chart** preserves current work as a sibling under the same library song. **Revert to analysis** restores the persisted original analysis undoably, not a fresh run. **Slice original lyrics** starts an isolated raw-source cut draft: create a new variant, replace current sections as one undoable edit, or discard. Close the dialog to retain the draft for later. Replacement is refused if the current sections changed after the draft began. Older arrangements and pending proposals are preserved; missing baselines require explicit creation.
4. Final adjustments happen on the roadmap. Counts and short notes edit directly. Selecting a section expands its inspector **under that row**. Lyric-line buttons show the effective visibility state and update the sheet immediately, including selecting no lines. Per-section tempo/meter and per-bar changes are collapsed by default; normal songs use chart-wide defaults.
5. Desktop **Live preview** docks a separately scrolling sheet beside the roadmap **and** inline editor. Dedicated Preview and export/print remain available. There is no permanent three-pane editor.

### Application shell and supporting flows

- Compact horizontal desktop navigation; thumb-reachable bottom navigation on phones.
- Operational library list instead of a marketing hero, decorative miniature chart, sidebar, repeated workspace breadcrumb, and promotional footer.
- Small padding, readable type, compact controls, visible labels/focus, explicit unknown counts, light/dark/system appearance.
- Library/search, audio previews, versions, setlists, settings, backup/import and print/export retain their behaviour. Interactive workspace styling is screen-only; document gutters and print geometry remain separate.
- The app remains account-free/local-first. No new service, dependency, cloud store, account system, schema migration, or paid integration was added.

## Original design challenges and safety decisions

The following describes the earlier proposal-based design; the current direct-edit model supersedes its acceptance boundary. Its stale-data, annotation-preservation, and immutable-version safeguards remain applicable to isolated drafts and direct edits.

Independent advisors challenged a proposed Build → Arrange → Perform wizard: splitting lyrics and counting bars are one continuous musical task, so a rigid wizard would add friction. The implemented source workspace keeps those operations together, while retaining an explicit acceptance boundary to protect accepted charts and prepared versions.

A further first-use/returning-user review supported making slicing an initial/revisitable task rather than a permanent primary tab. A final independent correctness review identified late-analysis overwrite and cue-summary inconsistencies; both received targeted fixes and regression coverage.

- Proposed changes cannot overwrite an accepted arrangement whose section hash changed.
- Late automatic analysis cannot replace a proposal edited while the Worker was running; edits and undo history are retained.
- Direct accepted-section splitting has a stale-data check, explicit count allocation, undo/redo, and preservation of old annotations. A split that cannot preserve annotations within the schema's notes limit is refused, not truncated.
- Immutable saved versions and pinned setlist snapshots remain unchanged by draft edits and deletion.

## Heuristic and parsing changes

- Ignore standard LRC tool/version/author/language metadata instead of treating it as sung lines; preserve the raw import.
- When the only recurring family is the opening and closing passage, keep neutral section types instead of forcing a Chorus label. Explicit source chorus headings still win. Other recurrence heuristics remain suggestions, not musical ground truth.
- No bars, tempo or meter are inferred from lyric length. New-chart 4/4 remains an editable assumption.

## Live ad-hoc rehearsal

A real development-server flow used Apple search for **Amazing Grace — Judy Collins**, returning 15 recordings, and LRCLIB's 20-line/five-stanza public-domain hymn text. The original heuristic called its repeated opening/closing verse a chorus; that observation motivated the conservative bookend rule above. The flow exercised recording confirmation, lyric permission review, section labeling, counts/meter/tempo entry, acceptance, docked preview, saved version, and full-lyric export preview, with no browser runtime errors.

The entered musical values were **workflow-test values, not measurements of the recording**. This is not an accuracy benchmark, full audio transcription, or a rights claim for other provider text. Repeated verses/refrains/choruses can remain ambiguous without listening. Provider availability is external and the deterministic suite does not depend on it.

## Verification

Commands:

```sh
npm run typecheck
npm run lint
npm test
npm run build
PLAYWRIGHT_PRODUCTION=1 PLAYWRIGHT_PORT=3101 npm run test:e2e
npm run format:check
```

Historical coverage included 16:10 overview geometry, inline musical edits/undo, preview/cue selection, protected slicing/revisit/discard and late Worker results, direct accepted-section splits, 390px/360px mobile operation, 320–1440px overflow and long-title checks, light/dark automated WCAG checks, local reload, recovery/backup restoration, pinned version/setlist stability, audio no-autoplay, and multi-page A4/Letter/setlist PDF geometry with 14mm gutters.

Historical verified results (see [current slicing verification](slice-lyrics.md) for the latest run): typecheck, lint, production build, formatting and whitespace checks passed; **121 unit tests passed**; the complete production-browser run reports **55 passed, 1 opt-in live-service smoke test skipped**. The separate real-service rehearsal above was performed successfully. Automated accessibility/browser checks are not a claim of completed manual screen-reader, cross-browser or musician-reviewed inference benchmarking. The optional live-service smoke test is opt-in; the separate live rehearsal above was performed explicitly.

Existing `docs/planning/` design proposals describe the previous interface and are not binding on this redesign. Domain/privacy/provider boundaries remain applicable.
