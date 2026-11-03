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
- Synthetic sectioning fixtures establish invariants and selected heuristic cases. A musician-reviewed real-repertoire benchmark, calibrated confidence, broad browser/device coverage, and representative provider/territory coverage remain open [roadmap work](roadmap.md).

Run checks appropriate to the change. Record verification against the actual commit/patch in its review or CI results. Historical test totals, screenshots, and smoke-test anecdotes in the [archive](archive/README.md) describe earlier states and are not a current passing-test claim.
