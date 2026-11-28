# Phase 4 review

Production-build captures using original demo material. The chosen design is the Shape-shifter: one 54px dock with a stationary centred back arrow, horizontal navigation/selector transition, left-aligned labels and a horizontal swap icon. The selection pill owns its background; tapping leaves no hover fill, and switching is disabled when the other view is unavailable.

- [Running order, phone](setlist-phone.png)
- [Gig chart, phone](gig-phone.png)
- [Open selector](gig-selector.png)
- [Lyrics-only song and disabled switcher](lyrics-only.png)
- [Gig chart, desktop](gig-desktop.png)
- [Deleted arrangement's saved lyrics copy](archived-lyrics.png)
- [Shape-shifter motion, H.264 MP4](shape-shifter.mp4)

The source uses current working arrangements for performance, print and text export. A specific arrangement stays linked even when another becomes the song's primary chart. Immutable saved copies support deleted-chart recovery, including lyrics-only sources. Version-only schema-v1 backups still open.

Switching Chart / Lyrics uses a shallow URL update so the dock stays mounted through its return animation. The sheet resets its scroll position and makes a short horizontal entrance, respecting reduced motion. The motion clip above includes the corrected transition in both directions.

Validation: `npm run check` (206 tests and production build), `npm run format:check`, Markdown formatting and `git diff --check`. Browser smoke checks pass in development and production: 10 passed, with the opt-in live-provider check skipped. Manual production checks cover touch swiping across chart cells, vertical lyrics scrolling, touch reorder persistence and deleted-song fallback. No CSS/pixel assertions were added to the smoke suite.
