# Song sectioning: automatic generation and manual slicing

> Archived on 2026-11-03 during documentation consolidation. This snapshot contains superseded workflows, proposals, and historical validation claims; it is not a current specification or test report. Use the [current architecture and workflow](../../architecture.md) and [roadmap](../../roadmap.md) for ongoing work.

Status: core first-release design, including manual slicing and optional naming assistance. An initial heuristic engine, local Worker, slicing UI, and naming-only path are now implemented and tested. A real-world accuracy benchmark, full joint-boundary search, timing-gap inference, and advanced in-place reanalysis remain future work; see [implementation status](../implementation-status.md). This specification supplements the [consolidated plan](README.md) and describes intended capabilities beyond the first build.

## 1. Product goal

Turn matched LRCLIB lyrics or pasted lyrics into a useful, editable song arrangement through two equally accessible paths: **Auto-section lyrics** for reviewing a proposed structure, or **Slice lyrics myself** for choosing boundaries directly. Users can switch paths without reimporting or retyping lyrics. Manual slicing is not an advanced/error-only fallback, and optional **Suggest section names** can classify user-defined slices without moving their boundaries.

The first target is songs with recognizable lyrical repetition: much pop, rock, and worship repertoire. The user's proposed heuristic is the starting point: recurrent lyric blocks are chorus candidates; shorter recurring blocks leading into them may be pre-choruses; intervening, lyrically varying passages may be verses. Treat this as a combination of evidence, not a universal verse/chorus formula.

Automatic sectioning and automatic rhythmic transcription are separate capabilities:

- We can design a lyrics-based algorithm for boundaries, repeated-section families, and likely section names without requiring a structure API or full audio.
- Lyrics alone cannot establish instrumental passages, precise musical boundaries, bar counts, tempo, or meter. Explicit labels and matching full-song lyric timing can strengthen suggestions, but cannot supply all missing information.
- Intro, re-intro, instrumental break, solo, interlude, and outro are first-class chart sections. Offer intro/outro candidates as part of generation, with unknown lengths; distinguish candidates from passages actually supported by evidence.
- Accuracy on a useful subset of songs is the goal, not a claim already validated. Show uncertainty, preserve corrections, and measure both accuracy and how much work is automated.

## 2. Inputs and preservation

Accept plain lyrics; source headings such as `[Verse 1]`, `[Chorus]`, `[Re-intro]` (also `[Re intro]` or `[Reintro]`), `[Instrumental]`, or `[Outro]`; optional synchronized full-song lyric timestamps; optional matched recording duration; and existing user-confirmed labels/boundaries.

Keep an untouched source snapshot where content policy permits, stable source-line IDs, original display text, source/provider/recording identity, and optional timestamps. Analysis operates on a separate normalized view. Do not modify displayed spelling, remove ad-libs, discard repeated occurrences, or replace a later chorus with an earlier chorus's text.

Normalization for comparison:

1. Normalize Unicode and whitespace and apply language-aware case folding where supported.
2. Treat punctuation/typographic apostrophe differences as weak variations, while retaining the original text.
3. Separate recognized headings, timestamps, and editorial notes from lyric content without deleting them from the source mapping. Do not treat arbitrary parenthetical sung words as non-lyrics.
4. Retain stanza breaks as boundary hints, not mandatory boundaries: providers can omit or inconsistently format blank lines.
5. Keep distinct occurrences distinct. Multiple LRC timestamps for one text line represent multiple sung occurrences, not duplicates to collapse; honor the file's timing offset and flag malformed/nonmonotonic timing.
6. Recognize repeat directives such as `(chorus x2)` as instructions needing resolution, not as literal sung lines or permission to invent missing text.

## 3. Proposed deterministic pipeline

### A. Extract explicit structure hints

Recognized source headings are strong evidence for a boundary and label. Preserve custom labels and verse numbers where practical; contradictory headings remain reviewable. Source-provided headings are not equivalent to user-confirmed structure. User-confirmed boundaries/labels are hard constraints during reanalysis unless the user explicitly unlocks them.

