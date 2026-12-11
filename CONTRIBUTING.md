# Contributing

Thanks for helping with DrumCharter. This page covers the practical steps; the product rules are in [AGENTS.md](AGENTS.md).

## Set up

```sh
npm ci        # also installs the pre-push hook
npm run dev   # http://localhost:3000
```

No account or API key is needed. Copy `.env.example` to `.env.local` only if you are working on provider features; see [providers](docs/providers.md).

## Before you start

- For anything larger than a small fix, open an issue first so the approach can be agreed.
- Read the relevant part of [AGENTS.md](AGENTS.md) and [architecture](docs/architecture.md). Each kind of edit has one home; extend it rather than adding a parallel screen, component or stylesheet.
- This project uses a recent Next.js with breaking changes. Check `node_modules/next/dist/docs/` before changing framework code.

## Making a change

- Keep pull requests focused on one change.
- Keep library data compatible: IndexedDB and backups stay at schema version 1, and new fields are optional.
- Add tests for behaviour (Vitest for logic, Playwright for flows). Do not assert pixels, colours or bounding boxes.
- Update the README, `AGENTS.md` or `docs/` in the same pull request when behaviour changes. Write docs in UK English.

## Checks

| When                  | Run                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------- |
| Every push (hook)     | `npm run validate:push`                                                                |
| Before a pull request | `npm run check`, plus `npm run test:e2e` for UI changes                                |
| Docs changed          | `npx --no-install prettier --check README.md AGENTS.md CONTRIBUTING.md 'docs/**/*.md'` |

CI runs formatting, `npm run check` and the Playwright suite on every pull request. More detail is in [development](docs/development.md).

## Using AI coding agents

Agents are welcome. `AGENTS.md` is written for them as well as for people, and `.agents/environment.json` is an optional setup script for agent sandboxes; you never need to run it. Review agent output as you would your own, and make sure the pull request description says what was verified.

## Privacy and content

- Do not commit `.env*` files, real lyrics, personal charts, backups or anything from `.structure-lab/`.
- Test fixtures use original or public-domain text; keep it that way.
- Do not add analytics or logging that records chart content, lyrics or secrets.
