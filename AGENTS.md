<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# DrumCharter

Account-free drum charting app in the browser: Next.js 16, React 19, strict TypeScript and Zod 4. A client workspace (`WorkspaceProvider`) stores the entire library in IndexedDB; `/api/music` is the only server route (mediating external search, lyrics, preview, BPM and beat lookups).

## Commands

| Command                                                                                | Purpose                                                                    |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `npm run check`                                                                        | Format check, typecheck, ESLint, Vitest and production build (full static) |
| `npm run format:check && npm run lint`                                                 | Fast pre-push check (CI is the backstop; there are no local Git hooks)     |
| `npm test`                                                                             | Vitest unit and integration tests (`src/**/*.test.ts`)                     |
| `npm run test:e2e`                                                                     | Playwright browser suite (`e2e/`)                                          |
| `npm run format`                                                                       | Prettier on source, tests, scripts and config                              |
| `npx --no-install prettier --check README.md AGENTS.md CONTRIBUTING.md 'docs/**/*.md'` | Check Markdown formatting                                                  |

More detail (CI shards, offline PWA checks, live provider tests): [docs/development.md](docs/development.md).

## Global rules

- **Schema v1 stays backwards-compatible.** IndexedDB and backup files stay at `schemaVersion: 1`. Every new field on `Song`, `Chart`, `Section`, `ChartVersion`, `Setlist`, `Library` or `Preferences` must be optional. Existing v1 backups must keep opening intact, and saved `ChartVersion` snapshots are immutable.
- **YAGNI, DRY and prefer deletion.** Add a field or control only when the current surface cannot express it. Keep one code path and one renderer per concept (`ChartTimeline`, `SectionEditSheet`, `PillDock`, `PillSheet`, `buildRenderDocument`). When replacing a flow, delete the old components, routes and CSS rather than keeping parallel implementations.
- **One visual language.** Flat editorial UI on `#08080c`. Read the [design guide](docs/design.md) before designing or changing a screen. Reuse primitives from `src/components/ui.tsx`, `src/components/pill-dock.tsx` and tokens in `src/app/chrome.css`. Exports never use CSS: `src/lib/print/` lays out every page, and the preview and PDF draw the same pages.
- **Tests check behaviour and invariants, not pixel-peeping.** Use Vitest for logic/data and Playwright for user flows. Never assert CSS styling, colours or exact pixel positions/sizes; structural geometry invariants are allowed where layout is the behaviour (e.g. score engraving symbols must not overlap, and print pagination stays within page bounds).
- **Privacy and content.** Never add accounts, analytics or logging that records chart notes, lyrics or secrets. Never commit `.env*`, real lyrics, personal charts, backups or `.structure-lab/`. Test fixtures must use original or public-domain text.
- **UK English and doc discipline.** Write user-facing copy and docs in UK English. Update docs only when changing a cross-cutting invariant, architectural boundary, command or non-obvious gotcha — do **not** append routine feature details, internal helper names or design-round labels to `AGENTS.md`.
- **Share verification work.** During review, give each agent a distinct question and the checks already run on that revision. Use [focused checks](docs/development.md#working-on-a-shared-machine) between edits. Coordinate one production build per app revision and one local browser run at a time on a busy host. Leave full pre-push verification to the agent preparing the PR.
- **Finish cleanly.** Run the checks that fit the change before pushing (`npm run format:check && npm run lint` at minimum, or `npm run check` / `npm run test:e2e` for code and UI changes — CI is the backstop) and mention what passed. For UI work, run `e2e/ui-audit.ts` with `e2e/messy-library.ts` during implementation rather than leaving mechanical faults for review; for tempo maths or persistence/linked-data changes, run a seeded fuzz check before review ([docs/development.md](docs/development.md#checking-layout-and-motion)). Commit, push or open a pull request only when asked (or when the user's own agent instructions say to); PRs target `main`.
- **Respond in your own voice.** There is no rigid response template here — reply in whatever structure, tone and level of detail fits your own style and the conversation.

## Area guides (read before editing)

Keep this file small. Read the relevant area guide before modifying that part of the app:

| Area                                                      | Guide                                                                      | Key files                                                                                           |
| --------------------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Overview, routes & data model                             | [docs/architecture.md](docs/architecture.md)                               | `src/components/app.tsx`, `src/lib/model-core.ts`                                                   |
| Chrome, `PillDock`, `PillSheet`, keyboards, `CoverWash`   | [docs/areas/chrome-and-sheets.md](docs/areas/chrome-and-sheets.md)         | `pill-dock.tsx`, `ui.tsx`, `use-visual-viewport.ts`, `chrome.css`                                   |
| Chart sheet, Cut page, lyrics, pins & written cues        | [docs/areas/chart-and-lyrics.md](docs/areas/chart-and-lyrics.md)           | `chart-sheet.tsx`, `chart-timeline.tsx`, `section-edit-sheet.tsx`, `cut-page.tsx`, `lyric-links.ts` |
| Auto BPM, bar detection, vocal entry, audio & Play/follow | [docs/areas/timing-and-playback.md](docs/areas/timing-and-playback.md)     | `bar-detection.ts`, `section-tempo.ts`, `timing-review.ts`, `play-follow.ts`, `sheet-audio.tsx`     |
| Sheet Music, `DrumEditor`, `BeatPad` & engraving          | [docs/areas/sheet-music.md](docs/areas/sheet-music.md)                     | `drums.ts`, `drum-notation.ts`, `drum-editor.tsx`, `drum-stave.tsx`, `sheet-music*.tsx`             |
| Setlists, gig mode & print/PDF/Markdown export            | [docs/areas/setlists-gig-export.md](docs/areas/setlists-gig-export.md)     | `setlists.ts`, `setlist-detail.tsx`, `gig.tsx`, `export-page.tsx`, `export.ts`, `render.ts`         |
| Home, Songs, Song hub, Listen on & Settings               | [docs/areas/home-library-settings.md](docs/areas/home-library-settings.md) | `home.tsx`, `songs.tsx`, `song-hub.tsx`, `listen-on.tsx`, `settings*.tsx`, `preferences.ts`         |
| IndexedDB, backups, Recently deleted & offline PWA        | [docs/areas/storage-and-pwa.md](docs/areas/storage-and-pwa.md)             | `storage.ts`, `backup.ts`, `recently-deleted.ts`, `scripts/service-worker.js`, `next.config.ts`     |
| `/api/music` providers, rate limiting & deployment        | [docs/providers.md](docs/providers.md)                                     | `src/app/api/music/route.ts`, `src/lib/server/music.ts`, `src/lib/server/rate-limit.ts`             |
| Section-detection research CLI & benchmarks               | [docs/structure-lab.md](docs/structure-lab.md)                             | `src/lib/sectioning.ts`, `scripts/structure-lab.ts`, `data/structure-lab/`                          |
