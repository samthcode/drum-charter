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

Requires Node.js **22.12+** and npm (Node 24 recommended). Local development needs no account, database or API key.

```sh
npm ci
npm run dev
```

Open <http://localhost:3000> and choose **Try the demo**, search for a song, or tap **+** for a blank chart. Use `localhost` or HTTPS so browser storage, clipboard and Workers work properly (add other hostnames to `allowedDevOrigins` in `next.config.ts`).

| Task                                         | Command                                |
| -------------------------------------------- | -------------------------------------- |
| Production build and serve                   | `npm run build && npm start`           |
| Formatting, typecheck, lint, tests and build | `npm run check`                        |
| Fast formatting and lint check               | `npm run format:check && npm run lint` |
| Playwright browser tests                     | `npm run test:e2e`                     |

## Highlights

- **Charts & lyrics:** Tap any section in place to edit its role, bars, notes or timing, restructure cuts against lyrics on the Cut page, pin lyric lines to sections, or add written cues directly on the lyrics view.
- **Timing & rehearsal:** Automatic BPM lookup, bar-count estimation, section tempo/vocal-entry editing, built-in Click, tap tempo, and **Play** auto-scroll with a live timeline playhead.
- **Sheet Music:** Write multi-bar drum scores with simple, compound, tuplet and split-beat rhythms, organise them in folders, attach excerpts to sections or cues, or print standalone A4/Letter pages.
- **Setlists & gig mode:** Build running orders with immutable fallback snapshots, read charts or lyrics in read-only gig mode (with foot-pedal and swipe support), and pin preferred views per song.
- **Print & export:** Print or save PDFs (Stand chart, Roadmap, Two columns) or export Markdown and plain text for any chart or setlist.
- **Customisable setup:** Save named Settings presets, open songs in your preferred streaming service via the cover art, and recover deleted items from **Recently deleted**.

## Offline use & backups

- **Installable PWA:** Install DrumCharter from HTTPS (**Settings → Backup & storage → Install DrumCharter**). Once cached, your library, editing, section detection, export and gig mode work offline; search, lyrics, BPM lookups and remote artwork need a connection. Before a gig, reopen your setlist in aeroplane mode to confirm it is cached.
- **Local storage only:** Songs, charts, sheet music and setlists live in IndexedDB in this browser profile, and settings live in local storage. Nothing syncs between devices or uploads your chart notes. Audio files you add stay in this browser too and are not part of backups. Your browser contacts YouTube when you show a video or return to Chart or Cut with that video left open.
- **Back up regularly:** Export full library, single-project or setlist JSON backups from **Settings → Backup & storage** (or **More** / **Setlist options**) and restore/merge them on any device. Backups are unencrypted JSON capped at 20 MB per file (large Sheet Music collections can be exported in split parts).

## Documentation

| Document                                      | Read it for                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------ |
| [AGENTS.md](AGENTS.md)                        | Agent entry point: commands, global rules and links to area guides.      |
| [Architecture](docs/architecture.md)          | Application boundary, routes, core records, area guides and code map.    |
| [Development](docs/development.md)            | Commands, offline checks, CI and browser tests.                          |
| [Providers and deployment](docs/providers.md) | Environment variables, provider limits, privacy and hosting constraints. |
| [Structure lab](docs/structure-lab.md)        | Section-detection research CLI and benchmarks.                           |
| [Roadmap](docs/roadmap.md)                    | Known technical gaps and longer-term ideas.                              |
| [Contributing](CONTRIBUTING.md)               | How to set up, make a change and open a pull request.                    |

## Licence

DrumCharter is licensed under the [Apache License 2.0](LICENSE).

The drum notation outlines in [`src/components/music-symbols.ts`](src/components/music-symbols.ts) are derived from Leland 0.77 (MuseScore BVBA) and remain under the [SIL Open Font License 1.1](public/music-OFL.txt).
