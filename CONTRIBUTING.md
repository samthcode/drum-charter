# Contributing

Thanks for helping with DrumCharter.

- **Start with an issue** for anything larger than a small fix so the approach can be agreed upfront.
- **Set up locally:** `npm ci` then `npm run dev` (<http://localhost:3000>). No account or API key is needed; copy `.env.example` to `.env.local` only when working on provider features (see [docs/providers.md](docs/providers.md)).
- **Project rules & area guides:** Read [AGENTS.md](AGENTS.md) and the relevant guide in `docs/areas/` before editing. Keep pull requests focused on one change.
- **Checks & CI:** Run `npm run format:check && npm run lint` (or `npm run check` / `npm run test:e2e` for code and UI changes) before pushing. CI runs the full static and Playwright suites on every pull request; see [docs/development.md](docs/development.md).
- **AI coding agents:** Agents are welcome — [AGENTS.md](AGENTS.md) is written for them as well as for people. Review agent output as you would your own and note what you verified in the pull request.