### B. Find repeated passages, including approximate repeats

Create normalized line hashes and short token/line n-gram indexes to find repeated candidate spans. Extend candidates into non-overlapping occurrences; allow comparison across stanza boundaries so inconsistent formatting does not hide a repeated chorus.

Use sequence-aware fuzzy comparison for promising pairs, combining ordered line alignment, token overlap, and normalized edit similarity. Preserve line order: a bag of the same words alone is not a matching chorus. Allow small word changes, added/omitted lines, ad-libs, and an extended final chorus. Start with lexical similarity; paraphrases and substantially rewritten choruses remain harder cases.

Down-weight generic short phrases, repeated single words, and adjacent repeated lines within one passage. A repeated hook can belong to a chorus without itself constituting the complete chorus. Prefer coherent multi-line spans and separated recurrences, but allow an explicit heading to support a short section.

Cluster related passages into **repeat families**. This is an analytical relationship only: accepting Chorus 1 and Chorus 2 still creates independent editable occurrences, not shared mutable content.

### C. Propose boundaries jointly with repeated families

Combine explicit headings, stanza breaks, repeat-span edges, phrase continuity, optional timing-gap hints, and neighboring patterns. Consider nested alternatives: a repeated pre-chorus-plus-chorus must not automatically become one large chorus just because the combined text repeats.

Score a small set of candidate segmentations with a bounded dynamic-programming/beam-search pass over candidate boundaries. Reward supported repeat families, explicit hints, coherent spans, and recurring transitions. Penalize unexplained fragmentation and boundaries that slice strongly matching passages inconsistently. Avoid an unconstrained all-substring/all-pair search.

A candidate must cover each lyric occurrence once in original order; explain overlaps via competing hypotheses rather than double-assigning lines. Keep a best alternative when scores are close. A song with insufficient evidence can retain neutral `Section A/B` blocks instead of a fabricated pop structure.

### D. Assign likely musical roles

| Role                                        | Positive evidence                                                                                              | Guardrail                                                                                                                             |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Chorus                                      | Substantial recurring passage with similar wording and repeated contextual returns; explicit heading           | The most frequent phrase is not necessarily the chorus. A chorus may occur first or only once; repeated verses/refrains are possible. |
| Pre-chorus                                  | Distinct shorter passage recurring immediately before separate chorus candidates, often after verse candidates | Do not create one merely because text precedes a chorus, or absorb it into a chorus without considering alternatives.                 |
| Verse                                       | Differing lyric passages in analogous arrangement positions, possibly with similar line patterns               | Non-repeated does not automatically mean verse. Repeated verses and through-composed songs need alternatives.                         |
| Bridge                                      | Contrasting passage outside the established verse/chorus cycle; explicit heading                               | Position near the end and uniqueness alone are weak evidence; offer `Bridge / Verse / Other` alternatives.                            |
| Refrain / Post-chorus / Tag                 | Short recurring hook, a separate repeated block after a chorus, or a repeated ending                           | Do not force every recurring passage into the Chorus category.                                                                        |
| Intro / Re-Intro / Interlude / Solo / Outro | Explicit source labels, user confirmation, or reviewable non-vocal-span hints                                  | A label's role and an instrumental span's existence/extent can have different evidence strength.                                      |

Use recurrence context and transitions as soft evidence; do not force a fixed section order or equal section lengths. Report **boundary confidence separately from label confidence**: a block can be well separated yet ambiguously Verse or Bridge. Initial High/Medium/Low bands are heuristic evidence categories, not statistical probabilities.

### E. Include instrumental candidates honestly

The generated review should always offer **Intro?** before the first lyric and **Outro?** after the last lyric, unless a confirmed/explicit section already covers those positions. The user can confirm either with one action or choose **No intro / No outro**. Do not imply every song has both.

