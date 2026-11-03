# Slice lyrics: direct editing and isolated drafts

> Archived on 2026-11-03 during documentation consolidation. This snapshot contains superseded workflows, proposals, and historical validation claims; it is not a current specification or test report. Use the [current architecture and workflow](../../architecture.md) and [roadmap](../../roadmap.md) for ongoing work.

## Current workflow

- New lyrics start with algorithmic section analysis. **Slice lyrics** is a permanent editor tab; entering it never scrolls to a section automatically. The outline remains an intentional jump control.
- Section edits save directly to the chart and share chart undo/redo with Arrange/Edit. There is no normal-edit proposal, Discard proposal, or Use these sections step. **Done** in the sticky toolbar opens Arrange without adding an edit or changing the saved chart.
- On desktop, scrolling past the top or bottom of the lyric sections pane naturally continues scrolling the page; the pointer can stay over the lyrics.
- **Duplicate chart** copies the current work and original-analysis baseline to a separate variant listed under the same library song. It does not reanalyze or reset the work.
- **Revert to analysis** restores the persisted, source-keyed original section result as one undoable edit, including its original section metadata. It never re-runs the analyzer. Saved versions, pinned setlists, and chart-wide metadata remain unchanged.
- Initial analysis applies inferred section types directly. There is no separate type-review checkbox or suggestion-approval step. Types remain manually editable, with shared undo/redo; unknown types remain unassigned until chosen. Manual slicing and subsequent edits do not launch an additional naming pass.
- **Slice original lyrics** opens a separate, locally saved raw-source draft. Dotted buttons cut between source lines (not screen wraps); stronger boundaries can be removed. The draft has its own cut undo/redo.
- Draft outcomes are **Discard draft**, **Create new chart variant** under the same song, or **Replace current sections** as one undoable chart edit. Replacement replaces section types, counts, and notes; this is stated in the dialog. Closing/Escape retains the draft without changing the chart. Stale drafts can become variants but cannot replace changed chart sections.
- Optional intro/outro placeholders stay in the slicing view until confirmed or removed; only confirmed sections enter the working roadmap and exports. Counts distinguish actual sections from optional items.

## Data safety

`analysisBaseline` is an optional schema-v1 field containing a source key and cloned original sections. Old backups still validate. Baseline creation is explicit for older charts and does not replace existing work. Initial automatic application is restricted to an untouched raw-lyric bootstrap: an unreviewed flag alone is not permission to overwrite a saved arrangement. Source imports clear the old baseline; source replacement and restoration are covered by chart history. Baseline bookkeeping is retained when undoing earlier edits for the same source.

Existing pending proposals are retained in `chart.workspace` as resumable drafts, including their section details. Draft edits stay isolated; replacement checks the current section hash. Duplication starts with no pending draft. Saved versions remain immutable.

## Design plan and review (historical)

The review and evidence below predate removal of the separate type-suggestion approval controls.

Use the existing editor desk tokens: canvas `#eef0f1`, paper `#ffffff`, ink `#202c31`, slate border `#35484f`, and blue accent `#265b70`, with existing dark-mode equivalents. Preserve Avenir Next / Segoe UI typography. Lyrics and labels stay left-aligned; musical fields remain aligned in section headers. Do not introduce a new theme, decorative cards, or a multi-step wizard.

```
Lyric sections                 [Duplicate chart] [Revert to analysis]
Edits save to this chart.       [Slice original lyrics]
chart undo / counts                                      [Done]
outline | editable sections, with directly editable types
```

The isolated dialog is a continuous source-line canvas with dotted cut affordances, draft history, section count, and explicit destinations. Dotted boundaries are the distinctive interactive treatment; the surrounding interface stays quiet. Small lettering does not imply undersized touch targets.

Two independent screenshot-equipped subagent reviews covered desktop, 390px, and 320px layouts, including manual drafts and automatic suggestions. Findings led to:

- Explicit original-source starting-point and metadata-replacement copy.
- Removal of the empty/disabled suggestion row when all types are assigned.
- Consistent actual/optional counts and visible optional-candidate labeling.
- Shared chart-history labels, distinct from draft history.
- Shorter Duplicate chart wording to reduce mobile wrapping.
- Specificity fixes and bounding-box assertions for 44px mobile type, bars, notes, candidate confirmation, and suggestion acceptance controls.

The second reviewer found the direction coherent and acceptable with incremental mobile-density/touch-target notes. Follow-up screenshots and production geometry assertions verify the final refinements; the final review returned **OK**, with no additional substantive regression. Mobile entry remains control-heavy before the first lyric; the broader editor header was deliberately not redesigned.

## Evidence

- [Desktop lyric sections](evidence/slice-lyrics-desktop.png)
- [390px lyric sections](evidence/slice-lyrics-mobile.png)
- [320px lyric sections](evidence/slice-lyrics-small-mobile.png)
- [Manual raw-lyrics draft](evidence/manual-slicing-desktop.png)
- [Mobile manual draft](evidence/manual-slicing-mobile.png)
- [Automatic type suggestions](evidence/type-suggestions-desktop.png)
- [Mobile type suggestions](evidence/type-suggestions-mobile.png)

## Verification

Regression coverage includes tab scroll stability, persistent original analysis, safe legacy initialization, direct edit/undo/redo, duplicate independence, delayed analysis, initial inferred types without approval controls, absence of a second naming pass during manual edits, preservation of chosen types/custom titles/cuts, source replacement and baseline restoration, all draft exits, stale replacement, prepared versions, and responsive accessibility.

Type-approval removal verification: 133 unit tests and 24 targeted development-browser tests passed, along with typecheck and lint.

Historical final verification:

- `npm run typecheck` — passed.
- `npm run lint` — passed, no warnings.
- `npm test` — **133 tests passed** across 11 files.
- `npm run build` — passed with the installed Next.js 16.4.3 production build.
- `npm run format:check` and `git diff --check` — passed.
- `PLAYWRIGHT_PRODUCTION=1 PLAYWRIGHT_PORT=3101 npx playwright test --reporter=line` — **97 passed, 1 skipped** across 26 files, including Chromium/Firefox responsive navigation, light/dark accessibility scans, new slicing/data-safety flows, and PDF/export regression checks.
- Production bounding-box checks verify 44px mobile targets for candidate confirmation, Type/Bars/Notes, and Use type. Screenshot-equipped reviews and final follow-up are complete; evidence is linked above.
- Follow-up Done/scroll chaining checks: 15 targeted production-browser tests passed, including Done navigation without chart/history mutations, Done mobile touch targets, real wheel scrolling from the pane to the page without moving the cursor, responsive layout, and accessibility. Typecheck, lint, and production build also passed.

Automated WCAG scans and browser tests are not a claim of manual screen-reader testing or musician-reviewed inference accuracy. The skipped live-provider smoke test remains opt-in; deterministic tests use provider fixtures.
