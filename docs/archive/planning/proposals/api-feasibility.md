# Research: DrumCharter API/content feasibility

> Archived on 2026-11-03 during documentation consolidation. This snapshot contains superseded workflows, proposals, and historical validation claims; it is not a current specification or test report. Use the [current architecture and workflow](../../../architecture.md) and [roadmap](../../../roadmap.md) for ongoing work.

> Original independent research report, not legal advice or permission to reproduce content. See the [consolidated plan](../README.md) for product decisions. Commercial scope and launch territories are unresolved; this report's noncommercial assumption must not be taken as a user requirement. Provider terms and coverage need rechecking before integration.

## Follow-up: Apple as the primary search provider

Early MVP feedback found MusicBrainz rate limiting too disruptive for the default search flow. **Apple iTunes Search is now the primary provider**, in both the search UI and API default; MusicBrainz remains an explicitly selected alternative. This supersedes the original primary/fallback recommendation, not the documented provider limits or terms. Apple also has quotas, so metadata caching, request deduplication, and throttling remain necessary. Existing saved recording/provider references do not change.

## Follow-up: LRCLIB access and Deezer previews

The user confirmed **LRCLIB as the planned free lyrics provider** and requested **30-second Deezer song previews**. These additions supersede the original report's optional-provider framing; the [consolidated plan](../README.md) contains the current product decisions.

LRCLIB's documentation explicitly describes a free service, no mandatory API key, and optional registration. Requests must identify DrumCharter with its name, version, and project URL/contact: `User-Agent: DrumCharter/<version> (<project URL or contact email>)` server-side; `Lrclib-Client` or `X-User-Agent` in browser code. Replace placeholders before deployment. Honor rate limits and `Retry-After`; no paid lyrics API subscription is required. Free API access is confirmed; the original content-rights cautions concern returned lyrics, not LRCLIB access fees. [5]

Deezer's official guidelines document 30-second extracts for unlogged users and prohibit local/offline audio storage. A metadata-only request to `https://api.deezer.com/track/3135556` without supplied credentials returned a `preview` MP3 URL, track ID, ISRC, duration, and source link; the URL was signed/expiring. This confirms a sample response, not universal catalog availability, successful browser playback, or production permission. [16–18]

Plan user-initiated play/pause in search, recording details, and the editor, one active preview at a time, with Deezer credit/source link and graceful unavailable/error states. Match the recording carefully, retain its stable provider ID, resolve temporary preview URLs on demand, and never mirror/cache audio offline or include audio/signed preview URLs in chart exports/backups. The excerpt is not guaranteed to start at full-song time zero. Confirm application/access and attribution requirements before deployment: Deezer's published default API terms limit use to noncommercial purposes and require approval for other uses. Browser CORS/media behavior and representative territory/track availability remain to be tested. [16–18]

## Follow-up: core automatic lyric sectioning

The user identified automatic sectioning as integral. **Lack of a ready-made structure API is not lack of an implementable DrumCharter feature.** The first release will include its own heuristic engine using explicit headings, exact/approximate lyric recurrence, candidate-boundary scoring, and chorus/pre-chorus/verse context. It proposes a structure for review rather than requiring users to build every section manually. Intro?/Outro? candidates and explicit instrumental markers are included, with unknown counts and confirmation where existence/extent is unverified. Optional full-song lyric timing can supply gap hints, not proof of instrumental duration; the Deezer excerpt is not a full-song analysis source.

An equally accessible manual slicing path lets users place lyric-line cuts and name their own sections. Optional section-name suggestions reuse repetition/context analysis on those fixed slices without changing cuts or chosen names; this needs no additional API. See the same specification for preservation, locks, and review behavior.

This is a product/algorithm proposal, not a capability promised by LRCLIB and not a measured accuracy finding. See the [sectioning specification](../automatic-sectioning.md) for preservation, confidence, correction, edge cases, and benchmark gates. It supersedes any interpretation of the original research as excluding automatic sectioning from core scope.

## Summary

Free song search, free identified LRCLIB access, and provider-supplied Deezer preview clips are technically practical integration paths. Comprehensive lyrics reproduction permissions and automatic drum-ready structure are not established by the reviewed free APIs; DrumCharter will build its own reviewable lyric-sectioning engine rather than depend on an API to supply structure. Recommend metadata-backed, manually editable charts, lawful score links, and separate content-use policies—not automatic complete transcriptions.

