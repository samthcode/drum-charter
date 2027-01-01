# Development

Installation and startup are in the [README](../README.md#run-it-yourself). Global rules and area guides are in [AGENTS.md](../AGENTS.md); read the relevant guide in `node_modules/next/dist/docs/` before changing framework code, because this Next.js version differs from older releases.

## Commands

| Command                 | What it does                                                               |
| ----------------------- | -------------------------------------------------------------------------- |
| `npm run dev`           | Development server on port 3000 (listens on all interfaces).               |
| `npm run typecheck`     | Strict TypeScript.                                                         |
| `npm run lint`          | ESLint with React and Next rules.                                          |
| `npm test`              | Vitest unit and integration tests (`src/**/*.test.ts`).                    |
| `npm run build`         | Production build.                                                          |
| `npm run check`         | `format:check`, `typecheck`, `lint`, `test` and `build` in turn.           |
| `npm run format`        | Prettier on source, tests, scripts and configuration.                      |
| `npm run format:check`  | The same files, check only.                                                |
| `npm run test:e2e`      | Playwright browser tests; starts and stops the app itself.                 |
| `npm run structure:lab` | Section-detection research CLI; see the [structure lab](structure-lab.md). |

`npm run format:check` and `npm run lint` cache results by file content under `node_modules/.cache/checks`. CI restores these after installation and starts fresh when the lockfile or check configuration changes. For a clean local run, append `-- --no-cache` to either command.

Markdown is not covered by `npm run format`. Check documentation edits explicitly:

```sh
npx --no-install prettier --check README.md AGENTS.md CONTRIBUTING.md 'docs/**/*.md'
git diff --check
```

## Working on a shared machine

During an edit or review, check the smallest part that answers the question. For example, after changing search behaviour, run the relevant unit tests and one browser spec. Pick an unused port for your worktree.

```sh
npm test -- --changed origin/main --maxWorkers=2
PLAYWRIGHT_PORT=3101 npm run test:e2e -- e2e/search-keyboard.spec.ts --project=chromium --workers=1
```

Vitest follows imports from changed files. Name the test file directly if the change affects a fixture, configuration or a dependency it cannot trace. Use `npx prettier --write <file>` for a small edit.

- When several agents are reviewing, share the commit, local edits, test commands and results. Report failures with the failing spec and relevant error lines. Keep long logs local.
- Playwright workers add up across processes. On a busy machine run the specs together in one command and avoid overlapping them with a build. Leave sharding to CI.
- Reuse a successful production build for further browser runs with `PLAYWRIGHT_PRODUCTION=1` in that worktree while the app, assets, worker, dependencies, build configuration and environment are unchanged. Test-only edits usually need no rebuild. A new build replaces the files served by an active production server.

These iteration checks supplement the [pre-push checks](../AGENTS.md#global-rules).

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

## Continuous integration

`.github/workflows/ci.yml` runs on pull requests and on pushes to `main`, as parallel jobs:

- **Static:** `format:check`, `next typegen` then `typecheck` (so `tsc` also checks page and route exports against Next's generated route types), `lint` and `npm test`.
- **Browser tests:** six shards (`playwright test --project=chromium --shard=n/6`), each making its own production build and running a sixth of the suite. They restore Turbopack's build cache (`.next/cache`), skip Next's own type-check (`NEXT_SKIP_TYPECHECK=1`, since the static job runs `tsc`) and use the runner image's Google Chrome instead of downloading a browser.
- **Safari tests:** one job runs the few tests tagged `@safari` in Playwright's WebKit.
- **`check`:** passes only when every job above passes. The `main` ruleset requires this check by name, so keep it when changing the jobs.

Feature-branch pushes without a pull request are not validated, and a new commit cancels the previous run for the same branch. Failed shards upload their traces and screenshots as `browser-test-diagnostics-<n>`.

## Browser tests

```sh
npx playwright install webkit chromium  # chromium not needed if /usr/bin/google-chrome exists
npm run test:e2e
```

Test the production build (POSIX shell):

```sh
npm run build
PLAYWRIGHT_PORT=3101 PLAYWRIGHT_PRODUCTION=1 npm run test:e2e
```

Production tests block service workers by default so each fresh browser context skips the offline download and request fixtures can intercept media. The PWA and smoke suites and the pre-gig readiness test opt in with `test.use({ serviceWorkers: 'allow' })`. Do the same for tests that depend on the installed app or offline navigation.

Tests tagged `@safari` also run in WebKit, as an iPhone (`--project=safari`). Tag a test only when it covers something Safari does its own way: sheet scrolling and swipes, form control sizes, focus and keys, audio, IndexedDB or downloads. Don't repeat the whole suite there. It is not Safari itself: the bounce at the end of a scroll, the real keyboard and the toolbars need a phone.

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

## Checking layout and motion

`e2e/ui-audit.ts` finds clipped text, covered or tiny controls, sideways scroll and one-frame jumps, without knowing anything about the design. `e2e/messy-library.ts` seeds a realistic messy library (long titles, 12/8 compound metre, polyrhythms, linked inline scores, an empty song and an empty folder) via `importMessyLibrary(page)`.

**Run this while implementing, not just in review.** Before declaring UI work done or opening a review loop, run the audit on each changed screen against `messyLibrary` in a throwaway spec (never committed) and inspect the six viewport screenshots yourself — clipping, overlap, tiny controls and one-frame jumps should be fixed locally before a review round ever starts:

```ts
test('audit', async ({ page }) => {
  const { longChart } = await importMessyLibrary(page);
  await page.goto(`/charts/${longChart.id}/edit`);
  const menu = page.getByRole('button', { name: 'More chart actions', exact: true });
  console.log(await auditMotion(page, () => menu.click()));
  console.log(await auditSurface(page, 'chart-menu', '/tmp/my-audit'));
});
```

`auditMotion` starts from the current screen, so set a phone viewport first if that is what you are checking. Findings are places to look, not failures: small targets in dense notation can be deliberate.

New browser tests wait for a state, never a fixed time, and should pass `--repeat-each=3` (or `--repeat-each=5` for touch or animation specs) before you push.

## Fuzzing tempo maths and data safety

Tempo/timing maths and lost-data/reconciliation bugs account for the largest share of high-severity code blockers. When changing either area, do not stop at two or three happy-path unit tests — run a fast randomized property/fuzz check with `dice(seed)` from `src/lib/test-dice.ts` before starting review (keep a fast deterministic seeded Vitest test when it guards a real regression class, or run a throwaway script during development and delete it afterwards):

- **Tempo & timing maths** (`bar-detection.ts`, `section-tempo.ts`, `tempo-unit.ts`, `play-follow.ts`, `reference-media/anchor.ts`): fuzz mixed and compound metres (`5/8`, `7/8`, `12/8`), mid-section tempo/metre switches, pickups and vocal delays, and `bpmScope`/`meterScope` boundaries — asserting monotonic clocks/beats, no `NaN`/negative/out-of-range outputs, and raw-vs-shown tempo round-trips.
- **Persistence, linked data & undo** (`storage.ts`, `backup.ts`, `drums.ts`, `reconcileSheets`, `cut.ts`, `workspace.tsx`): fuzz adversarial state sequences — open form → partial unlink/remove → sibling linked update → save, concurrent cross-tab edits, Cut-page copy → source edit → paste, cancel/undo/redo, frozen `ChartVersion` immutability, and `parseBackup` round-trip equality.

## Checking sheet music

See [docs/areas/sheet-music.md](areas/sheet-music.md#verification-checklist) for the sheet-music unit, Playwright, offline and visual spacing checklist (comparing against [score-spacing.png](score-spacing.png)).

## What the tests cover

- **Vitest:** schemas and backup parsing, lyric parsing and sectioning, role recalculation, cut operations and pinned-line migration, lyric/cue remapping, bar-count snapping and gap spotting, BPM cache, tap tempo and count-in, setlist resolution, sorting, settings presets and search, export documents and the export morph, IndexedDB revision conflicts, and provider contracts, cancellation and rate limiting.
- **Playwright** (`e2e/`): song creation and Quick input, in-place edits and gig mode, lyric cues and section lyrics, arrangements and the Songs library, setlists, the audio ribbon, score playback and drum sounds, early and late vocal entries, recording review on Chart and Cut, re-detection and reset, dock and sheet keyboard behaviour, responsiveness, mobile polish, Settings pages and presets, and cross-page consistency. Selected flows run Axe accessibility checks.
- **Not covered:** CSS styling, exact pixel positions/sizes and screenshot diffs are deliberately not asserted (see "Tests check behaviour and invariants" in `AGENTS.md`); geometric tests stay limited to structural invariants such as collision-free engraving and print bounds. Manual keyboard, screen-reader and real-device review, and native print-dialog testing, remain manual. Detection accuracy on real repertoire is tracked in the [structure lab](structure-lab.md) and [roadmap](roadmap.md).

Run the checks that fit your change, and record what you verified in the pull request.
