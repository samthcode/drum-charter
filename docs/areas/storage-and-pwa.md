# Storage, backups, Recently deleted and offline PWA

Client-side persistence, schema v1 compatibility, backup export/import, soft deletion and service-worker offline caching.

## Key files

- `src/lib/model-core.ts`, `src/lib/model.ts` — core domain types and Zod 4 schemas.
- `src/lib/storage.ts`, `src/components/workspace.tsx` — IndexedDB root persistence, revision checks, BroadcastChannel sync and debounced autosave.
- `src/lib/backup.ts` — full library, project and setlist JSON backups, deduplication, ID remapping and split score recovery.
- `src/lib/recently-deleted.ts`, `src/components/recently-deleted.tsx` — soft-deleted library items (`/recently-deleted`).
- `src/lib/reference-media/media-store.ts` — audio files, their waveforms and offsets, in the separate `drumcharter-media` database.
- `scripts/service-worker.js`, `src/instrumentation-client.ts`, `next.config.ts` — production service worker generation (`public/sw.js`) and cache validation.

## Invariants

- **Schema version stays 1:** IndexedDB and all backup formats stay at `schemaVersion: 1`. Every new field on `Song`, `Chart`, `Section`, `ChartVersion`, `Setlist`, `Library` or `Preferences` must be optional so older backups open without migration. The other way matters too: earlier versions drop fields they don't know, but refuse the whole file over an unknown value in a field they do. Put a new value in a new optional field, as `songsExtraSort` does for `songsSort`.
- **Atomic, revision-checked saves:** `WorkspaceProvider` owns the entire library as one validated IndexedDB root record. Saves check revision to detect concurrent tabs (BroadcastChannel + transaction checks), enforce `ChartVersion` immutability, and keep unsaved work downloadable if IndexedDB fails.
- **Nothing waits on a timer once the page is hidden:** A phone may close a hidden tab without running its timers. Anything that saves after a delay also saves through `onPageLeave` (`src/lib/page-leave.ts`), on `visibilitychange` and `pagehide`; page-level changes that feed the library use `first`. A page that goes takes its open IndexedDB transaction with it, so `pagehide` also leaves unfinished edits in localStorage, one copy for each page (`keepUnsaved`).
- **Edits left behind never block the library:** Each save records which page's edit it holds (`saves`, beside `root`), so the next load can tell a copy that landed from one that was lost. `recoverUnsaved` saves a lost copy before the library opens, and only over the library it was made on. If that fails, the library on disk opens and the copy is offered as a file until the person lets it go. Never drop one silently, except that deleting the library also deletes every kept copy (`src/lib/kept.ts`).
- **Compare saved versions by meaning, and write back the stored bytes:** Validation reorders keys and fills in defaults, so a version that has been through Zod is not text-identical to the one on disk. `saveLibrary` allows for that and always keeps the stored copy.
- **Backup limits & recovery:** Backups are compact, unencrypted JSON capped at **20 MB UTF-8** on both export and import. An oversized download must never advance the backup reminder. `recoveryFiles` splits standalone scores into byte-bounded v1 files with `recovery` metadata so importing parts in any order cannot merge distinct takes. Preserve field order of local frozen versions during import so the immutability check cannot false-trigger.
- **A backup is not safe until its own file opens:** The app loads and saves a trusted library without the full schema, so a file can hold something Import refuses. Every backup download goes through `useBackupCheck`, which reads the saved file back with `parseBackup` in a worker. Only then may the app claim success or reset the backup reminder; a file that fails is still handed over, with a warning. Toasts are not drawn while a sheet is open, so a sheet that offers a backup renders the hook’s `outcome`.
- **Recently deleted:** Deleting songs, arrangements, scores, score folders or setlists moves them into the optional v1 `deleted` list (`moveToDeleted`) with no automatic expiry; permanent removal requires confirmation. Full backups include and merge deleted records by ID; scoped (project/setlist) backups omit them. Clearing the local library clears Recently deleted too.
- **Preferences in localStorage:** Settings and presets live in `drumcharter:prefs:v1` (re-validated on read) and are optionally included in full library backups.
- **Audio files are never in the library:** They are too big for one JSON record or a backup, so they are kept by song ID in a database of their own, and only the YouTube link is on `Song`. Deleting a song forever, or the whole library, deletes its file; moving it to Recently deleted doesn't. Delete by ID, never by comparing against the library, as another tab may know songs this one doesn't.

## Offline PWA

- `next.config.ts` (`runAfterProductionCompile`) generates `public/sw.js` from `scripts/service-worker.js` with a unique cache version, every emitted client JS/CSS chunk (including lazy views, the sectioning worker and the PDF writer) and every print font in `public/fonts`.
- Controlled app navigations serve the cached Home document so a deployment cannot mix new HTML with old chunks, while preserving the URL fragment for Turbopack bootstrap data. A new top-level route must be added to the worker's list, or it will not open offline.
- Both the build hook and worker must support `/_next/static/chunks/` and Vercel's `/_next/static/immutable/chunks/` layout.
- Drum sounds are not part of the install. The page keeps the kits it has used in a cache of its own ([playback.md](playback.md)).
- The service worker leaves `/api/music`, third-party media and IndexedDB untouched, validates/repairs cached files when online, and waits for old tabs to close before purging previous caches. Local save errors always take precedence over a healthy cache status.

## Non-obvious gotchas

- **Testing Vercel chunk layout locally:** Development mode does not register a service worker. See the production and `supportsImmutableAssets` offline commands in [docs/development.md](../development.md#offline-checks) whenever touching `next.config.ts`, `scripts/service-worker.js` or `src/instrumentation-client.ts`.
- **Provider backend:** `/api/music` is the only server route; see [docs/providers.md](../providers.md) for environment variables, rate limiting, timeouts and provider terms.
- **Fuzz persistence & reconciliation changes before review:** Use `dice(seed)` (`src/lib/test-dice.ts`) across open-form edits, linked-score updates, cross-tab races, undo/cancel, frozen versions and `parseBackup` round-trips; see [docs/development.md](../development.md#fuzzing-tempo-maths-and-data-safety).
