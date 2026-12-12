# DrumCharter

Account-free drum charts in the browser. Find a recording, turn its lyrics into a section roadmap with bar counts and notes, then play it from a setlist.

- **No account or server library.** Everything stays in this browser on this device.
- **Automatic first draft.** Lyrics, sections, BPM and bar counts are filled in where the providers allow; every value stays editable.
- **One chart sheet** (Section · Bars · Notes) plus a lyrics view of the same song.
- **Setlists and gig mode** for reading on stage, plus print, PDF, Markdown and plain-text export.

## Quick start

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

- Search from Home (or the Songs library), pick a recording, and DrumCharter loads matching lyrics, detects sections, looks up the BPM and estimates bar counts before opening the chart.
- Tap **+** in the bottom pill for a blank chart, a lyrics-only song or **Quick input**. Quick input is for new songs only: type one section per line (for example `intro 8 kick only`), then place them on the lyrics in the cut page.
- If no lyrics or BPM are found, the chart still opens; add them later from **More**.

### Edit the chart

- **Tap to edit in place.** Tapping a section's name, bar count or notes opens the section sheet on that field. Tapping the dot on the timeline cycles its highlight (Off, Orchid, Amber, Crimson).
- **Relabelling recalculates.** Renaming a section re-numbers and re-labels the sections that depend on it. A toast says what changed and offers **Undo**.
- **Cut page.** The pencil (**Cut sections**) in the bottom pill opens `/charts/:id/cut`. Tap between lyric lines to start a new section, move or remove headings, add lyric-free sections or cues, and copy one section's details to another.
- **Automatic timing.** When the lyrics have timestamps and the song has a BPM, bar counts are estimated and Intro, Instrumental and Outro gaps are added. Uncertain counts are marked; **More → Confirm estimated bars** accepts them. Your own counts and deleted gap sections are never overwritten.
- **Audio.** The **Audio** cell shows the BPM. Open it to tap a tempo, play a preview, start the **Click** (a metronome that runs until you press it again) or accept a half/double-time suggestion.
- **Play.** **▶ Play** in the shelf above the pill runs a silent timer from the BPM, meter and bar counts, and slowly scrolls the chart so the estimated section and its neighbours stay in view. A dot on the timeline spine marks the estimated point. Pause, Resume and Start live in the same shelf. Scroll by hand and the page stops following: **Follow** goes straight back to it, **From …** restarts from the section you scrolled to. Play counts in first, by default the call-in 1 … 2 … 1 2 3 4, or not at all with **None** (**Settings → Click → Count-in**); with the Silent sound the count shows in the shelf and the screen edges flash. Turn on **Click during Play** to keep the click going under the song. A chart without a BPM points you to Set tempo. In the lyrics view the lines you're in stay bright while the rest steps back.
- **Listen.** Tap the cover art in the song header to open the song in your music service: Apple Music by default, or choose another in **Settings → Sheet → Listen on**. Songs found through catalogue search open their exact Apple Music track; otherwise the service's search opens. Press and hold the cover (or **More → Listen on…**) to choose from Spotify, YouTube Music, YouTube, Deezer, Tidal, Amazon Music or SoundCloud, and tick **Set as default** to switch. The song hub's cover works the same way; gig mode leaves the cover alone.
- **More** holds Undo/Redo, Edit lyrics, Find lyrics, Re-detect from lyrics, time signature, title and artist, arrangements, Print / Export, Download project and Delete.

### Lyrics

- **Show lyrics / Show chart** in the pill (or a horizontal swipe) switches views. Wide screens also offer **Both**, which lines each section up with its lyrics.
- A song can be lyrics only, chart only, or both. Lyrics-only songs skip section detection.
- **Edit cues** in the lyrics view adds written drum cues between or at the end of lines. Pinned lyric lines appear beside their section in the chart.
- Tapping a section name opens that section's own copy of the lyrics. Editing a copy never changes the main lyrics or other sections.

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
- **Presets** keep your setup under a name: **Save as preset** and choose which pages it covers (for example Colours and Click but not Home). Tap a preset's dot, or swipe the sample, to switch; **Undo** goes back. **Reset settings** keeps your presets.

### Print and export

**Print / Export** (from Setlist options, a chart's More sheet or an arrangement's menu on the song page) opens a preview. Scroll down for paper (A4/Letter), colour, lyrics, cues, compact spacing and layout (Stand chart, Roadmap, Two columns), then print to PDF or download Markdown or plain text. Leave the browser's print margins at their default; the saved PDF is named after the song or setlist.

## Keep your work

- Songs, charts and setlists are saved automatically to **IndexedDB in this browser profile**. Settings and presets are kept in local storage.
- Nothing syncs between devices or browsers. Clearing site data, private browsing or storage eviction can delete the library.
- **Back up** regularly:
  - **Settings → Backup & storage → Back up library** saves everything, with settings and presets optionally included.
  - **More → Download project** saves one song; **Setlist options → Download setlist backup** saves a setlist with its charts.
  - **Settings → Backup & storage → Restore from a backup** restores any of these. Imports merge with what is there; restored presets join your own.
- Backups are unencrypted JSON and may contain lyrics and personal notes. Imports are limited to 20 MB per file. There is no undo or trash for deletion, so you're offered a backup before anything is deleted.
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
