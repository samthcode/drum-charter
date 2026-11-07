# DrumCharter

An account-free drum-chart editor: find a recording, turn lyrics into a song roadmap, add counts and performance notes, and assemble charts into setlists.

The core workflow is implemented: song search, local lyric analysis and slicing, chart variants, saved versions, setlists, and print/text exports. Automatic sectioning uses editable heuristics. The structure lab includes a small source-annotated lyric benchmark; recording-verified accuracy across representative repertoire remains unestablished.

## Run locally

Requires Node.js **22.12+** and npm. Node 24 is recommended.

```sh
npm ci
npm run dev
```

Open **http://localhost:3000**. Choose **Explore an original demo**, **New chart**, or search for a recording. No account, database service, or paid API key is needed for local development.

For an optimized local build:

```sh
npm run build
npm start
```

Use localhost or HTTPS for browser crypto, clipboard, Workers, and storage. Development access through another trusted hostname needs an explicit `allowedDevOrigins` entry in `next.config.ts`.

## Chart a song

1. Search Apple’s catalog (or choose MusicBrainz), confirm the recording, and review matching LRCLIB lyrics. You can also paste permitted lyrics or start without them.
2. Review the initial section analysis in **Slice lyrics**. Edit cuts, types, counts, and notes directly, with shared chart undo/redo. Use **Slice original lyrics** for a separate cut draft, or duplicate the chart to try another arrangement.
3. Refine counts, tempo, meter, lyric cues, and performance notes in Arrange/Edit. **Tap BPM** measures your tapping while an optional Deezer preview helps you listen.
4. Open **Customize chart look** in the editor or Preview & export. Tune a live example section, choose a starter look, resize counts/cues/notes, and hide details you do not need. Save named presets or choose **Use for new charts** to remember a default. Copy/download Markdown or plain text, or choose **Print / Save as PDF**. Individual charts support A4/Letter; combined setlists use A4. Choose no additional browser print margins to retain the document’s 14 mm gutters.
5. Save immutable chart versions and pin them in a setlist. Updating a prepared setlist to a newer chart version is explicit.

## Keep your work

Charts, setlists, appearance defaults, and saved look presets save in **IndexedDB in this browser profile on this device**. Clearing site data, storage eviction, private browsing, or device loss can remove them. Use **Back up library** or **Download project**, and restore through **Import project or library backup**. Backups are unencrypted JSON containing editable data, potentially including lyrics and personal notes; imports accept up to **20 MB per file**.

Local saving is separate from backup. Other devices and browser profiles do not share the library. Storage failures and conflicting tabs preserve the current tab’s work for recovery download. Deletion has confirmation and a backup option, but no trash or deletion undo. Versions pinned by setlists survive deletion of their source song/chart.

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
- [Roadmap](docs/roadmap.md): all original TODO items, known gaps, and retained future ideas.
- [Providers and deployment](docs/providers.md): configuration, network/privacy boundaries, and deployment constraints. Read before public deployment.
- [Historical archive](docs/archive/README.md): superseded plans, redesign notes, research, and screenshots.

For section-detection research and iterative human/model review, see the [structure lab](docs/structure-lab.md). Start with `npm run structure:lab -- seed` and `npm run structure:lab -- cycle`.