- Explicit `[Intro]`, `[Re-intro]`, `[Instrumental]`, `[Guitar solo]`, and `[Outro]` markers can propose corresponding non-lyric sections at their source positions. Re-Intro is distinct from the initial intro; it does not suppress an Intro? candidate, and no middle-song re-intro is invented without explicit input. Retain uncertainty about duration and accuracy of source labels.
- A first full-song lyric timestamp noticeably after zero may support a lead-in candidate, but lyric onset is not necessarily the first vocal sound or a precise instrumental boundary.
- Long timestamp gaps between lyric lines can suggest an interlude/break, but a line timestamp usually gives its start, not its sung end. Vocal sustains, sparse lyrics, and missing lines are alternative explanations. Do not label the gap's duration as confirmed instrumental duration.
- Recording duration after the final lyric onset may support an outro candidate, but not its exact start; the final line can continue for much of that interval.
- For untimed/unlabeled lyrics, intro/outro remain **template candidates**, not detected facts. Do not invent arbitrary middle-song breaks to complete a familiar template.
- A fully instrumental track skips lexical inference and opens a clearly generic editable outline; its verse/chorus structure cannot be recovered from absent lyrics.

Bar counts, precise start/end times, tempo, and meter stay unknown unless separately supplied/confirmed. A 30-second Deezer excerpt is a recording-identification aid, not a full-song analysis source; no downloading, analyzing, or bypassing its use restrictions is proposed.

## 4. Review UX

After importing or pasting lyrics, default to an automatic analysis/review but show a prominent peer action **Slice lyrics myself** before and during review. The manual path can skip/cancel analysis without waiting for it or requiring acceptance of its output. Preserve the same source text across modes. Distinguish source-provided headings, lyric-pattern inference, timing-gap suggestions, template candidates, and user-confirmed sections.

```text
Review detected sections                         [Use this structure]

Intro?        Template candidate · bars unknown  [Confirm] [No intro]
Verse 1       Likely · variable lyrics           [Why?] [Relabel]
Pre-chorus 1  Suggested · repeats before chorus   [Why?] [Merge]
Chorus 1      Strong repeat evidence              [Compare repeats]
Verse 2       Likely · analogous position
Pre-chorus 2  Suggested · repeats before chorus
Chorus 2      Same family · two changed lines     [Compare repeats]
Bridge?       Uncertain label                     [Bridge] [Verse] [Other]
Chorus 3      Same family · extended ending
Outro?        Template candidate · bars unknown  [Confirm] [No outro]

[Split at line] [Merge adjacent] [Add instrumental section] [Undo]
```

This is illustrative, not the output template imposed on every song. **Why?** explains evidence in plain language: for example, “This four-line passage appears three times; the final occurrence adds two lines.” Avoid false probability readouts.

Users can move a boundary, split/merge adjacent spans, relabel, correct text, confirm/remove instrumental candidates, and compare similar passages without leaving review. Preserve cue-line selections and notes where mappings remain valid. All controls support keyboard, screen readers, and mobile use.

**Use this structure** accepts the reviewed lyric spans and any explicitly confirmed non-lyric candidates in a single undoable draft edit. Unconfirmed instrumental candidates stay in the review layer; they do not silently become real sections or appear in performance exports. Export warnings identify remaining inferred/unreviewed arrangement data; users can still intentionally export a clearly marked draft. Saving a project may retain proposals for later review without claiming them as accepted chart content.

Reanalysis after text edits or label correction is explicit/debounced into a new proposal, never a silent arrangement rewrite. Keep confirmed boundaries/labels and user notes. Offer a diff with accept/reject per change; if line mappings cannot be safely reconciled, analyze as a new proposal/copy rather than dropping edits. Never mutate saved versions or pinned setlists.

### Manual slicing and optional section naming

**Boundary workflow:** open a full, readable lyric canvas with a compact section outline. By default start with one unsliced lyric block; optionally use existing headings/paragraph breaks or the current automatic proposal as editable starting cuts. The chosen initial cuts are user-confirmed only when applied. Click/tap a gap between lyric lines to add a cut; on touch, selecting a line exposes a large **Split after this line** button. A keyboard path selects a line and invokes the same labeled action, with announcements and focus retained after edits. Do not make dragging, precision pointer placement, or text selection the only method. Wrapped display rows are not source-line boundaries; splitting a single long source line requires an explicit text edit with stable source remapping.

