# DrumCharter

An account-free drum-chart editor: find a recording, turn lyrics into a song roadmap, add counts and performance notes, and assemble charts into setlists.

The core workflow includes song search, local lyric analysis, one chart sheet, lyrics-only songs, arrangements, live setlists, gig navigation, and print/PDF and text exports for a setlist or a single song. Automatic sectioning uses editable heuristics. The structure lab includes a small source-annotated lyric benchmark; recording-verified accuracy across representative repertoire remains unestablished.

## Run locally

Requires Node.js **22.12+** and npm. Node 24 is recommended.

```sh
npm ci
npm run dev
```

Open **http://localhost:3000**. Choose **Try the demo**, start a blank chart, or search for a recording. No account, database service, or paid API key is needed for local development.

For an optimized local build:

```sh
npm run build
npm start
```

Use localhost or HTTPS for browser crypto, clipboard, Workers, and storage. Development access through another trusted hostname needs an explicit `allowedDevOrigins` entry in `next.config.ts`.

## Chart a song

1. Search from Home, pick a saved song or recording, or start a chart with **New chart** in the bottom pill.
2. New chart offers song search or a named blank chart with an optional artist. Catalog recordings automatically load the closest-duration lyric edition and run the existing local section detector before opening. Choose different lyrics opens an editable title/artist search. Previews and song pages hide timecodes while source timing stays in backups for detection. More → Revert to original restores the imported lyrics and structure; lyrics-only songs still skip automatic detection.
3. Use the pencil to edit the single **Section | Bars | Notes** chart sheet. Each row becomes one subtle pill: edit its type, count or note, and tap its timeline marker to cycle the highlight. Select a row with its end-cap control to add a section above or below. Counts suggest 8, 16 and 32, and also accept free-form expressions. **Re-detect**, **Revert to detected** and **Undo / Redo** live in More, alongside arrangements and time signature. Chart, Lyrics and Both switch from the bottom pill. The **Audio** cell shows the tempo and opens the preview and tap-tempo ribbon, which plays the count-in.
4. Create a setlist and add songs or specific arrangements. Later chart and lyric edits flow through automatically. Drag the handles to reorder, or choose **Reorder** for Move up/down controls. Entry options hold transition notes and an **Edit arrangement** link.
5. Tap a row or **Start set** for gig mode. Swipe horizontally or use previous/next to move between songs. The **View** control transforms the single dock into Chart / Lyrics; it is disabled when the other view is unavailable. View preference carries across songs when supported.
6. From the setlist options (or a chart's **More** sheet, or an arrangement's menu on the song hub), choose **Print / Export** for print/PDF, Markdown or plain text. Scroll the export page to move from the preview to the layout and settings. Printing uses the latest chosen working arrangements, with saved copies as a fallback for deleted charts. The page sets its own 14 mm margins (Safari, which adds its own, uses those instead), so leave the browser's print margins at their default. Saved PDFs are named after the song and artist, or the setlist.

## Keep your work

Charts, setlists and chart content stay in **IndexedDB in this browser profile on this device**. Settings & Preferences stay in local storage on this device and can be included in a library backup. Clearing site data, storage eviction, private browsing, or device loss can remove them. Use **Back up library** or **Download project**, and restore through **Import project or library backup**. Backups are unencrypted JSON containing editable data, potentially including lyrics and personal notes; imports accept up to **20 MB per file**.

Local saving is separate from backup. Other devices and browser profiles do not share the library. Storage failures and conflicting tabs preserve the current tab’s work for recovery download. Deletion has confirmation and a backup option, but no trash or deletion undo. Saved copies referenced by setlists survive deletion of their source song/chart. Setlist entries retain their chosen arrangement; deleting it falls back to its saved copy rather than another arrangement. Older version-only v1 backups still open.

The backend mediates provider lookups; personal chart content stays local. Discovery and previews need network access. Generated PDF/Markdown/text files and audio are not stored in the library.

## Development

`npm ci` enables the repository's pre-push hook. Every normal `git push` checks source formatting and ESLint before sending changes.

```sh
npm run validate:push  # formatting and lint checks used by the pre-push hook
npm run check          # typecheck, lint, unit/integration tests, production build
npm run format:check
npm run test:e2e       # browser tests; starts the application automatically
```

See [development and validation](docs/development.md) for browser setup, production-build tests, optional live-provider checks, and coverage limits.

## Documentation

- [Architecture and workflow](docs/architecture.md): current behavior, data model, and code map.
- [Roadmap](docs/roadmap.md): known gaps and retained future ideas.
- [Providers and deployment](docs/providers.md): configuration, network/privacy boundaries, and deployment constraints. Read before public deployment.

For section-detection research and iterative human/model review, see the [structure lab](docs/structure-lab.md). Start with `npm run structure:lab -- seed` and `npm run structure:lab -- cycle`.
