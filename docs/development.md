# Development

Installation and startup are in the [README](../README.md#quick-start). Product rules are in [AGENTS.md](../AGENTS.md); read the relevant guide in `node_modules/next/dist/docs/` before changing framework code, because this Next.js version differs from older releases.

## Commands

| Command                 | What it does                                                               |
| ----------------------- | -------------------------------------------------------------------------- |
| `npm run dev`           | Development server on port 3000 (listens on all interfaces).               |
| `npm run typecheck`     | Strict TypeScript.                                                         |
| `npm run lint`          | ESLint with React and Next rules.                                          |
| `npm test`              | Vitest unit and integration tests (`src/**/*.test.ts`).                    |
| `npm run build`         | Production build.                                                          |
| `npm run check`         | `typecheck`, `lint`, `test` and `build` in turn.                           |
| `npm run format`        | Prettier on source, tests, scripts and configuration.                      |
| `npm run format:check`  | The same files, check only.                                                |
| `npm run validate:push` | `format:check` then `lint` (what the pre-push hook runs).                  |
| `npm run test:e2e`      | Playwright browser tests; starts and stops the app itself.                 |
| `npm run structure:lab` | Section-detection research CLI; see the [structure lab](structure-lab.md). |

Markdown is not covered by `npm run format`. Check documentation edits explicitly:

```sh
npx --no-install prettier --check README.md AGENTS.md CONTRIBUTING.md 'docs/**/*.md'
git diff --check
```

## Offline checks

Run `npm run build` then `PLAYWRIGHT_PRODUCTION=1 npm run test:e2e -- e2e/pwa.spec.ts`. Deploy the generated `public/sw.js` alongside the same Next build. Development does not register a worker. Use a separate port or browser profile if you have already tested a production worker locally.

To reproduce the Vercel chunk layout locally, build with a temporary Next adapter and repeat the same offline tests. This catches a worker that assumes every deployment uses `/_next/static/chunks/`.

```sh
adapter_dir=$(mktemp -d)
echo "module.exports = { name: 'immutable-test', modifyConfig: config => ({ ...config, supportsImmutableAssets: true }) }" > "$adapter_dir/adapter.cjs"
NEXT_ADAPTER_PATH="$adapter_dir/adapter.cjs" NEXT_DEPLOYMENT_ID=dpl_test npm run build
PLAYWRIGHT_PRODUCTION=1 npm run test:e2e -- e2e/pwa.spec.ts
```

On a device, install from HTTPS, open online, then quit and relaunch in aeroplane mode. Check a saved setlist, edit a chart, reload and confirm the edit remains. For updates, keep a gig open during deployment, then close all tabs and reopen to check the new build.

## Before pushing

`npm ci` (or `npm install`) runs the `prepare` script, which points this checkout's Git hooks at `.githooks`. In a checkout installed with lifecycle scripts disabled, run `npm run prepare` once.

The `pre-push` hook runs `npm run validate:push`. It reports problems without editing files; run `npm run format` or fix lint errors, commit, and push again. The hook checks the working tree, so uncommitted fixes do not repair the commit being pushed. Hooks can be bypassed; CI is the backstop.

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests and on pushes to `main`, as parallel jobs:

- **Static:** `format:check`, `next typegen` then `typecheck` (so `tsc` also checks page and route exports against Next's generated route types), `lint` and `npm test`.
- **Browser tests:** six shards (`playwright test --shard=n/6`), each making its own production build and running a sixth of the suite. They restore Turbopack's build cache (`.next/cache`), skip Next's own type-check (`NEXT_SKIP_TYPECHECK=1`, since the static job runs `tsc`) and use the runner image's Google Chrome instead of downloading a browser.
- **`check`:** passes only when every job above passes. The `main` ruleset requires this check by name, so keep it when changing the jobs.

Feature-branch pushes without a pull request are not validated, and a new commit cancels the previous run for the same branch. Failed shards upload their traces and screenshots as `browser-test-diagnostics-<n>`.

## Browser tests

```sh
npx playwright install chromium  # not needed if /usr/bin/google-chrome exists
npm run test:e2e
```

Test the production build (POSIX shell):

```sh
npm run build
PLAYWRIGHT_PORT=3101 PLAYWRIGHT_PRODUCTION=1 npm run test:e2e
```

| Variable                         | Effect                                                        |
| -------------------------------- | ------------------------------------------------------------- |
| `PLAYWRIGHT_PORT`                | Server port (default 3000); 3101 avoids a running dev server. |
| `PLAYWRIGHT_PRODUCTION=1`        | Serve with `npm run start` instead of `npm run dev`.          |
| `PLAYWRIGHT_CHROMIUM_EXECUTABLE` | Use another installed Chrome or Chromium.                     |
| `DRUMCHARTER_LIVE_TESTS=1`       | Enable the network-dependent provider smoke test (below).     |

```sh
DRUMCHARTER_LIVE_TESTS=1 npm run test:e2e -- --grep 'live provider'
```

The live test fetches real metadata, lyrics and preview URLs but never plays or downloads audio. All other provider tests use deterministic fixtures, and preview playback uses a local silent WAV.

## Checking sheet music

`src/lib/drum-notation.test.ts` checks every single-beat hit pattern on the supported grids and samples every combination of split-beat eighths, then covers tuplet numbering, 32nd beams and split/join. `src/lib/sheet-music-model.test.ts` covers attachment identity, lyric remapping, Cut and backup round trips. Run `e2e/sheet-music.spec.ts` for the touch editor, reuse, visibility, undo, gig previews, mixed-metre score editing, repeating across bars, excerpt insertion, preview limits, duplicating scores from the menu and preview, moving a copy independently, folder management and batch restore. The storage tests cover recovery after backup import and restoration in different orders. Check an exported PDF against the numbered preview with A4 and Letter, including a time change and a long title. Run `e2e/pwa.spec.ts` against a production build to check a cold offline launch of both an unvisited gig and the Sheet Music page.

For visual review, compare the [360px spacing examples](score-spacing.png) for mixed beats, accents, tuplets, flams and ghost notes. Try eighth-note hats over a kick and snare, a sixteenth-note tom fill, mixed triplets and a 6/8 duplet. Open a one-bar groove and then a score that wraps across several lines. The preview should settle in one motion, with no second shift when the spring releases. Check the kit key, a narrow phone, compact gig columns and wide Both. Check that sliding off the entry stave cancels a hit. Keep automated assertions about musical values and interactions independent of pixel positions.

## What the tests cover

- **Vitest:** schemas and backup parsing, lyric parsing and sectioning, role recalculation, cut operations and pinned-line migration, lyric/cue remapping, bar-count snapping and gap spotting, BPM cache, tap tempo and count-in, setlist resolution, sorting, settings presets and search, export documents and the export morph, IndexedDB revision conflicts, and provider contracts, cancellation and rate limiting.
- **Playwright** (`e2e/`): song creation and Quick input, in-place edits and gig mode, lyric cues and section lyrics, arrangements and the Songs library, setlists, the audio ribbon, early and late vocal entries, recording review on Chart and Cut, re-detection and reset, dock and sheet keyboard behaviour, responsiveness, mobile polish, Settings pages and presets, and cross-page consistency. Selected flows run Axe accessibility checks.
- **Not covered:** layout, visual regression and print geometry are deliberately not asserted (see "Tests check behaviour" in `AGENTS.md`). Manual keyboard, screen-reader and real-device review, and native print-dialog testing, remain manual. Detection accuracy on real repertoire is tracked in the [structure lab](structure-lab.md) and [roadmap](roadmap.md).

Run the checks that fit your change, and record what you verified in the pull request.
