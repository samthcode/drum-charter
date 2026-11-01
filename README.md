# DrumCharter

An account-free drum-chart studio: find a recording, turn lyrics into a song roadmap, mark counts and changes, and put the whole set together.

**Working MVP foundation.** The application runs locally, has a production build, and includes automated domain, provider-contract, browser, PDF, and accessibility checks. Automatic sectioning is an initial heuristic—not a measured accuracy claim. See [implementation status](docs/implementation-status.md) for the precise scope and remaining work, and the [project plan](docs/planning/README.md) for the longer-term design.

## Run it

Requires Node.js **22.12+** (Node 24 recommended) and npm.

```sh
npm ci
npm run dev
```

Open **http://localhost:3000**. Choose **Explore an original demo** for an entirely original sample song, or **New chart** to start with your own material. No account, database service, or paid API key is needed for local development. Local development identifies provider requests as a DrumCharter development client; configure a real contact before deployment.

For an optimized local build:

```sh
npm run build
npm start
```

Use localhost or HTTPS: browser crypto, clipboard, Workers, and storage support depend on a suitable browser/security context. Development access is allowed for localhost/127.0.0.1; explicitly configure `allowedDevOrigins` in `next.config.ts` if developing through a different trusted hostname.

## What you can do

- Search with **Apple song search by default**, with **MusicBrainz** available as an optional alternative; review the recording, album artwork (when Apple provides it), and optional audio preview before charting. Existing saved songs/charts keep their original provider references.
- Find matching **LRCLIB** lyrics automatically during recording confirmation. Review the candidate and acknowledge permission before entering the chart; matching lyrics are already sectioned for review and editing. Choose a different candidate, continue without lyrics, or paste your own if needed. Free API access is distinct from rights in the text.
- Run local **automatic sectioning** from headings and exact/approximate recurring passages. Review likely verses, pre-choruses, choruses, and bridge candidates; confirm or dismiss instrumental intro/outro placeholders.
- **Slice lyrics in a continuous, compact workspace** with a desktop song outline and mobile jump list. Algorithmic analysis initializes new lyrics; edits to cuts, section types, bars, meter, BPM, and notes then save directly to the chart with shared undo/redo. The permanent **Slice lyrics** tab does not auto-scroll on opening. Unassigned sections receive automatic naming-only suggestions: accept one with **Use type**, or use **Apply all type suggestions** for one undoable batch without changing cuts, chosen types, or custom titles. **Duplicate chart** preserves the current work as a sibling variant under the same song. **Revert to analysis** restores the saved original analysis as an undoable edit; older charts can explicitly create a baseline without replacing their work.
- **Slice original lyrics** opens a separate, locally saved draft with dotted cut lines, keyboard/touch controls, and its own cut undo/redo. Choose **Create new chart variant**, **Replace current sections** (undoable), or **Discard draft**. Replacement replaces section types, counts, and notes; closing the dialog keeps the draft without changing the chart. Existing pending proposals remain resumable drafts. See [slicing workflow and verification](docs/redesign/slice-lyrics.md).
- Section titles are generated from type and occurrence order and update as the arrangement changes; optionally give any section a custom title. **Re-Intro** is available alongside Intro in the section-type menus; it has its own occurrence numbering and is recognized from `[Re-intro]`, `[Re intro]`, or `[Reintro]` source headings. Older custom titles and saved versions remain intact; standard legacy titles become automatic when the arrangement is edited.
- Edit independent section occurrences, bar counts, BPM/beat units, time signatures, pickups, per-bar changes, lyric cues, and notes. New charts start in 4/4 as an editable assumption; change it or clear it when the meter is unknown. Other unknown musical information stays unknown. Section names and counts are prominent in the arrangement, editor, and chart; duplicate, move, and remove controls sit near the selected section heading. The compact editor header keeps playback and save/export actions visible; chart-wide tempo, beat unit, meter, and performance notes are available directly in the header. Select the chart variant name or pencil to rename it; Enter saves and Escape cancels. **Song details** edits recording metadata, and **More chart actions** contains **Duplicate chart**, **Download project**, **Delete chart**, and the source-recording link when available. The arrangement inspector expands beneath the selected row; **Live preview** can remain docked beside it on desktop. Tap lyric-line buttons to choose exactly what appears in the sheet. Section BPM/meter overrides and within-section changes are expandable rather than permanently occupying space.
- Choose **Tap BPM** to open a compact tapping dialog with the song preview. Click/tap **Tap the beat** or press Space while it is focused; after four taps an estimate appears, and 8–16 beats can make it steadier. The detector averages up to 16 intervals, smooths updates, and displays whole BPM without flickering at rounding boundaries. Use Reset when changing tempo; a gap longer than three seconds starts a fresh measurement on the next tap. Optionally change the beat unit, then **Apply to chart** to update the default tempo in one undoable edit. Section overrides, saved versions, and pinned setlists are unchanged. Playback is user-initiated and uses the shared player. This measures your tapping, not audio; manual BPM entry remains available.
- Enter **New section bars** before adding a section, edit counts directly in the roadmap or slicing headers, and supply optional **First section bars / Second section bars** when splitting lyrics. Lyric-free additions also accept a count before creation. Blank means unknown; no counts are inferred from lyric lengths. Review shows entered bars and unknown counts, undo/redo retains counts, and moving a boundary clears affected counts while keeping their old values in notes for review.
- Customize title/section emphasis, lyrics/cue modes, note visibility, density, type size, and A4/Letter print layout.
- Copy/download **Markdown** or **plain text**; use **Print / Save as PDF** for PDFs. Printed pages retain a **14 mm internal gutter**, including continuation pages and setlist transitions. Choose **None/zero** additional browser margins to match the preview. Clipboard denial has a selectable-text fallback.
- Save immutable chart versions, assemble/reorder **setlists**, add transition notes, explicitly upgrade pinned versions, and export the combined set. Filter saved setlists, back up the library, or download an individual setlist project before confirmed deletion. Deleting a setlist leaves its songs, charts, and saved versions intact. Setlists currently print on A4.
- Delete a chart from its editor menu or **Delete chart** beside its Library variant. **Remove song** in the Library removes a song and all its chart variants. Both actions require confirmation and offer a backup first; there is no deletion undo or trash, so restore a backup if needed. Deleting one chart keeps its song and sibling variants. Saved versions pinned by setlists are retained with their recording metadata, so prepared setlists and their exports continue working even after the source song/chart is removed.
- Save songs, variants, drafts, versions, review state, and setlists in **IndexedDB on this device**. Download/import editable project or full-library JSON backups, including pinned-version dependencies.
- Play **30-second Deezer previews beside the song title**. A suitable original studio recording is matched automatically; the three-dot chooser lets you correct it, and explicit choices are remembered locally. Matching strips featured-credit clutter for lookup only, ranks artist/album/duration, and excludes covers/remixes/karaoke/instrumental or other alternate performances unless explicitly requested. One shared player provides play/pause and seeking; matching/selection never autoplays. Only stable selection metadata is saved—not audio or expiring CDN URLs.
- Use the compact light, dark, or system workspace, keyboard/touch controls, mobile bottom navigation, and clearly labeled external sheet-music searches. A representative 16-section roadmap fits at 1440×900 without page scrolling; detailed editing opens on demand. Dialog actions remain accessible as longer content scrolls. See [redesign evidence and workflow notes](docs/redesign/README.md).