**Assumptions:** small-scale, initially noncommercial deployment; no full-song streaming or scraping (short Deezer previews are in scope); users can supply original/permitted material. Commercial operation, launch territories and lyrics permissions remain unresolved decisions. No reliable environment date was supplied, so no “as of” date is asserted.

## Compact comparison

| Provider                | Useful content                                                                   | Access / deployment                                                                                                                                                    | Rights / recommendation                                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MusicBrainz**         | Recording/artist/release search, MBIDs, durations, version disambiguation        | Public reads: no key; meaningful User-Agent; maximum one call/second. Hosted service free for noncommercial use.                                                       | Core data CC0; supplementary data CC BY-NC-SA 3.0. **Optional metadata alternative**, conditional on operating scope. [1–3]                                                           |
| **Apple iTunes Search** | Store-specific title/artist/album, duration, store URLs                          | Documented searches require no key; approximately 20 calls/minute, changeable; search/lookup caching recommended.                                                      | Artwork/previews restricted to promotion, not unrestricted chart decoration. **Primary metadata search**; omit promotional assets from exports. [4]                                   |
| **LRCLIB**              | Plain lyrics, LRC line timing, Lyricsfile YAML, instrumental flag                | Free, keyless anonymous access; identify DrumCharter with version/contact; CORS enabled; optional registration raises quotas; honor Retry-After.                       | **Planned lyrics provider**, with no paid subscription prerequisite. Free API access does not establish blanket rights to copyrighted lyrics storage/export. [5–6]                    |
| **Deezer**              | Track search/lookup, recording identity, provider-supplied 30-second preview URL | Sample public track lookup returned a signed preview URL without supplied credentials; unlogged preview access documented; production access/CORS still need checking. | **Planned short-preview provider** where available; no local/offline audio storage. Default API terms are noncommercial; verify intended use and current application process. [16–18] |
| **Musixmatch**          | Lyrics matching/display with catalog/country restrictions                        | Keyed integration; plan, tracking and contractual review needed.                                                                                                       | Evaluate if licensing becomes affordable; free full-lyrics export/storage permissions unverified. [7]                                                                                 |
| **IMSLP / OpenScore**   | Public-domain/individually licensed notation; some structured scores             | IMSLP API lists people/works, not complete modern-song drum charts.                                                                                                    | **Outbound discovery first**; import only cleared files. OpenScore Lieder scores are CC0, but repertoire is not modern drum charts. [8–11]                                            |

## Findings

### 1. Metadata: open data is not unlimited free hosting

**Claim:** MusicBrainz is practical for recording identity, but hosted commercial access has separate conditions. **Sources:** [1–3]. **Support:** direct evidence. **Confidence:** high.

Its API documents JSON search/lookup, keyless public reads, identification and one-request-per-second operation. Core metadata is CC0; supplementary data has attribution, noncommercial and share-alike conditions. Check field categories before importing tags/ratings. Credit MusicBrainz even where CC0 does not require it. Cover Art Archive imagery is separate content, not covered by the core metadata license.

**Recommendation:** shared server-side queue/cache, meaningful User-Agent, debouncing, request deduplication and conservative retries. A proxy helps coordinate quota and identification; this is **not** a finding that browser CORS fails. MusicBrainz CORS was not tested. Resolve commercial permission before monetizing.

Apple is the current primary provider for catalog matching. Its documentation recommends caching requests but establishes no universal cache TTL. It describes JSONP cross-site requests rather than guaranteeing modern fetch/CORS; test deployment or use a same-origin backend. Country/store selection affects results. Promotional artwork and previews have badge/link restrictions; previews must be streamed, not downloaded, saved or cached. Metadata caching must not be confused with preview caching. [4]

### 2. Lyrics: availability does not establish reproduction rights

**Claim:** LRCLIB technically supplies lyrics, but reviewed sources do not establish a blanket grant for DrumCharter storage, copying or exports. **Sources:** [5–6]. **Support:** direct evidence for API behavior; interpretation for rights uncertainty. **Confidence:** high for access, medium for legal completeness.

The official text reference explicitly enables browser CORS and permits `X-User-Agent`/`Lrclib-Client` where User-Agent cannot be changed. Optional registration provides public browser app IDs or secret server keys. Approximate current allowances are 45 requests/minute/IP for generic clients, 90 for identified clients, and 180/IP plus approximately 6,000/app for registered browser apps; registered server apps use the app-wide allowance. These settings can change. Honor Retry-After; make sequential, restrained requests. [5]