Each resulting block appears immediately as an independently editable section card with an inline name/type field, a neutral default such as `Section A`, and a first-lyric cue. Users can name it immediately or leave names for later. Removing a cut merges neighboring slices; moving a cut uses select-new-line/move-boundary controls, with drag as optional enhancement. Provide undo/redo, **Use these sections**, and local autosave/recovery. No lyrics are copied, rewritten, or lost when slicing. Keep the lyric-canvas order fixed during partitioning; rearrangement belongs to the chart editor after applying the partition.

```text
[Auto-section lyrics]  [Slice lyrics myself]

LYRICS                                      SECTIONS
Opening line of the song                    [Verse 1       v]
Another opening line
-------------------- cut ------------------ [Remove cut]
Repeated hook begins here                   [Section B     v]
Another hook line                           [Name this section]

[Split after selected line] [Undo] [Suggest section names] [Use these sections]
```

Allow **Add instrumental section** before/between/after slices, so the user can explicitly add an Intro, Solo, Interlude, or Outro with no lyrics. Such an explicit addition is user-authored/confirmed, unlike an untouched automatic instrumental candidate. Bar counts remain unknown until entered.

**Optional naming pass:** **Suggest section names** classifies only the existing slices, using repeat-family similarity and adjacency/context. Return proposals such as Verse 1, Pre-chorus 1, Chorus 1/2, Bridge, Refrain, or Unknown, with evidence, confidence, and alternatives. A manually chosen label/custom name stays locked unless the user explicitly asks to reconsider it. Users accept/reject suggestions individually or accept eligible suggestions together; never overwrite names silently.

The naming pass must not insert, remove, reorder, split, merge, or move boundaries. If a slice appears to contain both pre-chorus and chorus, flag “May contain more than one section” and offer **Review boundary** as a separate explicit action rather than cutting it automatically. Repeat families still do not share editable content. **Re-detect boundaries** is a distinct, clearly described operation requiring the existing review/diff flow.

**Bar counts during authoring:** each review/slicing card has an editable positive whole-number bar count, with blank meaning unknown. Creating a section or lyric-free passage accepts an optional count. Splitting opens a confirmation with optional counts for both resulting sections; it never distributes a previous count according to lyric-line proportions. If both entered counts differ from the previous total, show a review warning without blocking corrected counts. Show entered-bar and unknown-count summaries without presenting a partial sum as a complete total.

**Continuity:** drafts retain cuts, names, bar counts, and current mode on reload and when switching modes. On an existing chart, keep notes/cues attached through stable section/line IDs; remap unambiguously and preserve unresolved annotations for review rather than dropping them. Splitting a counted/timed section does not justify distributing its bars/times proportionally: retain the old values as unresolved source annotations and ask for new counts in the split confirmation. Moving a boundary invalidates counts on both affected sections and retains those old counts in notes; undo restores them. Merging conflicting labels/notes requires an explicit retained-value choice; undo restores the complete prior state.

## 5. Architecture and persistence

Implement a pure, versioned TypeScript domain module, shared by browser and server:

```text
analyzeStructure(input, config) -> StructureProposal
suggestSectionRoles(segmentedInput, config) -> RoleProposal
```

Inputs include the source-line snapshot, recording reference, optional timing/duration, user-confirmed constraints, source hash, and expected draft revision. Manual partitions use stable line-based cut anchors and section IDs, separately from editable role/custom-name fields; boundary and label locks are independent. `suggestSectionRoles` additionally takes the exact current partition/boundary hash and returns only section-ID-keyed role/name/evidence proposals, not replacement ranges or order. Reject a label-only result if the partition or source changed. The constrained naming mode cannot mutate boundaries by construction. The function performs no provider requests or audio work. Start in a browser Web Worker so every MVP user can process imported/pasted lyrics without an account, another service, or third-party AI submission; server reuse can support future batch work. Bound input size, candidate lengths, near-match comparisons, and execution time; oversize/time-limit outcomes preserve manual editing and partial evidence rather than freezing the UI.

