# Incremental song structure lab

The lab runs the same sectioning engine as the chart editor, compares predictions with annotated lyrics, and saves proposals, human corrections, model council feedback, and experiment reports. It is a local CLI; it does not send lyrics to an LLM or change saved charts. Six sourced historical songs provide a reproducible starting corpus. They are source-edition annotations, not verified recording arrangements.

## Start an autonomous evaluation cycle

```sh
npm ci --ignore-scripts
npm run structure:lab -- seed
npm run structure:lab -- cycle
npm run structure:lab -- cycle --mode unformatted
npm run structure:lab -- list
```

Use the normal `npm ci` installation when Git configuration is writable. `--ignore-scripts` is useful in a restricted checkout where the repository's prepare hook cannot set `core.hooksPath`.

The default database is `.structure-lab/lab.json`; experiments are saved under `.structure-lab/experiments/`. This directory is Git-ignored because imported lyrics and reviewer notes can be private. Back it up separately. `--db /path/to/lab.json` selects a different database. Writes use a process lock and atomic replacement; a stale lock is reported rather than silently overwritten.

Each cycle:

1. Tries 72 configurations on **tuning songs only**: four role-repeat thresholds, three boundary-anchor thresholds, three interior-line thresholds, and repeated-ending completion enabled/disabled.
2. Selects by mean boundary F1 and lyric-line role accuracy; ties prefer the current default.
3. Evaluates that configuration on the **held-out** split, saves all proposals, and writes a report.
4. Leaves application defaults and human reference annotations unchanged.

Use `--mode unformatted` to tune boundary discovery; stanza-preserving mode often ties across boundary parameters. The loop can run unattended as a regression/experiment job. It does not autonomously manufacture reference labels or deploy its preferred thresholds. Gap thresholds remain fixed during tuning because the seed has no independently verified timing labels. `--options options.json` can supply `repeatSimilarity`, `boundaryAnchorSimilarity`, `boundaryLineSimilarity`, `completeRepeatedEndings`, `timingGapSeconds`, and `timingGapFactor` for proposals and individual benchmarks. A tuning cycle searches its documented grid; it does not use `--options` as a new search grid.

Keep every recording, edition, translation, and formatting variant of a composition under the same `workId` and split. Imports reject work-ID overlap and identical normalised lyric text across splits. Distinct aliases/translated versions still require curator judgement. The bundled held-out songs were inspected during development; treat them as regression examples, not a pristine final test set. Reserve newly collected works for a sealed evaluation before making broad accuracy claims.

## Evidence used by the engine

The editor and lab combine explicit headings, stanza breaks, ordered near-repeat similarity, passage length and position, repeat-family relationships, line timestamps, empty timed lyric cues, and the matched lyric record's duration. Original occurrences, text, and source attribution are preserved.

Both LRCLIB import paths now retain formatted lyrics and attach synchronised timing when their **entire ordered normalised line sequences match**. This allows plain-text headings/stanzas and LRC timing to contribute together. A mismatched version, different occurrence count, or reordered lines causes timing alignment to abstain with a warning. Direct synchronised imports remain supported. Duration is taken from the same selected LRCLIB record, not an unrelated recording result.

Timing can suggest:

- an intro when the first lyric starts late;
- an internal instrumental interval when the onset gap exceeds both an absolute threshold and the normal lyric cadence;
- an outro when the recording continues well beyond the last lyric onset.

These are low-confidence candidates with evidence, not confirmed silence or exact passage boundaries. Empty LRC cues support a gap but do not prove absence of vocals. Vocal sustains, missing lines, incomplete lyrics, and a wrong recording are alternative explanations. Incomplete, backwards, invalid, or duration-inconsistent timing disables gap inference. Weak gaps do not split a source-heading-defined passage or duplicate a supplied intro/outro. Timestamped headings are recognised, but their times are not treated as sung-line onsets. Timestamps never imply bars, downbeats, meter, or tempo.

