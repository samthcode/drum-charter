# Providers and deployment

Configuration, provider boundaries, privacy and hosting constraints for the `/api/music` backend. Provider access, terms, quotas, and content permissions need rechecking for the intended deployment.

## Configuration

Copy `.env.example` to `.env.local` if needed. These variables are server-side; secret keys must never use the `NEXT_PUBLIC_` prefix.

| Variable                  | Behaviour                                                                                                                                                                                                                                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DRUMCHARTER_CONTACT`     | Actual project/homepage URL or contact email. Required for production provider requests. The client identity is `User-Agent: DrumCharter/0.1.0 (<contact>)`, including LRCLIB requests. Local development falls back to an explicitly identified localhost client. |
| `FREQBLOG_API_KEY`        | Optional API key sent in `X-Api-Key` to `https://api.freqblog.com/lookup` for automatic BPM lookup. Server-side only; when unset or over quota, BPM lookup falls back to Deezer (if enabled) or manual/tap tempo.                                                  |
| `DEEZER_PREVIEWS_ENABLED` | Production requires `true` to enable Deezer requests (previews and the BPM fallback). Development enables them unless explicitly `false`. The example environment sets `false`; enable only after reviewing intended use and application/branding requirements.    |
| `NEXT_TELEMETRY_DISABLED` | Optional `1` disables Next.js framework development/build telemetry. The app has no analytics integration.                                                                                                                                                         |

Missing provider configuration does not prevent manual chart editing.

Deployment check, 29 November 2026: the Vercel preview currently returns 503 for Deezer preview discovery because previews are disabled. Deezer's [current terms](https://developers.deezer.com/termsofuse), updated 27 October 2026, require express developer approval (Section II) and user access to recordings through the Deezer Widget (Section III.3). The existing direct-audio adapter is therefore not ready to enable under those terms. Ribbon playback is verified with local audio fixtures; live access needs an approved provider/widget flow before enabling it on the host.

## Implemented integrations

| Provider                 | Use                                                                  | Current boundaries                                                                                                                                                                                                                                                                               |
| ------------------------ | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Apple iTunes Search      | Default recording search; artwork when supplied.                     | Keep recording/source references. Artwork loads from Apple’s image CDN and is excluded from document exports.                                                                                                                                                                                    |
| MusicBrainz              | User-selected metadata-search alternative.                           | Provider-wide throttling; existing MusicBrainz references remain valid when Apple is the default.                                                                                                                                                                                                |
| LRCLIB                   | Lyrics lookup and candidate selection during recording confirmation. | Identified server requests, original source/provenance, permission acknowledgement, manual paste/instrumental/no-match paths.                                                                                                                                                                    |
| Deezer                   | Short preview lookup and shared browser playback; fallback BPM.      | Original-recording matching with explicit correction, direct provider audio, no autoplay, no persistent audio or temporary media URLs in backups/versions.                                                                                                                                       |
| FreqBlog                 | Primary automatic BPM lookup (server-side via `/api/music`).         | Requires `FREQBLOG_API_KEY` server-side; client caches hits and misses separately from songs; 202 backfill, rate-limited, and error outcomes stay in memory until the scheduled retry or an explicit retry rather than caching as misses or re-fetching on edits. Credit line shown in Settings. |
| External score resources | User-initiated search/resource links.                                | No verified free-match guarantee, score scraping, mirroring, or engraving.                                                                                                                                                                                                                       |

Preview matching uses normalised title/artist, compatible version, album, and duration. Featured-credit normalisation affects lookup only; saved credits are retained. Incompatible covers/remixes/karaoke/instrumental/live alternatives are excluded unless requested. ISRC matching is not implemented. Stable explicit selections are saved locally; temporary media URLs and playback state are ephemeral. A shared player provides play/pause/seek and handles failed or expired clips. The excerpt’s full-song offset is unknown and it is not an arrangement-analysis source.

## Requests and privacy

Catalogue searches use a 450ms quiet period so normal pauses between words do not send partial long titles; lyric/preview search retains 250ms. The API forwards client cancellation through shared metadata subscriptions and upstream waits/fetches. Provider slots are claimed when requests actually start, so cancelled queued queries do not block the final title. Identical searches stay shared until their last caller leaves. `vercel.json` opts only the music API into host request cancellation; provider spacing, timeouts and public-request limits remain enforced.

`/api/music` validates action/query fields and exposes five actions: `search`, `lyrics`, `preview-search`, `preview` and `bpm`. Upstream origins are fixed; response sizes, timeouts, queues, and client/provider request rates are bounded. Metadata requests are deduplicated/cached in process, and rate-limit responses supply actionable errors and `Retry-After`. The backend does not proxy or store audio. Preview discovery begins a shared recording-metadata lookup during song creation and resolves missing matches asynchronously on open. Existing saved choices win; media is requested only on Play. Successful automatic metadata uses the existing optional preview-match data in v1 songs. The shared browser client retries 429/502/503/504 responses at most twice, respects numeric or HTTP-date `Retry-After`, and limits the wait to 30 seconds. Longer cooldowns are surfaced without retrying early. Abandoning the final subscriber cancels a pending retry; search debouncing and request sharing still apply.

Song/lyrics/preview queries send relevant recording metadata to providers. Host/provider logs may contain lookup queries. Apple artwork and Deezer media requests go directly to their respective CDNs. Personal chart notes and complete chart projects are not uploaded. Do not add content-bearing telemetry or log chart content, lyric response bodies, or secrets.

The [offline app](architecture.md#install-and-offline-startup) caches local tools only. Discovery, remote artwork and audio previews still need network access. Provider outages must leave manual chart creation and editing available.

## Content and access decisions

The current app records a user acknowledgement of permission and hides unpermitted lyrics in rendered documents with a warning. This is not a provider-specific licensing engine or a grant of rights.

Before public deployment, review current terms for the selected providers and operating scope. Historical research identified separate questions around MusicBrainz hosted commercial access, Apple promotional assets, Deezer use/application/branding and noncommercial default terms, and LRCLIB lyric display/retention/export permissions. Free API access and an API server’s software licence do not establish rights in returned lyrics or scores. Excerpts, printing, copying, saved projects, and territory-specific use need consideration in that policy.

Commercial scope, launch territories, deeper licensed enrichment, and content-handling decisions remain in the [roadmap](roadmap.md#providers-and-deployment). Do not treat historical sample responses or source checks as production permission or catalogue-wide availability.

## Deployment

The supported starting boundary is **one persistent Node process/instance**, behind HTTPS and a trusted reverse proxy that overwrites forwarding headers. The public route uses the forwarded client address for its local request guard; it has no authentication.

Provider throttling, request deduplication, caches, and client-rate state are process-local. Multiple processes, replicas, or independent serverless functions require shared quota coordination or a provider gateway before scaling. Add host-level abuse controls and observe actual provider quotas; a local per-client limiter is not a complete public-endpoint abuse strategy.

Set a real `DRUMCHARTER_CONTACT`, decide whether previews may be enabled, and review supported browsers and content/access requirements. Existing security headers and upstream allowlists live in `next.config.ts` and the provider adapters. They do not create account authentication or cloud-library storage.
