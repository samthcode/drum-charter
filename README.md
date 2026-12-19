# DrumCharter

> Disclaimer: This project is being built with heavy use of AI through Claude Code, Codex, and Antigravity (using T3 Code). I know some people have doubts about this kind of thing - as do I to be honest - but I hope the results can speak for themselves. Please take a minute to [try it out](https://drumcharter.com) - search for a song you’d like to chart (or try the demo) and see how it does! Hopefully it’ll do a decent job of giving you a starting point from which you can build out a chart to your liking.

DrumCharter is a free browser-based charting app for drummers. I’m a drummer myself, so this app represents something that I have wanted to see for a good while now.

Previously, I would write my charts in a notes app and simply deal with the impracticality. While I could have sourced entire sheet music for songs, it’s often hard to find, too cumbersome, or simply overkill for a gig where all I need is a few pointers. DrumCharter is designed to give you those pointers, letting you simply search for a song and automatically generate a deterministic map of its sections based on lyrics found through LRCLIB. From there, you can view and edit those sections, or see a standalone view of the lyrics, which you can fill with cues if you wish. You can also write your own sheet music for a bar or short section to make sure you remember a certain fill or groove.

When you’re done, you can add the song to a setlist and start gigging or rehearsing with the Play feature, which automatically scrolls through your chart or lyrics based on the song’s BPM and the length of each section.

- **No account or server library.** Everything stays in this browser on this device.
- **Automatic first draft.** Lyrics, sections, BPM and bar counts are filled in as best as possible; every value stays editable.
- **One chart sheet** (Section · Bars · Notes) plus a lyrics view of the same song.
- **Sheet Music** for writing and printing full drum scores, organising grooves and fills, and adding excerpts to sections or lyric cues.
- **Setlists and gig mode** for reading on stage, plus print, PDF, Markdown and plain-text export.

## Run it yourself

Requires Node.js **22.12+** and npm (Node 24 recommended).

```sh
npm ci
npm run dev
```

Open <http://localhost:3000> and choose **Try the demo**, search for a song, or tap **+** for a blank chart. Local development needs no account, database or paid API key.

| Task                       | Command                      |
| -------------------------- | ---------------------------- |
| Production build and serve | `npm run build && npm start` |
| All checks used by CI      | `npm run check`              |
| Pre-push checks            | `npm run validate:push`      |
| Browser tests              | `npm run test:e2e`           |

Use localhost or HTTPS: browser crypto, clipboard, Workers and storage need a secure context. To reach the dev server from another hostname, add it to `allowedDevOrigins` in `next.config.ts`.

## Install and play offline

Open the HTTPS site and go to **Settings → Backup & storage → Install DrumCharter** for instructions. Use [Add to Home Screen in Safari](https://support.apple.com/en-gb/guide/iphone/iph42ab2f3a7/ios), [Add to Dock on Mac](https://support.apple.com/en-gb/104996) or the [install option in Chrome](https://support.google.com/chrome/answer/9658361).

Open the installed app online and check **Settings → Backup & storage** for “Ready for offline use”. An installed app may have separate storage. If it opens empty, download a library backup from the original browser and import it in the app. **Before a gig, close the app and reopen your setlist in aeroplane mode.** Keep a separate backup as browsers can clear stored data.

Once cached, the local library, manual editing, section detection, export and gig mode work offline, even for songs you have not opened before. Catalogue searches, lyric and BPM lookups, remote artwork and preview audio need a connection. Close all DrumCharter windows and tabs to let a downloaded update take effect.

## Using DrumCharter

### Create a song

- Search from Home (or the Songs library), pick a recording, and DrumCharter loads matching lyrics, detects sections, starts looking up the tempo and opens the chart. A spinner by the BPM shows when timing is still being estimated.
- Tap **+** in the bottom pill for a blank chart, a lyrics-only song or **Quick input**. Quick input is for new songs only: type one section per line (for example `intro 8 kick only`), then place them on the lyrics in the cut page.
- If no lyrics or BPM are found, the chart still opens; add them later from **More**.

### Edit the chart

- **Tap to edit in place.** Tapping a section's name, bar count or notes opens the section sheet on that field. Tapping the dot on the timeline cycles its highlight (Off, Orchid, Amber, Crimson).
- **Relabelling recalculates.** Renaming a section re-numbers and re-labels the sections that depend on it. A toast says what changed and offers **Undo**.
- **Cut page.** The pencil (**Cut sections**) in the bottom pill opens `/charts/:id/cut`. Tap between lyric lines to start a new section, move or remove headings, add lyric-free sections or cues, and copy one section's details to another.
- **Automatic timing.** With automatic lookup on, a new chart uses the estimated main tempo and any sustained section changes as soon as they are available. Timed lyrics let DrumCharter estimate bars and find Intro, Instrumental and Outro gaps. If the tempo services are slow, the app keeps trying for a few minutes; if no tempo turns up, the notice's **Tap tempo** lets you set one. Uncertain counts are marked; **More → Confirm estimated bars** accepts them. Your own counts and deleted gap sections are never overwritten.
- **Section timing.** On Chart or Cut, edit a section and open **Timing**. Type, step or tap a BPM and choose **This section** or **From here**. **Inherit** restores the previous tempo. Below, the ruler shows the section's bars and beats around its first sung line. The downbeat stays put: drag the lyric marker, or tap **−** to move the vocal a beat earlier (a pickup) and **+** to move it a beat later, to say where the vocal comes in: for example **1-bar delay** when a chorus starts a bar before its first lyric, or **2-beat pickup** when the vocal comes in early. **Use auto** goes back to following the lyric. If the change makes this section's own estimated count longer or shorter, the top of the page says so (for example **Chorus 1 · 10 → 11 bars**); a count you set yourself stays as it is. If it would make other estimates out of date, each one appears as an **Also update** switch: turn on the ones you want updated. Choose **Done**, then **Save**. Counts that update on their own flash briefly. If you have already set a manual count, **Use estimate** beside Bars lets that section follow the timing again when an estimate is available.
- **Review timing.** If you set the BPM while lookup is running, your choice wins. **Review timing** offers the alternative above the chart and on Cut. Existing charts with a tempo also ask before applying recording changes. A chart with no tempo yet takes the recording's timing straight away, with **Undo** in the toast. If the recording's beat data is briefly unavailable, the app tries again and still applies it. You can also reach it through **More → Tempo & preview**. A **~** marks less certain suggestions. Choose **Apply** to update the chart in one undoable step or **Keep current** to leave it alone. The accepted tempos and counts work offline. Coverage varies by recording.
- **Audio.** Open the **Audio** cell to tap a tempo, play a preview or start the **Click** (a metronome that runs until you press it again). Choose **Preview & tempo** to change the song tempo or accept a half/double-time suggestion. Edit an individual section in **Timing**.
- **Play.** **▶ Play** in the shelf above the pill runs a silent timer from the BPM, meter and bar counts, and slowly scrolls the chart so the estimated section and its neighbours stay in view. A dot on the timeline spine marks the estimated point. Pause, Resume and Start live in the same shelf. Scroll by hand and the page stops following: **Follow** goes straight back to it, **From …** restarts from the section you scrolled to. Play counts in first, by default the call-in 1 … 2 … 1 2 3 4, or not at all with **None** (**Settings → Click → Count-in**); with the Silent sound the count shows in the shelf and the screen edges flash. Turn on **Click during Play** to keep the click going under the song. A chart without a BPM points you to Set tempo. In the lyrics view the lines you're in stay bright while the rest steps back.
- **Listen.** Tap the cover art in the song header to open the song in your music service: Apple Music by default, or choose another in **Settings → Sheet → Tap to listen on**. Songs found through catalogue search open their exact Apple Music track; otherwise the service's search opens. Press and hold the cover (or **More → Listen on…**) for a sheet with the song's cover, title, artist and album above your services, and tick **Set as default** to switch. **Settings → Sheet → Hold for** chooses which of Apple Music, Spotify, YouTube Music, YouTube, Deezer, Tidal, Amazon Music and SoundCloud the sheet lists and in what order (drag the numbers, or tap one for arrows, as in a setlist; your default stays first). **Drum covers** and **Drum cams** below them search for drum videos of the song; switch either off under **Drum videos**. The song hub's cover works the same way; gig mode leaves the cover alone.
- **Re-detect with edits** in More uses your current cuts, labels and section lyrics to refresh automatic labels and estimated bars. **Rebuild from current lyrics** asks before rebuilding sections from the current whole-song text. It keeps your chosen lyric edition and whole-song edits, and clears local copies, section edits, written cues and music placements. Pins are cleared too, except the first lyric of each new section, which is pinned again. **Unpin all lyrics** in More removes every pin if you don't want them. All of these support Undo.
- **More** holds Undo/Redo, Edit lyrics, Find lyrics, time signature, title and artist, arrangements, Print / Export, Download project and Delete.

### Lyrics

- **Show lyrics / Show chart** in the pill (or a horizontal swipe) switches views. Wide screens also offer **Both**, which lines each section up with its lyrics.
- A song can be lyrics only, chart only, or both. Lyrics-only songs skip section detection.
- **Edit cues** in the lyrics view adds written drum cues between or at the end of lines. Pinned lyric lines appear beside their section in the chart.
- Tapping a section name opens that section's own copy of the lyrics. Editing a copy never changes the main lyrics or other sections.

### Write a groove or fill

1. Open **Menu → Sheet Music → New** to write a score on its own. Inside a chart, tap a section’s notes or open **Lyrics → Edit cues** and choose **Add sheet music**. **From Sheet Music** inserts an independent copy. For a longer score, tap the first and last bars or enter **From** and **To**. Both ends are included. Choose **All bars** for the whole score. Scores of up to four bars have a quick insert action, with **Choose bars** beside multi-bar scores.
2. Choose a time signature and subdivision. If the chart uses an unsupported metre, choose one for the example alone. Tap the enlarged stave to place a hit. Slide to adjust before lifting, or slide off to cancel. You can also choose a count and tap the drums and cymbals you want together. Tap again to remove a hit.
3. Each beat can use 1/4, 1/8, 1/16, triplets or sextuplets; **More rhythms** (`•••`) adds 1/32, quintuplets and septuplets. Compound beats offer 1/8, 1/16, 1/32, duplets and quadruplets. For mixed figures, such as a 16th triplet followed by two 16ths, **Split beat** (beside the stave) divides the beat into eighths. Choose each eighth under the stave and give it its own subdivision: 1/8, 1/16, 1/32, 16th triplets or 32nd sextuplets. The stave beams the whole beat together and numbers only the tuplet. A fast run gets extra space where the notes crowd together. An accent on just the snare under a hi-hat sits below the snare when there’s room. Tap **Split beat** again to join the beat back up.
4. For a quick groove in 4/4, start with **Fill** for eighth-note hi-hats. Choose beats 1 and 3 and tap **Kick** on each. Put **Snare** on 2 and 4. **Repeat beat** copies the selected beat over the next beat of the same duration. At the bar line it replaces the first beat of the next bar, adding a bar if needed. **Undo** reverses the whole step. Add or duplicate as many bars as you need. Swipe the continuous strip above the editor or use the arrow, Home and End keys on a bar. The time signature applies to the selected bar. New bars inherit it. Use the lock to place the same instrument on several counts.
5. **Save** keeps a standalone score. **Insert** saves a separate copy in Sheet Music immediately. Save the surrounding section or cue to place it in the song. Cancelling that section or cue leaves the saved score available. Editing a chart copy adds the variation to Sheet Music. Editing a score in Sheet Music changes that entry alone. If another tab has saved a change or deleted it in the meantime, your edit is saved as a separate copy. Closing an unfinished score asks whether to discard it. When a chart changes in another tab, its old Undo and Redo entries are cleared here so they cannot reverse that change.
6. Tap a score to enlarge it. Tap a numbered bar to edit there, or choose **Edit** to start at the beginning. In gig mode, tapping closes the read-only preview. **Hide this sheet** leaves a small preview button. **More → Hide sheet music** hides all scores across that song’s arrangements, including those buttons. Showing them again restores the individual choices.

In Sheet Music, use a score’s **•••** menu or the bottom row of its preview to move, duplicate or delete it. On smaller screens, the preview shows icons. **Duplicate score** (two overlapping squares) saves an independent copy in the same folder. For example, duplicating “Shuffle” twice gives you “Shuffle copy” and “Shuffle copy 2”.

Use **Move to folder** to file a score under a new or existing folder name. Choose **Unfiled** to take it out. Folders stay even when empty. Select a folder and use **•••** at the end of the folder row to rename or delete it. Deleting a folder moves it and every score inside it to **Recently deleted** together, including scores hidden by search or filters. Use **Undo** straight away or restore the folder later.

Use the folder row and search together, filter by length or time signature, and sort by name, length or latest edit. In **Filters and previews**, slide **Previews** from **Off** through individual bar counts to **All**. Use **−** and **+** to step one bar at a time. Shorter scores show in full. Preview size and length are independent of chart placements.

Open a score in Sheet Music and choose **Print / Export**. Check the numbered pages, choose A4 or Letter, then use **Print / PDF** to print or save a PDF through your browser.

**Delete** moves the score to **Recently deleted**. You can also use **Undo** straight away. Chart and setlist copies stay intact. If you later remove a chart copy whose music is missing from the collection, DrumCharter saves that version back to Sheet Music.

Written cues can contain music alone. They appear in Lyrics and beside pinned lines on the chart. Gig mode allows previews only. Placements do not play, affect song timing or appear in chart and setlist exports. Print the standalone score from Sheet Music.

### Setlists and gigs

- Add songs or particular arrangements to a setlist. Later chart edits appear in the setlist automatically.
- Reorder with the numbered drag handles, or **Setlist options → Reorder running order** for Move up/down buttons.
- **Pin to Home** (in Setlist options, or a setlist's menu on the Setlists page) puts the setlist in a card at the top of Home, with Start set one tap away. **Unpin from Home** takes it off.
- **Start set** (or tap a row) opens gig mode: read-only, with previous/next, swipe between songs and a **Running order** jump list. Each entry remembers its own Chart/Lyrics view, and you can pin one.
- A single song has its own gig mode: **More → Gig mode** (`/charts/:id/play`).
- If a chart in a setlist is deleted, the setlist falls back to the copy saved when the song was added. It never switches to another arrangement.

### Settings

- **Settings** opens on a live sample of your latest song (or a short demo) drawn with your current settings, with quick tiles for text size, click volume and true black below it. Tap part of the sample to jump to the setting that changes it.
- The rest is grouped into short pages: **Sheet**, **Colours**, **Click**, **Gig**, **New songs**, **Home** and **Backup & storage**. **Search settings** in the pill finds any setting and opens its page.
- Tempo changes show inline in the Notes column, including the return to the song tempo after a section-only change (for example a slow opening, then `156 BPM` on the next verse). Changing a vocal entry shows a toast such as **Chorus 1 · 1-bar delay**, with **Undo**.
- **Settings → Sheet → Diagnostics → Timing inspector** adds **Timing inspector** to More on Chart and Lyrics. Compare the raw estimate with the rounded and saved counts, see the timing error, confidence, vocal offsets and each section's first and last lyric timestamps, or expand **Line timings** to see the gap between successive lyrics. The inspector is read-only and off by default.
- **Presets** keep your setup under a name: **Save as preset** and choose which pages it covers (for example Colours and Click but not Home). Tap a preset's dot, or swipe the sample, to switch; **Undo** goes back. **Reset settings** keeps your presets.

### Print and export

**Print / Export** (from Setlist options, a chart's More sheet or an arrangement's menu on the song page) opens a preview. Scroll down for paper (A4/Letter), colour, lyrics, cues, compact spacing and layout (Stand chart, Roadmap, Two columns), then print to PDF or download Markdown or plain text. Leave the browser's print margins at their default; the saved PDF is named after the song or setlist.

## Keep your work

- Songs, charts, sheet music and setlists are saved automatically to **IndexedDB in this browser profile**. Settings and presets are kept in local storage.
- Nothing syncs between devices or browsers. Clearing site data, private browsing or storage eviction can delete the library.
- **Back up** regularly:
  - **Settings → Backup & storage → Back up library** saves everything, with settings and presets optionally included.
  - **More → Download project** saves one song; **Setlist options → Download setlist backup** saves a setlist with its charts.
  - **Settings → Backup & storage → Restore from a backup** restores any of these. Imports merge with what is there; restored presets join your own.
- **Menu → Recently deleted** lets you search for deleted songs, charts, scores and setlists. Select one or more and tap **Restore**. Items stay on this device until restored or permanently removed. **Delete forever** requires confirmation. **Delete local library** also clears Recently deleted.
- A library backup includes your whole Sheet Music collection, folders and Recently deleted. Deleted items stay in Recently deleted on import. Project and setlist backups include only the music in those charts and saved versions. Importing a project or setlist also makes those scores available in Sheet Music. Use a current build to restore or re-save backups, as older builds can discard the new fields.
- Backups are unencrypted JSON and may contain lyrics and personal notes. Backup files are limited to 20 MB on export and import. If a library exceeds the limit, the Home reminder, Settings, the song removal dialog and emergency recovery all offer separate Sheet Music downloads. Keep every part and import each once. If the remaining songs and setlists still exceed the limit, back up those projects individually. You can still download a backup before moving a song, chart or setlist to Recently deleted.
- Lyrics, BPM and preview lookups go through the app's server to the music providers; your charts and notes are never uploaded.

## Documentation

| Document                                      | Read it for                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| [Contributing](CONTRIBUTING.md)               | How to set up, make a change and open a pull request.                    |
| [AGENTS.md](AGENTS.md)                        | The product contract and rules for changing the app (humans and agents). |
| [Architecture](docs/architecture.md)          | Routes, data model, pipelines and code map.                              |
| [Development](docs/development.md)            | Checks, Git hooks, CI and browser tests.                                 |
| [Providers and deployment](docs/providers.md) | Environment variables, provider limits, privacy and hosting constraints. |
| [Structure lab](docs/structure-lab.md)        | Section-detection research CLI and benchmarks.                           |
| [Roadmap](docs/roadmap.md)                    | Known technical gaps and longer-term ideas.                              |

## Licence

DrumCharter is licensed under the [Apache License 2.0](LICENSE).

The drum notation outlines in [`src/components/music-symbols.ts`](src/components/music-symbols.ts) are derived from Leland 0.77 (MuseScore BVBA) and remain under the [SIL Open Font License 1.1](public/music-OFL.txt).