A proposal contains:

- Proposal ID, algorithm/config/schema version, source hash, expected draft revision, and recording/source reference.
- Ordered candidate occurrences with stable source-line ranges or non-lyric insertion anchors, proposed role/custom label, repeat-family ID, and optional alternative hypotheses.
- Evidence/reason codes, separate boundary/label confidence bands, and provenance (`source-heading`, `lyric-repeat`, `timing-gap`, `template`, `user`).
- Independent review state and user boundary/label locks; unknown musical counts/timing remain explicit nulls.
- For slicing drafts, stable cut anchors, section IDs, manual/custom names, boundary hash, current mode, and undo/recovery state. These are authoring state, not print decoration.

Validate monotonic, non-overlapping lyric coverage. Instrumental candidates can own zero lyric lines and must use anchors rather than fake blank lyric lines. Associate accepted evidence with the resulting occurrence while keeping its actual lyrics independently editable.

Reject or explicitly rebase stale results if source hash, recording, or draft revision changed. Applying a proposal uses the account-free MVP's atomic IndexedDB transaction with a draft-revision check and creates a recoverable local draft edit, not an automatic saved version or server upload. Include proposal/cut/lock state in project/library backup/import; generated output files need not be saved to preserve it. Algorithm upgrades never retroactively change accepted charts. Store proposals only within the same private/content-use boundary as their source; do not put raw lyrics into telemetry or a globally shared analysis cache.

An LLM is not a prerequisite. Consider a separately opted-in refinement later only if evaluation demonstrates a material benefit; do not send lyrics to another provider without an explicit privacy/content policy.

## 6. Evaluation and release gates

Build this early, alongside the editor, rather than postponing the central feature until after library/setlists. First use original/permitted synthetic fixtures to prove invariants; then evaluate a musician-annotated set of correctly matched recordings/lyrics. Split tuning and held-out evaluation by song identity so alternate recordings of the same composition do not leak across sets.

Cover exact and near-identical choruses; repeated pre-choruses; an extended final chorus; repeated verses; short refrains; no-chorus/through-composed songs; chorus-first structures; bridges; inconsistent stanza breaks; missing/incorrect headings; repeat shorthand; ad-libs; multilingual text; synchronized/malformed lyrics; instrumental songs; and lyrical gaps that are not instrumental breaks.

Measure separately:

- Boundary precision/recall/F1 at lyric-line boundaries, with exact and explicitly declared tolerant scoring.
- Role accuracy and repeat-family grouping; allow musician-annotated acceptable alternatives where musical function is ambiguous.
- High-confidence precision **and coverage**, plus error distribution by song form/input type; abstaining on everything must not look successful.
- False instrumental-section suggestions, acceptance/rejection rates, and edits needed to correct them. Template candidates are not scored as successful detection.
- Human correction effort/time against a blank editor and a headings/stanza-only baseline.
- Worker latency/input limits, stale-result handling, undo/reanalysis safety, and zero text loss.
- Manual slicing usability with pointer, keyboard, and touch; cut/move/merge/undo/reload preservation; optional role naming accuracy on user-defined slices; and exact partition equality before/after every label-only pass.

Set and record numeric release targets after a pilot establishes a representative baseline and before final tuning; report achieved metrics, sample sizes, and supported input categories. Do not advertise a measured accuracy percentage or claim universal reliability before this work exists. A pilot is an evaluation milestone, not a reason to demote automatic sectioning from core scope.

Mandatory functional gates: a user can bypass automatic output, slice lyrics without retyping, name sections manually, optionally classify unnamed slices, and reload their work; label-only analysis never changes boundaries or overwrites locked names; every original lyric occurrence remains represented once; exact repeats form separate occurrences in one analytical family; near-repeat differences survive acceptance/export; ambiguous input can abstain; no bar counts/timing are invented; intro/outro candidates can be confirmed or removed; and reanalysis cannot overwrite user-confirmed edits, saved versions, or setlists.