## Accounts and storage

There is **no signup, login, cloud chart database, or anonymous server-side library**. The backend only mediates bounded music-provider requests. Personal chart notes/projects are not uploaded. Song/lyrics/preview lookups send the relevant title/artist/recording ID to providers; host/provider access logs can still contain those queries. Apple artwork, when available, is loaded directly from Apple’s image CDN, which can see the image request.

Browser storage belongs to one origin and browser profile. Another device/browser will not have your charts. Clearing site data, storage eviction, private browsing, or device loss can remove them. Local saving is not a backup or encryption from others using the same browser profile.

Use **Back up library**, **Download project**, and **Import project or library backup** regularly. Backups are unencrypted JSON and can contain lyrics/personal notes. Import validates format/reference integrity; identical records are deduplicated and conflicting IDs become copies. The current restore limit is **20 MB per file**; prefer individual project files for large libraries. Keep backups until restoration is verified.

Only editable source/configuration is persisted. PDFs, Markdown, plain text, HTML, and the intermediate render model are generated on demand, not stored by the application. Saved versions/setlists keep data snapshots so later draft/provider changes cannot rewrite a prepared chart. Keep downloaded PDFs when a fixed visual archive matters; future browser/fonts/renderers may paginate differently.

## Music provider configuration

Copy `.env.example` to `.env.local` if needed. These are server-side variables; never prefix secret keys with `NEXT_PUBLIC_`.