Without stanza formatting, repeated-span candidates are grouped by exact normalised anchor and length, and every occurrence must match a canonical representative. The engine keeps shorter prefixes, ranks complete families by non-overlapping occurrence coverage, and rejects intersecting spans. This stops low-support verse-tail matches from displacing a frequent chorus and allows a pre-chorus prefix to survive a more frequent chorus family. Optional ending completion considers a short rewritten suffix only when at least three occurrences, the opening passage, every intervening gap, and the final leftover agree on its length. Completed spans explicitly explain the extrapolation and carry low boundary/role confidence. It is a lyric-pattern hypothesis, not acoustic evidence; equally sized verses and a closing tag can still be ambiguous. Paragraphs and explicit headings remain stronger evidence. Entirely periodic lyrics and excessive competing patterns abstain; candidate-family, occurrence-link, and inferred-cut budgets keep pathological 800-line inputs within bounds without dropping lyrics.

Repeated text alone does not force a chorus when every stanza is the same. A late passage needs shorter-form contrast against at least two earlier verse candidates before receiving a low-confidence bridge label; position alone no longer turns late verses into bridges. Verse/bridge and chorus/refrain can still be ambiguous from lyrics alone.

Audio feature extraction and full-song audio access are not implemented. The app can retrieve precomputed AcousticBrainz beat positions for some recordings. These support timing estimates but cannot identify verses or choruses on their own. Human listening, explicit lyric-free headings, and independent recording annotations can supply the missing truth through review. The lab makes no bar-count or audio-transcription claim. In the app, bar counts and Intro / Instrumental / Outro spotting are a separate step after detection (`src/lib/bar-detection.ts`), combining lyric timestamps with local tempos, metre and pickups. The lab does not evaluate that step or the optional beat-based timing review (`src/lib/timing-review.ts`).

## Add real material

See [the seed corpus provenance](../data/structure-lab/README.md) for the six source editions and documented editorial expansions of chorus shorthand. The corpus's bracket headings are removed during normal detection evaluation.

Import more annotated text using the same JSON format as `data/structure-lab/seed.json`:

```sh
npm run structure:lab -- import --file /path/to/annotated-songs.json
```

Each record needs `id`, `workId`, `title`, `artist`, `split`, `sourceUrl`, `attribution`, `rights`, `notes`, `raw`, and `annotationOrigin: "source"`. Optionally include `synchronized` LRC text and `duration` in seconds. Headings become reference spans only when the first heading starts at the first occurrence; unheaded imports have no reference. Editorial section labels and expansions must be described in `notes`. Imports never overwrite an existing song ID, preserving previous proposals and decisions.

LRCLIB discovery reuses the application's provider adapter, identification, request timeout, and rate limiting:

```sh
npm run structure:lab -- search --title 'Auld Lang Syne' --artist 'Artist name'
npm run structure:lab -- source \
  --title 'Auld Lang Syne' --artist 'Artist name' --match 12345 \
  --id auld-recording-1 --work auld-lang-syne --split tune \
  --rights 'Describe your permission or the source text basis here'
```

Replace the example ID with a result from `search`. Search prints IDs, album/duration, heading counts, and timing availability. Import selects that exact result and saves its provenance. It starts **unannotated**, even when the provider text contains headings: check the recording and annotations before promoting them. Availability from LRCLIB does not supply permission in the lyrics. Host deployments use the existing `DRUMCHARTER_CONTACT` configuration. The provider's instrumental flag is retained in the import notes; it is not treated as a verified full-song arrangement.

## Human and council review

```sh
npm run structure:lab -- inspect home-sweet-home-knapsack
```

`inspect` saves a deterministic proposal and prints zero-based lyric indices, times, predicted spans, confidence, repeat families, evidence, gap hints, existing reference, and previous reviews. Copy its complete `proposal.id` into a decision:

```sh
npm run structure:lab -- review home-sweet-home-knapsack \
  --proposal FULL_HASH --decision decline --kind human --by 'Musician name' \
  --note 'Third section is still a verse'
```

A human `approve` copies the proposed non-candidate spans into the reference. A `decline` appends feedback and keeps the previous annotation. A human `correct` takes a complete partition file:

```json
[
  { "start": 0, "end": 4, "role": "verse", "family": null },
  { "start": 4, "end": 7, "role": "chorus", "family": "chorus-a" },
  { "start": 7, "end": 11, "role": "verse", "family": null },
  { "start": 11, "end": 14, "role": "chorus", "family": "chorus-a" },
  { "start": 14, "end": 18, "role": "verse", "family": null },
  { "start": 18, "end": 21, "role": "chorus", "family": "chorus-a" }
]
```

```sh
npm run structure:lab -- review home-sweet-home-knapsack \
  --proposal FULL_HASH --decision correct --kind human --by 'Musician name' \
  --correction /path/to/spans.json
```

Ranges are zero-based and end-exclusive. They must cover every occurrence exactly once, in source order. A lyric-free passage uses equal start/end indices at the correct insertion point. Repeated passages can share a family ID; leave unverified families `null`.

Candidates are unknown unless explicitly reviewed. With an `approve` decision, `--candidates /path/to/decisions.json` can include approved lyric-free candidates in the human reference and record false suggestions:

```json
[
  { "index": 0, "decision": "approve" },
  { "index": 6, "decision": "decline" }
]
```

These indices refer to `proposal.sections`, including candidates. Verify them in `inspect`; the example indices are illustrative. Unreviewed candidates are omitted from the reference and are not counted as false instrumentals. Correction files are authoritative when used with `correct`; candidate decisions then provide supplementary feedback rather than editing that correction.

An autonomous council can inspect the same JSON and record `--kind model --by 'Council reviewer'` decisions. Model feedback is preserved for triage and disagreement tracking, but **never replaces source or human references**, even on approval or correction. The CLI does not invoke an LLM itself; an agent orchestrates council reviews. Source fingerprints, engine/configuration, input mode, and prediction content identify proposals. A changed source invalidates old reviews. History remains attached to the original hypothesis.

## Read the measurements

```sh
npm run structure:lab -- benchmark --split held-out --out .structure-lab/report.json
npm run structure:lab -- benchmark --mode unformatted
npm run structure:lab -- benchmark --mode headings
```

- **blind** hides heading markers and annotation text while retaining stanza formatting. Compare with the stanza baseline; perfect cuts here may simply reflect formatting.
- **unformatted** additionally removes stanza cuts, challenging repeated-span boundary discovery.
- **headings** retains labels as a parsing/preservation control. It is prohibited for tuning.

Reports include per-song boundary precision/recall/F1, per-line role accuracy and non-abstention coverage, confidence buckets, repeat-pair precision/recall where families are independently annotated, lyric-free reference recall, reviewed timing-candidate precision and false-suggestion counts, correction effort, and analysis wall time. Single-section and stanza baselines run against the same references. Missing family/timing labels are `null` metrics rather than fabricated negatives.

Confidence buckets contain correct/total **lyric-line** counts, not calibrated probabilities. Lyric-free recall counts independently specified empty spans by insertion point and role; unannotated extra gaps cannot be scored as absent. Correction effort is a proxy: missing/excess lyric boundaries, wrong roles on matching spans, and missing lyric-free references. It does not measure actual editing time. Latency includes local proposal construction and serialisation, not browser Worker startup or transfer. Source headers can be wrong; a small historical corpus cannot validate modern repertoire, acoustic boundaries, or calibrated confidence.

The lab preserves chart data by operating on separate source copies. Existing chart edits, analysis baselines, version snapshots, pinned setlists, and chart undo/redo are not rewritten by experiments. The editor's initial Worker analysis uses the improved engine; later analysis still follows the existing baseline and manual-edit protections.