Match title/artist, preferably album and duration; supplied duration has ±2-second matching tolerance. Search returns up to 20 records without pagination. Require recording confirmation: live versions, covers and edits can share names.

The repository’s MIT **software** license does not license songs. The API documents copyright-violation reporting but no reviewed blanket lyrics-export grant. Database dumps and an API authorization document likewise do not prove publisher sublicensing. **Recommendation:** obtain explicit permission covering display, retention/cache, saved documents, printing/PDF, Markdown/plain-text copying, excerpts and territories before enabling provider lyrics. Opening/key cues are not categorically copyright-exempt.

Fallback: original/permitted lyrics, manually authored non-lyrical cues or external lyrics-page links. User imports still need a permission basis. Musixmatch documents artist/track/country restrictions, illustrating that licensed display is conditional; negotiate export/storage rights separately rather than inferring them from API access. Exact applicable pricing and free export entitlements were not verified. [7]

### 3. Structure: infer locally; BPM, meter and bars: separate editable inputs

**Claim:** Reviewed free metadata/lyrics APIs do not provide a reliable normalized verse/chorus map with BPM, meter changes and per-section bars. **Sources:** schemas [1,4–5]. **Support:** interpretation. **Confidence:** high for avoiding a product guarantee.

LRCLIB returns text/timing formats, not guaranteed musical-structure analysis. Bracketed section labels may be hints, not authoritative structure; LRC timestamps are neither downbeats nor measures. MusicBrainz/iTunes cannot reliably supply the missing arrangement information.

**Updated recommendation:** automatic section names/boundaries/repeat-family proposals from lyric headings, exact/fuzzy repeated passages, and arrangement context are core from day one, alongside editable BPM, meter changes, and bars. The engine is DrumCharter-owned and needs no structure API. Preserve all source lyric occurrences, near-repeat differences, provenance, confidence, user corrections, and a manual fallback. Instrumental template candidates need confirmation; no timing/bar facts should be invented. No benchmark yet establishes actual accuracy or coverage. **Researcher inference:** converting duration into bars requires verified tempo, beat unit, meter and boundaries; pickups, tempo changes and half/double-time interpretations make naive estimates unsafe.

Do not base this greenfield project on Spotify audio features/analysis: Spotify’s announcement excludes these endpoints for new use cases; analysis references are deprecated. AcousticBrainz’s official shutdown announcement similarly makes legacy enrichment unsuitable as a foundational current service. [12–13]

### 4. Scores: discovery feasible, coverage/reuse conditional

**Claim:** Lawful sheet-music discovery is possible, but rights attach to specific files and jurisdictions. **Sources:** [8–11]. **Support:** direct evidence for policies; interpretation for product implications. **Confidence:** high.

IMSLP distinguishes public-domain material, CC0/CC BY/CC BY-SA licenses and performance-restricted files. Composition, arrangement/edition, geographic notices and attribution/share-alike conditions must be checked before caching, embedding or bundling. Do not label everything there “free for every purpose.”

Its documented API lists people and works with pagination; a suitable quota, CORS guarantee and comprehensive song-to-drum-chart endpoint were not established. Start with user-initiated external discovery links and curated resources, not scraping or score mirroring. OpenScore Lieder explicitly releases scores under CC0 and requests credit. **Researcher inference:** classical/percussion collections and nineteenth-century Lieder are poor proxies for contemporary pop/rock drum-kit coverage; validate repertoire rather than promising it.

Genius requires a token and commercial licensing; its documented song/annotation API is not a verified full-lyrics-export license. Songsterr restricts content reuse and automated paid-feature bypass. MuseScore legal/download pages returned HTTP 403: no reuse permission was verified. Search visibility and download buttons do not grant DrumCharter permission to embed/reproduce. [14–15]

## Recommended MVP strategy and fallbacks

1. **Metadata-first:** Apple recording search by default; user-selected MusicBrainz alternative; preserve source IDs and user-confirmed version. Manual title/artist entry always works.
2. **Automatic structure with review:** infer from available/permitted lyrics using DrumCharter's own engine; save accepted structure, timing inputs, and notes independently of provider response formats. Treat instrumental candidates and uncertain labels honestly. Multiple documents/setlists reuse charts; included third-party text retains provenance and rights eligibility.
3. **Free identified lyrics integration:** use LRCLIB with DrumCharter's required client identity, throttling/backoff, recording matching, and explicit retention/export policy. No paid API subscription is assumed. Outages or unresolved content-use questions yield a usable notes-only chart, not a blocked workflow.
4. **Links-first scores:** curated IMSLP/OpenScore discovery, no automatic mirroring. Carry required attribution into exports; PDF, printing, Markdown and clipboard copying all need rights checks.
5. **Short listening previews:** use the matching Deezer track's current `preview` URL, only on user action and subject to deployment/use terms. Never store audio offline or treat a 30-second excerpt as a full-song structure source.