| Variable                  | Purpose                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DRUMCHARTER_CONTACT`     | Your actual homepage/project URL or contact email. Required for production provider access. Requests use `User-Agent: DrumCharter/0.1.0 (<contact>)`, including LRCLIB requests.     |
| `DEEZER_PREVIEWS_ENABLED` | Set `true` only after reviewing Deezer application/use/branding requirements. Production defaults to disabled. Local development enables previews unless this is explicitly `false`. |
| `NEXT_TELEMETRY_DISABLED` | Set `1` to disable Next.js framework development/build telemetry if desired. The app has no analytics integration.                                                                   |

**Before public deployment:** review the [provider research](docs/planning/proposals/api-feasibility.md). MusicBrainz's hosted API has commercial-use terms separate from its core data license. Deezer's published default API terms are noncommercial; do not treat public preview URLs as unrestricted commercial permission. LRCLIB is free and requires client identification, but its software/API access does not establish blanket lyric reproduction/export rights. External score links are searches/resources, not verified free matches or permission to mirror scores.

Provider calls use fixed upstream origins, bounded queries/body sizes/timeouts, request identification, metadata-only caching/deduplication, and throttling. `429`/`Retry-After` produces actionable UI errors. Manual editing remains available when providers are down.

### Deployment boundary

Start with **one persistent Node process/instance**, behind HTTPS and a trusted reverse proxy that overwrites forwarding headers. Provider-wide throttling and caches are process-local. **Do not scale to multiple processes, replicas, or independent serverless functions without shared quota coordination or a provider gateway.** There is no authentication protecting public provider endpoints: deploy host-level abuse controls and observe provider terms/quotas. Do not log chart content or lyric response bodies. Account-free does not mean fully offline; discovery and previews need network access.

## Development and validation

```sh
npm run typecheck       # strict TypeScript
npm run lint           # ESLint / React / Next rules
npm test               # Vitest: domain, storage, renderers, provider contracts
npm run build          # production build
npm run check          # all four above
npm run format:check
```

For browser tests:

```sh
npx playwright install chromium  # unnecessary if a suitable local Chrome is detected
npm run test:e2e                 # starts/stops a dev server automatically

# Test the optimized build instead (POSIX shell):
npm run build
PLAYWRIGHT_PORT=3101 PLAYWRIGHT_PRODUCTION=1 npm run test:e2e

# Optional live service smoke check; retrieves metadata/lyrics/preview URL, not audio:
DRUMCHARTER_LIVE_TESTS=1 npm run test:e2e -- --grep 'live provider'
```

Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to use another installed Chromium/Chrome binary. `PLAYWRIGHT_PORT` defaults to 3000; the production example uses 3101 so it can run alongside a development server. The suite covers Worker inference, manual cuts/naming, local reload, backup restoration into a fresh profile, pinned setlist stability, provider outages, clipboard/storage failures, stale tabs, mobile layouts, A4/Letter PDF generation, and automated WCAG A/AA checks in light/dark. PDF.js-based checks inspect text geometry on every page of long charts and setlists with browser margins forced to zero, rather than checking only that a PDF file exists. The network-dependent smoke test is skipped by default. A full musician-reviewed inference benchmark and manual screen-reader/cross-browser review are still required; synthetic tests are not a real-world accuracy estimate.

## Code map

```text
src/app/                     Next.js shell, catch-all workspace route, provider API
src/components/              library, search, editor, slicing, export, setlists, settings
src/lib/model.ts             versioned schemas and document types
src/lib/sectioning.ts         parser, recurrence heuristics, naming-only inference, cuts
src/lib/lines.ts              stable lyric/cue identities through text edits
src/lib/storage.ts            IndexedDB transactions, revisions, backup/import remapping
src/lib/render.ts             canonical render document + Markdown/plain serializers
src/lib/server/music.ts       server-only provider adapters and quota/cache controls
src/workers/                 bounded local sectioning Worker
src/**/*.test.ts             deterministic unit/integration tests
e2e/                         browser, accessibility, PDF, and optional live checks
docs/                        plan and implementation status
```

There is no audio transcription, full-song streaming, notation engraving, generated-file store, paid-service integration, or automatic cloud sync.
