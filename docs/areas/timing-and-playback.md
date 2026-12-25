# Timing, audio and playback

Automatic BPM lookup, AcousticBrainz beat-map review, bar-count estimation, gap spotting, vocal entry offsets, ribbon audio, Click and Play & follow.

## Key files

- `src/lib/bar-detection.ts` — bar-count estimation, gap spotting (`Intro`/`Instrumental`/`Outro`), `followCountedBars`, `timingWindow` and vocal entry formatting (`vocalEntryText`).
- `src/lib/tempo-unit.ts`, `src/lib/song-tempo.ts` — what a BPM counts, converting and wording it, and the song's own tempo.
- `src/lib/section-meter.ts`, `src/components/section-meter.tsx` — metre per section and changes inside one.
- `src/lib/section-tempo.ts` — resolves metre and BPM changes per bar for Cut, estimates, Play and print.
- `src/lib/bpm-discovery.ts`, `src/components/use-auto-bpm.ts` — client BPM cache (`drumcharter:bpm-cache:v1`), retries and application.
- `src/lib/timing-review.ts`, `src/components/use-timing-review.ts` — AcousticBrainz beat-map tempo analysis and Review timing proposals.
- `src/components/section-timing.tsx`, `src/components/tempo-controls.tsx`, `src/components/timing-inspector.tsx` — Timing page (tempo + vocal-entry Trim ruler) and opt-in Diagnostics Timing inspector.
- `src/lib/play-follow.ts`, `src/components/use-play-follow.ts`, `src/components/use-play-click.ts`, `src/components/play-transport.tsx` — Play & follow clock, smooth scrolling, spine playhead and Click during Play.
- `src/components/sheet-audio.tsx`, `src/components/audio.tsx`, `src/lib/tap-tempo.ts`, `src/lib/count-in.ts` — Audio ribbon, Preview & tempo sheet, tap tempo and standalone Click.

## Invariants

- **Never overwrite drummer input:** Automatic BPM (`bpmAuto: true`) and bar detection (`barsAuto: true`) never replace user-set BPM, user-set bar counts (`barsAuto: false`), explicit vocal offsets or deleted gap sections (`content.dismissedSpots`). Unsectioned lyrics-only songs never receive spotted gaps.
- **A BPM counts a unit:** `tempoUnit` says which note a stored number counts. Without it the number counts the metre's written beat, as every older chart was made (♪ in 6/8), so never reinterpret or fill it in on load. New compound-metre tempos count dotted crotchets. Show tempos with `tempoText` / `bpmLabel(content)` (`tempoWords` on paper and for screen readers), and compare songs by `pulseBpm`, never by the raw number.
- **Changing metre keeps the notes or the beat:** `RelationChoice` asks when both make sense (♪ = ♪ or ♩ = ♩.) and stores the answer as the unit. Otherwise written notes keep their length, except between 4/4 and 12/8, which swap beats.
- **Explicit bar-count ripple:** Saving a manual bar count adjusts the next section's boundary via `followCountedBars` (capped so it cannot run past the next lyric). Inside `SectionEditSheet`, never silently change other sections' estimates — present affected estimates as opt-off **Also update** switches and apply only switched-on ones in the same undo step. A stored automatic count can be out of date for that reason, so the Timing page changes nothing, the section's own count included, until something on it changes.
- **Bar-grid downbeat alignment:** `computeSectionSpans` globally aligns unpinned vocal boundaries to the song's inferred bar-grid phase (up to 1.85 bars earlier for late vocal entries or 0.85 bars later for pickups) without mutating `pickupBeats` or `vocalDelayBeats`. Grid alignment runs on un-offset vocal starts and overlays explicit vocal entries onto their own boundaries afterwards so editing one section's entry never leaks into the following section; manual bar counts stay in the grid alignment so confirming a shown count never moves neighbours (`followCountedBars` applies explicit differences afterwards); `barsConfident` stays false whenever the aligned count is more than 0.25 bars from the unaligned raw span (including when recording beats arrive via `applyTimingReview`); and `chartTempoFit` opts out (`alignGrid: false`) so half/double-time scoring reads raw durations.
- **Vocal entries are drummer-only:** Never infer vocal pickups or delays automatically. Store one signed offset via `pickupBeats` (before downbeat) or `vocalDelayBeats` (after downbeat); adopt plain beat-count legacy `pickup` strings on load. Use `vocalEntryText` everywhere (editor, summary, toast, print, Timing inspector). Never show vocal entries on the main timeline rows.
- **No raw beat data in storage:** AcousticBrainz beat timestamps are ephemeral in memory only — never persist them to IndexedDB, chart content or backups.
- **Effective tempo changes on timeline:** Show each effective tempo change (new tempo, mid-section bar change, or return to carried tempo after a section-only override) at the start of the row's Notes cell (`timelineTempoChanges`), including in gig mode. Never repeat the already-active tempo. A time signature that changes inside a section is written again on the next row, as nothing there would otherwise say which one is in force.
- **How far a change reaches:** `bpmScope`, `meterScope` and `changeScope` say whether a section's tempo, metre and inside changes end with it. A chart saved before `changeScope` existed has none, and its inside changes carry on as they always have.
- **Initial timing & retries:** New charts (and untimed charts with no user timing) accept the initial recording prediction automatically as one undoable step. Pending, rate-limited or failed FreqBlog lookups (`status: 'error'`) are never cached as misses; retry with backoff before showing the once-per-session `Tap tempo` notice. A tempo entered during lookup wins and demotes late predictions to optional **Review timing**.
- **Playback never mutates data:** Play & follow, Click, count-in and audio previews must never write to chart content. BPM is read in `tempoUnit`, or the metre's beat without one (ignoring legacy `content.beatUnit`). Never autoplay previews or persist temporary media URLs.
- **Scores never move the clock:** **Hear scores when playing charts** sounds the scores placed in a section under Play, off by default. It follows the song clock the click uses and never changes it ([playback.md](playback.md)).
- **Audio & Play lifecycle:** Closing the Audio ribbon stops preview audio and Click and restores focus. While Play is active, the shelf holds only the transport, the count-in pedal controls Play (pause/resume/follow) instead of clicking over the song, and manual scrolling (wheel/touch/keys/scrollbar) or opening a single section's lyrics pauses following without stopping the timer.

## Non-obvious gotchas

- **Chain raw tempos, show converted ones:** Tempo carries from section to section as stored (number and unit). Pass `nextTempo(before, …)` along the chain and convert with `shownTempo` only for display; feeding a shown tempo back in turns 78 quavers into 78 crotchets.
- **First count-in beat on mobile:** Web Audio contexts on phones can take a moment to start; wait (bounded) for the audio context to run before starting the Play clock, and still fire a slightly late beat 1 rather than dropping it.
- **Sub-pixel smooth follow:** Browsers scroll in whole pixels, which makes slow continuous follow stutter; carry the fractional sub-pixel remainder in a composited transform on `.sheet-scroll` while following, and move the spine playhead by transform.
- **Concurrent lookup vs open editor:** If a timing lookup finishes while `SectionEditSheet` is open, defer applying its write until the editor closes so it respects the drummer's draft.
- **Timing inspector:** Opt-in via `Settings → Sheet → Diagnostics`, read-only, defaults to off and stays outside Settings presets.
