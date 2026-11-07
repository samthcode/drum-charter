# Development and validation

See the [README](../README.md#run-locally) for installation and startup. Repository-specific agent guidance is in [AGENTS.md](../AGENTS.md); read the relevant installed Next.js documentation before changing framework code.

## Local checks

```sh
npm run typecheck       # strict TypeScript
npm run lint           # ESLint / React / Next rules
npm test               # Vitest: domain, storage, renderers, provider contracts
npm run build          # production build
npm run check          # all four above
npm run format:check   # configured source/configuration formatting
```

Markdown is outside the package formatting script. Check documentation edits explicitly:

```sh
npx --no-install prettier --check README.md TODO.md 'docs/**/*.md'
git diff --check
```

## Before pushing

`npm ci` and `npm install` run the `prepare` script, which sets this checkout's Git hooks directory to the versioned `.githooks` directory. For an existing checkout with dependencies already installed, enable it once with:

```sh
npm run prepare
```

The `pre-push` hook runs `npm run validate:push`: the full configured source formatting check followed by ESLint. Either failure blocks the push. These checks report problems without editing files. To resolve formatting failures, run `npm run format`, review and commit the resulting changes, then push again. Fix lint errors before retrying as well.

Run `npm run validate:push` at any time for the same checks. Commit all intended changes before pushing: the hook checks the current working tree, so uncommitted fixes do not repair the commit being sent. Typechecking, unit tests, production builds, and browser tests still run in GitHub Actions; run the relevant checks locally for your changes.

Git hooks are local and can be bypassed; they are an early check, while CI remains the backstop. Re-run `npm run prepare` if dependencies were installed with lifecycle scripts disabled. This setup manages hooks only for this repository, not your global Git configuration.

## Continuous integration

GitHub Actions validates pull requests and pushes to `main`. Feature-branch pushes do not start a second validation run; open a pull request to run CI for that branch. A new commit cancels older in-progress validation for the same pull request or branch. The run after merging validates the actual result on `main`.

## Browser tests

```sh
npx playwright install chromium  # unnecessary if /usr/bin/google-chrome is available
npm run test:e2e                 # starts/stops a development server automatically
```

To test the optimized build (POSIX shell):

```sh
npm run build
PLAYWRIGHT_PORT=3101 PLAYWRIGHT_PRODUCTION=1 npm run test:e2e
```

`PLAYWRIGHT_PORT` defaults to 3000; 3101 permits testing alongside a development server. Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` for another installed Chrome/Chromium binary. The shared configuration uses Chromium; some tests create explicit Firefox sessions, which need a Playwright Firefox installation (`npx playwright install firefox`). Check the individual spec when running those tests.

The network-dependent provider smoke test is opt-in:

```sh
DRUMCHARTER_LIVE_TESTS=1 npm run test:e2e -- --grep 'live provider'
```

It retrieves metadata, lyrics, and preview URLs; it does not play or download audio. Normal provider tests use deterministic fixtures.

## Coverage and limits

- Vitest covers schemas, parsing/sectioning, baseline and draft safety, section naming, cue identities, tap tempo, renderers, IndexedDB revision conflicts, backup/import, and provider contracts.
- Browser specs cover direct slicing and isolated drafts, delayed Worker results, undo/redo, variant independence, library deletion, reload/restore, pinned versions, unavailable providers/storage/clipboard, stale tabs, audio playback controls, and responsive layouts.
- Automated WCAG scans exercise light/dark screens. They complement manual keyboard, screen-reader, and real-device review; that broader review remains open.
- PDF tests inspect page dimensions, extracted content, and text geometry on every page of long charts/setlists. A4/Letter charts and A4 setlists are covered, including 14 mm gutters and zero additional browser margins.
- The [structure lab](structure-lab.md) adds six sourced historical lyric editions, independent reference scoring, tuning/held-out splits, and human/model feedback. Synthetic sectioning fixtures establish invariants and selected heuristic cases. A musician-reviewed real-repertoire benchmark, calibrated confidence, broad browser/device coverage, and representative provider/territory coverage remain open [roadmap work](roadmap.md).

Run checks appropriate to the change. Record verification against the actual commit/patch in its review or CI results. Historical test totals, screenshots, and smoke-test anecdotes in the [archive](archive/README.md) describe earlier states and are not a current passing-test claim.