## Do not promise

- Complete lyrics, correct recording matches, unrestricted short excerpts or free full-lyrics exports.
- Guaranteed correct sectioning for every song, measured inference accuracy before benchmarking, or instrumental existence/duration from lyrics alone. Automatic lyric sectioning itself is core scope.
- Automatically known BPM, changing meters, bars, fills, or playable drum notation from lyric text.
- Free modern-song scores, blanket embedding rights or inherited publisher permissions.
- Unlimited free commercial operation, permanent quotas/availability or universal browser CORS.

## Contradictions and missing evidence

No direct contradictions found. Apparent tensions are scope differences: CC0 data versus hosted API terms; MIT code versus lyrics copyright; free viewing versus redistribution. Missing: LRCLIB reproduction/retention grant, commercial scope, territories, production CORS tests, representative coverage and MuseScore terms inspection. Source-check retrieved corroborating passages but lacked automated semantic assessment; important claims were manually checked against fetched originals. No application integration, playback test, or coverage benchmark was performed; the follow-up checked one live Deezer metadata response.

## Sources

Kept primary sources; numbered citations above identify supported claims:

1. [MusicBrainz API](https://musicbrainz.org/doc/MusicBrainz_API) — search, authentication, service scope.
2. [Rate limiting](https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting) — identification/throttling.
3. [Data license](https://musicbrainz.org/doc/About/Data_License) — core/supplementary rights.
4. [Apple Search API/legal](https://performance-partners.apple.com/search-api) — fields, quotas, caching, promotional restrictions.
5. [LRCLIB reference](https://lrclib.net/docs.txt) — schema, matching, CORS, rate tiers.
6. [LRCLIB repository](https://github.com/tranxuanthang/lrclib) — software scope/license.
7. [Musixmatch restrictions](https://docs.musixmatch.com/lyrics-api/content-restrictions) — conditional content availability.
8. [IMSLP licensing](https://imslp.org/wiki/IMSLP:Licensing_Policy_and_Guidelines) — licenses/performance restrictions.
9. [IMSLP copyright guide](https://imslp.org/wiki/IMSLP:Copyright_Made_Simple) — jurisdiction/edition distinctions.
10. [IMSLP API](https://imslp.org/wiki/IMSLP:API) — listing scope.
11. [OpenScore Lieder](https://github.com/OpenScore/Lieder) — score CC0 grant/repertoire.
12. [Spotify changes](https://developer.spotify.com/blog/2024-11-27-changes-to-the-web-api) — new-use-case exclusions.
13. [AcousticBrainz shutdown](https://blog.metabrainz.org/2022/02/16/acousticbrainz-making-a-hard-decision-to-end-the-project/) — legacy-service risk.
14. [Genius docs](https://docs.genius.com/) — token/commercial licensing.
15. [Songsterr terms](https://www.songsterr.com/a/wa/terms) — reuse/automation restrictions.
16. [Deezer guidelines](https://developers.deezer.com/guidelines) — unlogged 30-second extracts, territory rules, no local/offline audio storage.
17. [Deezer API terms](https://developers.deezer.com/termsofuse) — free access subject to terms, noncommercial scope, approval for other uses.
18. [Deezer track metadata sample](https://api.deezer.com/track/3135556) — live public metadata response with a signed `preview` URL; audio itself was not fetched.

Rejected/deprioritized: API aggregators, scraping tutorials and forum legal opinions—not rights grants. MuseScore terms were blocked; OpenScore homepage failed DNS, so its repository supplied evidence.

## Next steps

Build and evaluate the core lyric-sectioning engine/review flow early on original/permitted annotated lyrics; measure boundary/role accuracy, coverage, and correction effort. Configure DrumCharter's LRCLIB client identity and rate-limit handling; resolve content retention/export policy and commercial scope/territories. Verify Deezer's application/use requirements, preview matching, browser playback/CORS, and graceful failure on representative recordings. Validate score coverage before committing to completeness claims.
