# Score playback

Plays drum scores with recorded kits and a drum machine: the player in the score preview and the editor, single hits as they are written, scores under Play & follow, the mixer, and Settings → Drum sounds.

## How a score becomes sound

1. `performance.ts` reads a `DrumSheet` and gives every stroke, beat and bar in the order it is played, with its exact time, strength and technique. No audio and no randomness.
2. `realise.ts` turns one stroke into what the hands do: flams, drags, buzzes, mallet rolls, chokes, the lean of the time-keeping hand and human variation from a seed.
3. `kits.ts` chooses a source for each sound and says how loud it should be.
4. `mixer.ts` plays it on any `BaseAudioContext`, live or offline.

## Key files

- `src/lib/playback/player.ts` — one player for the whole app: look-ahead scheduling, loops, count-in, changes while playing, pausing and the position on show.
- `src/lib/playback/bank.ts`, `offline.ts` — loading, decoding and keeping sound files.
- `src/lib/playback/machine.ts`, `synth.ts`, `machine.worker.ts` — the drum machine, drawn on the device off the main thread.
- `src/lib/playback/grooves.ts`, `chart-sound.ts`, `src/components/use-play-grooves.ts`, `src/components/use-chart-playhead.ts` — scores and inline score playheads under Play & follow.
- `src/lib/playback/settings.ts` — stored settings and names. It is in the first page load, so it must never import the kits.
- `src/lib/playback/mix.ts`, `meters.ts` — the mix of a song or a score, the arithmetic of its faders, and its meters.
- `src/components/use-mix.ts`, `mixer.tsx` — reading and changing a mix, and the console that every mixer shows. `use-chart-mixer.ts` and `chart-mixer-sheet.tsx` put it on a chart, `settings-mixer.tsx` in Settings.
- `src/components/use-score-player.ts` — the React side: settings, tempo, loop, Space and auditioning.
- `src/components/score-player.tsx`, `score-stage.tsx`, `score-progress.tsx` — the preview's player, playhead and readout.
- `src/components/score-editor-player.tsx` — the editor's player.
- `src/components/play-view.tsx`, `play-stage.tsx`, `play-layout.ts` — the full-screen player: its controls, how it moves and where everything goes. `src/lib/play-route.ts` has its addresses and what the page hands over to it.
- `src/components/settings-sounds.tsx` — Settings → Drum sounds, with the credits.
- `scripts/build-sounds.py` — makes `public/sounds` and `recorded.json` from the original sample libraries.

## Invariants

- **Everything written is heard:** a new mark or technique in the schema needs a sound in `performance.ts` or `realise.ts`, and a test. Bars are played in the order `playOrder` gives.
- **Every kit covers every sound:** a recorded kit borrows what it lacks (`LENDERS`, the `shared` files, then `STAND_INS`). `kits.test.ts` fails if a drum or technique has no source. Only a buzz and a mallet roll may be missing, as hands make those from other strokes.
- **Levels live in one place:** recordings are stored near full scale with their measured loudness. `LEVELS` in `kits.ts` says how loud each sound is beside a full snare stroke, so kits can be mixed freely. Never balance a kit by editing its files.
- **The playhead reads the engraver's layout:** `score-stage.tsx` lays a score out with the same `scoreLines` and `computeSystem` as `DrumScore`, and draws over it (`ScoreStage` in previews, `InlineScorePlayhead` over placed chart scores via `chartScoreTrack` regardless of whether drum audio is heard). `DrumSystem` stays unaware of playback.
- **Full screen lays music out as it is played:** `play-layout.ts` puts bars in the order of `playOrder`, so what comes after a repeat, a D.C. or a loop is always the next thing along. A page that fits keeps still, as it is written. At any size, a line shows all of the next bar and a sliding line shows a bar's length past the playhead. When a bar is too wide for that, `ahead` is false and the player says so. `play-layout.test.ts` checks this on every size of screen.
- **Full screen never changes the engraving:** lines come from `scoreLines`, cut where the music jumps. A sliding line is one long `computeSystem`, drawn a bar at a time through `systemPieces`. The one thing written differently is a repeat sign that would now follow another bar: its music is written out.
- **The page beneath stays as it was:** an open draft guards Back and hears every key, so anything that listens on `window` must ignore keys while `playingPath()` is set.
- **Nothing sounds without a tap:** the context opens inside a tap, as phones require. Load the player ahead of time so the first tap can start it. Auditioning never claims the speaker from other apps.
- **A mix is the defaults until it is changed, then all its own:** the first change stores a whole mix on `Song.mix` or, for a score in Sheet Music, `Library.scoreMixes`. After that, new defaults no longer reach it. **Use defaults** deletes it. A score in a chart uses its song's mix. On a shared page a mix lasts as long as the visit.
- **Undo in the mixer is its own:** `useMix` keeps the steps for each mix while the app is open, apart from the chart's undo. They stop applying if something else changes the mix. Settings offers Undo in a toast instead. Solo, and a score's click mute, are not part of a mix, so they are not steps.
- **Faders are stored on release:** storing copies the whole library, so `useMix` holds a mix that is being dragged and stores it on `settle`. Everything that sounds reads the held one.
- **Solo is never stored:** it ends when the score or chart closes, wins over mute, and is ignored for a drum that is no longer there. A soloed strip, a muted drum or a muted recording shows on the button that opens the mixer. The count-in sounds through both.
- **With a recording, the click and drums start muted:** those mutes are kept apart (`withRecording`), so letting the click join a recording does not turn it on elsewhere.
- **Leaving stops it:** each view plays under its own `owner`, and stops it when it unmounts. Starting one score, a song preview or Play stops the last.
- **Grooves follow, never lead:** **Hear scores when playing charts** is off by default, reads the song clock through `songOffset` as the click does, and fits each bar between the click's own barlines. A song's mixer can say otherwise with the mute on **Drums**. Grooves must never change when Play starts, scrolls or ends. Compare metres and never the number of clicks, because the unit the tempo counts may differ. In a gig, the song in standby is silent.
- **Sounds stay out of the app install:** the service worker does not list `public/sounds`, and installing must not wait for them. `readSound` keeps each file it fetches in the `drumcharter-sounds` cache under its version, and `saveKit` fetches the rest of a kit after it starts. The service worker's clean-up only touches `drumcharter-shell-*`.
- **A kit that cannot be fetched is replaced, not silent:** the player falls back to the drum machine and says so.
- **Licences:** use only recordings whose licence allows them in the app (CC0, public domain or CC BY). Check it at the source, add it to `public/sounds/CREDITS.md`, `public/sounds/licences/` and `credits.ts`.

## Non-obvious gotchas

- **MP3 timing:** decoders start a file a few milliseconds apart. Each file has a click at 0.1 seconds, which `bank.ts` finds and measures from. Rebuild with the script rather than cutting files by hand.
- **Recordings that start late:** DrumGizmo's begin once the drum is already moving, so a soft stroke jumps from silence and clicks. `lead_in` in the build script mends the start. Compare the first few milliseconds of every take, soft ones above all, after adding a library.
- **Human feel also chooses the recording:** above 0, strokes take turns among recordings of nearly the same strength. At **Exact**, equal strokes always use the same one, except inside a roll. A drum needs recordings at even steps of strength, or taking turns jumps between dull and bright.
- **Changing a sound file** needs its new version and size in `recorded.json`, which the build script writes. Files are cached for a year under that version.
- **Which score a bar plays:** `scoresByBar` (`src/lib/score-placement.ts`) decides, for Play and for the map in the section form alike. Only scores with `playsFrom` count. The latest start wins; from the same bar, a score played once goes before a loop, and then the later in the list. A loop under a fill keeps counting, so it comes back where it would have been. A score's bar is cut to fit a shorter bar with the same beat (4/4 over 2/4), and leaves any other metre to a score that fits, or silent.
- **The limiter looks ahead 6 ms**, so drums leave it later than they enter. The click goes round it through `mixer.side`, and chart grooves are handed over 6 ms early.
- **Memory:** a whole decoded recorded kit is 120 to 140 MB, so the player only decodes the sounds a score or a single hit needs. The rest of the kit is saved on the device but not decoded. It drops a kit when another is chosen, and everything about a minute after the last sound. Never hold on to a `Take` or its buffer outside the bank: that keeps the whole file in memory.
- **A roll is handed over whole:** a stroke with a `length` may already be under way when the music starts, seeks or changes. `addRun` plays what is left of it.
- **Accents go past full strength:** a stroke's `velocity` can reach 1.5, so an accent in _ff_ still stands out. That needs the room `HEADROOM` leaves under the limiter. Raise either and accents flatten first.
- **Loop ranges must keep their identity:** a new `play` object is a change to the music. Memoise anything passed into it.
- **A sliding line is eased:** notes are not evenly spaced in time, so following each one would make the line lurch. `slideTrack` averages its place over a beat, and the playhead moves a few pixels to stay on the notes.
- **The full-screen view must never scroll:** `PlayStage` moves the music itself, so a scroll of the dialog adds to that and nothing takes it back. A bar that takes the focus is brought into view by the stage.
- **Everything drawn costs time in every frame:** the browser goes through each placed sign when anything moves, even in a layer of its own. `PlayStage` draws only the lines or bars near the screen. Measure with the processor slowed six times before drawing more.
- **A bar can be played twice in the same pass** after a D.C., so say which with its `index` among the played bars, not its number and pass.
- **Tempo units:** the engine counts quarter notes a minute. `quarterTempo` converts from what a chart's tempo counts (`tempoUnit`, or its metre's written beat). Use `scoreTempo` for a score in a section and `playedTempo` where the tempo in force is already known, so that a section's own tempo, metre and unit are all followed. `countedBeat` converts for display.
- **iPhone silent switch:** `navigator.audioSession.type = 'playback'` lets a score sound with the switch on, if Settings allows it. Set it only through `playThroughSilent`, as a score and a recording can both need it.

## Verification checklist

- Unit tests: `src/lib/playback/*.test.ts`. `test-audio.ts` stands in for the speaker, network and worker, so the player's timing can be tested.
- Browser tests: `e2e/playback.spec.ts` and `e2e/play-view.spec.ts`.
- Nobody can review a sound in a diff. After changing levels, sounds or the mixer, render through `OfflineAudioContext` and compare loudness, peak, onset, DC and balance before and after.
