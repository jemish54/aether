# Aether — Build Plan

Aether is a single-container, self-hosted web app. You find a title on TMDB, Aether runs Nuvio provider plugins to get streams, and the chosen stream goes to Gopeed with a Silo-ready path and filename. It ships as one Node image on port 3000, with all state in `/app/data`.

This file is the source of truth for the build. Each phase below ends in one reviewed commit.

---

## 1. Principles

1. **One process, one port.** Fastify serves the API, SSE and the built UI. No sidecars, no database server.
2. **Borrow before building.** Reuse proven code and contracts (Nuvio's runtime, Gopeed's API types, Jellyfin conventions, shadcn-style components). Drop anything that adds weight or moves away from the minimal flow.
3. **Memory first.** No `node_modules` in the runtime image, bounded caches, and one compiled script per provider reused across runs.
4. **Fast feedback.** Streams render as each provider answers. The UI never waits for the slowest source.
5. **Three steps from search to download:** search → pick an episode → send.

---

## 2. Tech stack

| Layer | Choice | Why | Rejected |
| --- | --- | --- | --- |
| Runtime | Node 22 on `node:22-alpine` (`ARG NODE_VERSION`) | Required; built-in `fetch`, `node:vm`, `node:test` | Bun, Deno — different `vm` semantics would break Nuvio providers |
| HTTP | Fastify 5 + `@fastify/static` | Fast, schema-validated routes, low overhead | Express (slower, no schemas), Hono (fine, but not requested) |
| Schemas and types | TypeBox 1.x (`typebox`) in `shared/`, wired into Fastify with `@fastify/type-provider-typebox` | One definition → TS types + Fastify JSON-schema validation, shared with the UI | Zod (runtime cost on every request, second schema format) |
| Live updates | SSE written to `reply.raw` | Native `EventSource`, one direction, no dependency | WebSockets / socket.io |
| Storage | JSON files in `/app/data`, atomic write (temp file + rename) | Tiny config, no native module, easy backup | SQLite (native build on Alpine, overkill for ~1 KB of config) |
| Plugin sandbox | `node:vm`, one `vm.Script` compiled per provider and cached; a fresh context per run | Matches Nuvio's CommonJS contract; compile once | `isolated-vm` (native, ~30 MB per isolate), worker threads (heavy per call) |
| Provider modules | `cheerio`, `crypto-js`, `axios` | Required by the providers themselves | — |
| Server build | `tsc --noEmit` for types, esbuild bundle to one `server/index.mjs` | Runtime image needs no `node_modules`; fast cold start | `tsc` emit + shipping `node_modules` |
| Tests | `node:test` + `node:assert` | Zero dependencies | Vitest / Jest |
| UI | React 19 + Vite + TypeScript | Requested; mature | Next.js (needs its own server) |
| Styling | Tailwind CSS v4 via `@tailwindcss/vite` | CSS-first config, no PostCSS file | CSS-in-JS |
| Components | shadcn-style copy-in components on Radix primitives (Dialog, Tabs, Switch, Tooltip) | Accessible, owned source, tree-shaken | Full UI kits (MUI, Mantine) |
| Data fetching | TanStack Query | Caching, dedupe, polling for transfers | Hand-rolled `useEffect` fetches |
| Routing | TanStack Router (file-based, Vite plugin) | Typed search params keep search, season, filters and sort in the URL; hover preloading feeds TanStack Query; automatic route code splitting | `wouter` (no typed URL state or preloading), React Router, TanStack Start (SSR + its own server would replace Fastify) |
| Icons and toasts | `lucide-react`, `sonner` | Tree-shaken icons; small toasts | — |
| Fonts | Geist + Geist Mono, self-hosted | Vercel-style look, no font CDN call | Google Fonts at runtime |
| Gopeed types | `@gopeed/types` (dev only) | Official task model, 13 KB, no runtime cost | `@gopeed/rest` (no abort or timeout control) |
| Release parsing | `parse-torrent-title` | 24 KB, zero dependencies; resolution, codec, HDR, source from stream titles | `@ctrl/video-filename-parser` (154 KB), hand-written regexes |
| Packages | npm workspaces: `shared`, `server`, `web` | No extra tool in Docker or CI | pnpm, turborepo |

**Target versions** (npm registry, checked 2026-12-05; pinned in `package-lock.json` during P1):

| Package | Version | License |
| --- | --- | --- |
| fastify | 5.12.8 | MIT |
| @fastify/static | 11.0.0 | MIT |
| typebox | 1.4.8 | MIT |
| @fastify/type-provider-typebox | 6.3.0 | MIT |
| typescript (native compiler) | 7.0.2 | Apache-2.0 |
| tsx (dev runner and tests) | 4.23.15 | MIT |
| esbuild | 0.28.2 | MIT |
| cheerio | 1.2.0 | MIT |
| axios | 1.22.0 | MIT |
| crypto-js | 4.2.0 | MIT |
| parse-torrent-title | 3.0.1 | MIT |
| react | 19.3.1 | MIT |
| vite | 8.4.1 | MIT |
| tailwindcss + @tailwindcss/vite | 4.3.5 | MIT |
| @tanstack/react-query | 5.108.4 | MIT |
| @tanstack/react-router | 1.170.46 | MIT |
| @tanstack/router-plugin | 1.170.0 | MIT |
| @tanstack/react-virtual (only if the stream list needs it) | 3.14.32 | MIT || sonner | 2.0.8 | MIT |
| lucide-react | 1.88.0 | ISC |
| geist (fonts) | 1.9.2 | OFL-1.1 |

`@fastify/sse` (0.6.2) exists but is pre-1.0; writing to `reply.raw` stays the choice. `vaul` is skipped (last release December 2024); the mobile sheet is a Radix Dialog with a slide-up style.

---

## 3. Architecture

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- JSON + SSE :3000 --> API
  subgraph Aether container
    API[Fastify API<br/>static UI + /api]
    ENG[Plugin engine<br/>vm sandbox, 12 s timeout]
    CL[Service clients<br/>TMDB, Gopeed, Silo<br/>done watcher]
    DATA[(/app/data<br/>config.json, tasks.json,<br/>provider scripts)]
    API --> ENG
    API --> CL
    ENG --> DATA
    CL --> DATA
  end
  ENG --> NUV[Nuvio manifests<br/>+ provider sites]
  CL --> TMDB[TMDB API v3]
  CL --> GO[Gopeed :9999]
  CL --> SILO[Silo<br/>:8080 scan, :8096 items]
  GO -- writes --> MEDIA[(/mnt/hdd/media)]
  SILO -- reads --> MEDIA
```

### Repo layout

```text
aether/
├── shared/src/              # TypeBox schemas + inferred types
├── server/src/
│   ├── index.ts             # Fastify bootstrap, static UI, SPA fallback, shutdown
│   ├── config/store.ts      # config.json, env defaults, secret masking, atomic writes
│   ├── plugins/             # manifest sync, script cache, sandbox, runner
│   ├── services/            # tmdb, silo, gopeed, naming, lru
│   ├── routes/              # one file per API area
│   └── watcher.ts           # Gopeed done → Silo scan
├── server/test/             # node:test suites
├── web/src/                 # routes, components, hooks, logo
├── scripts/smoke.sh
├── docs/PLAN.md
├── Dockerfile, .dockerignore, docker-compose.yml, .env.example, README.md
└── .github/workflows/docker-publish.yml
```

---

## 4. Prior art and reuse

Aether reuses contracts, types and patterns from five projects and copies no GPL or AGPL code. Everything below was checked against upstream source on 2026-12-05.

| Source | License | What we take | What we leave |
| --- | --- | --- | --- |
| [Nuvio app](https://github.com/tapframe/NuvioMobile) `features/plugins/runtime/` | GPL-3.0 | The plugin runtime contract: wrapper, globals, `require()` aliases, `SCRAPER_SETTINGS`, manifest → script URL rules, result fields (§5) | QuickJS and the Kotlin bridges; no code copied |
| [nuvio-providers](https://github.com/yoruix/nuvio-providers) `main` | GPL-3.0 | Default manifest; provider scripts are downloaded at runtime, never bundled | The repo's own test harness (plain `require`, no sandbox) |
| [Gopeed](https://github.com/GopeedLab/gopeed) + [`@gopeed/types`](https://www.npmjs.com/package/@gopeed/types) 1.7.0 | GPL-3.0 / ISC | Typed task model (types only, zero runtime); the real request shape `{ req: { url, extra: { header } }, opts: { name, path } }`; batch filters `GET /api/v1/tasks?id=…`; native HLS and magnet support | `@gopeed/rest`: our thin client needs `AbortSignal` timeouts and must read `meta.res.size`, which its types get wrong |
| [Silo](https://github.com/Silo-Server/silo-server) | AGPL-3.0 | Native scan API `POST /api/v2/scan` with a `path` for a targeted subtree scan; Jellyfin-compatible `/Items` with `ProviderIds` for the library index; its [folder naming rules](https://siloserver.org/docs/media-folders), including optional `{tmdb-ID}` folder tags | Silo's own request system (it routes to Sonarr or Radarr plugins; a possible later integration, out of scope) |
| [Seerr](https://github.com/seerr-team/seerr) (Jellyseerr) | MIT | Availability pattern: sync the library index and match `ProviderIds.Tmdb` locally (it rescans recent items every 5 min); scroll-snap rail with prev/next buttons; TMDB poster sizes | Its app context, database and per-item jobs; components are rewritten small |
| [shadcn/ui](https://ui.shadcn.com) | MIT | Copy-in component pattern on Radix (Dialog, Tabs, Switch, Tooltip) | The CLI and any component we don't use |
| [`parse-torrent-title`](https://www.npmjs.com/package/parse-torrent-title) 3.0.1 | MIT | Resolution, codec, HDR and source parsing | — |

**Changes these findings forced**

- Gopeed's create body uses `opts`, not `opt`.
- Gopeed downloads HLS (VOD) and magnets natively, so neither needs a workaround.
- Silo has no `/Library/Refresh`. Aether calls `POST /api/v2/scan` with the new title's folder, so Silo scans one folder instead of the whole library.
- Silo cannot look up an item by TMDB id. Aether keeps a small local index instead (§6).

---

## 5. Nuvio plugin engine

The engine reproduces the contract of the official Nuvio app ([tapframe/NuvioMobile](https://github.com/tapframe/NuvioMobile), branch `cmp-rewrite`, `features/plugins/runtime/`). Nuvio runs each provider in a fresh QuickJS runtime; Aether runs it in a fresh `node:vm` context with the same globals, plus the Node built-ins some providers already expect. The default repo's `main` branch ships 29 scrapers, each ending in `module.exports = { getStreams }`.

**Manifest and cache** (matches `PluginRepository.kt`)

- A manifest needs `name`, `version` and a non-empty `scrapers[]`. Each scraper has `id`, `name`, `version`, `filename`, `supportedTypes`, `enabled`, `formats`, `logo`, and optional `hasSettings`, `disabledPlatforms`, `limited`.
- A manifest URL without `/manifest.json` gets it appended.
- Base URL = the manifest URL minus its query and `/manifest.json`. Script URL = `filename` when it is already `http(s)`, otherwise base + `/` + `filename`.
- Provider key = `<manifestUrl lowercased>:<id>`, as in Nuvio.
- Nuvio re-fetches scripts on every refresh. Aether caches them on disk at `/app/data/providers/<repoHash>/<id>.js` and re-downloads only on "Sync Providers" or a version change.
- A new provider starts with the manifest's `enabled` value.

**Sandbox contract** (matches `JsBindings.kt` and `PluginRuntime.kt`)

| Item | Nuvio app | Aether |
| --- | --- | --- |
| Wrapper | `var module={exports:{}}; var exports=module.exports;` + IIFE | Same, compiled once as a `vm.Script` |
| Entry | `module.exports.getStreams \|\| globalThis.getStreams` | Same |
| Identity and settings | `SCRAPER_ID`, `SCRAPER_SETTINGS` | Same; settings stored per provider in `config.json` |
| Web globals | `fetch`, `AbortController`, `URL`, `URLSearchParams`, `atob`, `btoa`, `TextEncoder`, `TextDecoder`, `crypto` (subset), `console`, `global`/`window`/`self` | Same, from Node's built-ins |
| Library globals | `cheerio`, `CryptoJS` | Same |
| Extras | — | `Buffer`, `setTimeout`/`clearTimeout`/`setInterval`/`clearInterval`, `WebSocket` (Node 22 built-in). Used by: `Buffer` → `netmirror`; timers → `4khdhub`, `dahmermovies`, `moviebox`, `streamflix`; `WebSocket` → `streamflix` |
| `require()` | `cheerio`, `cheerio-without-node-native`, `react-native-cheerio` → cheerio; `crypto-js`; else throws `Module 'x' is not available` | Same, plus `axios` and `url` (used by `myflixer-extractor`) |
| Timeout | 60 s per provider | 12 s per provider by default, configurable in Settings |
| Errors | Caught and logged; returns `[]` | Caught, sent as `provider:error`, run continues |

- No `process`, `fs`, or host `require`. String code generation is disabled in the context.
- Synchronous work (loading the script, the sync part of `getStreams`) has a 500 ms budget: a sync loop blocks the event loop, so it must stay far below the async timeout. Ending a run aborts its `fetch`/`axios` requests and clears its timers.
- `node:vm` is not a security boundary. Providers come only from manifests the owner adds; the README says so.
- `onSettings()` layouts are out of scope for v1. Settings are stored and injected, edited as JSON per provider.

**Result shape** (matches `parseJsonResults` in `PluginRuntime.kt`)

- Fields read: `url` (string or `{ url }`), `title` (falls back to `name`), `name`, `quality`, `size` (string), `language`, `provider`, `type`, `seeders`, `peers`, `infoHash`, `headers`, `subtitles[]`.
- Items without a non-blank `url` are dropped. An `infoHash` without a URL becomes a `magnet:` link.

**Execution and streaming**

- `GET /api/streams?tmdbId&type&season&episode` opens an SSE stream.
- Enabled providers for the media type start together, as Nuvio launches one coroutine per scraper.
- Events: `provider:start`, `provider:result`, `provider:error`, `provider:timeout`, then `done`.
- Normalized stream: `provider`, `resolution` (`4K`, `1080p`, `720p`, `480p`, `CAM`, `Unknown`, via `parse-torrent-title` on `quality`, `name`, `title`), `protocol` (`http`, `hls`, `torrent`), `size`, `seeders`, `headers`, raw `name` and `title`.
- Closing the connection aborts the run; late results are dropped.

**Licensing.** Nuvio and `yoruix/nuvio-providers` are GPL-3.0. Aether copies no code from either. It reimplements the documented runtime contract and downloads provider scripts at runtime, so it never redistributes them.

---

## 6. Integrations

Only the server calls external services. Secrets never reach the browser; the settings API returns them masked.

| Service | Calls | Auth |
| --- | --- | --- |
| TMDB v3 | `/trending/{movie,tv}/week`, `/{movie,tv}/popular`, `/search/multi`, `/{movie,tv}/{id}`, `/tv/{id}/season/{n}` | `api_key` query param |
| Gopeed | `POST /api/v1/tasks`, `GET /api/v1/tasks?id=…&status=…`, `PUT /api/v1/tasks/{id}/pause`, `PUT /api/v1/tasks/{id}/continue`, `DELETE /api/v1/tasks/{id}?force=…` (`true` only for unfinished tasks: a finished file is never deleted) | `X-Api-Token` when `GOPEED_APITOKEN` is set; none by default on the compose network |
| Silo native API (`:8080`) | `POST /api/v2/scan` with `{ path }` | `Authorization: Bearer sa_…` (admin API key) |
| Silo Jellyfin API (`:8096`) | `GET /Items?Recursive=true&IncludeItemTypes=Movie,Series&Fields=ProviderIds` (1,000-row pages); episodes via `GET /Items?ParentId=<seriesId>&IncludeItemTypes=Episode&Recursive=true` | `X-Emby-Token: sa_…` |

**Gopeed**

- Create body: `{ req: { url, extra: { header } }, opts: { name, path } }`. Responses are wrapped in `{ code, msg, data }`; a non-zero `code` is an error.
- Task fields read: `id`, `name`, `status` (`ready`, `running`, `pause`, `wait`, `error`, `done`), `progress.{downloaded, speed}`, `meta.res.size`, `meta.opts.path`, `createdAt`, `doneAt`.

**Silo**

- The library index is a `Set` of TMDB ids for movies and series, built from `ProviderIds.Tmdb`. It loads on first use, then refreshes after every scan and at most every 5 min. Episode sets load lazily when a series page opens.
- Scans are targeted: when a task reaches `done`, Aether posts the title's folder path (`/media/series/Show (2024)`). Gopeed and Silo mount the media at the same container path, so no path mapping is needed. If a path scan fails, Aether falls back to a scan of the whole library.
- A server watcher polls Gopeed every 10 s with one batched request for the tasks Aether created and has not seen finish. Finishes in the same folder within 30 s share one scan. Tracked task ids live in `/app/data/tasks.json`.

### Naming geometry

| Type | Directory | Filename |
| --- | --- | --- |
| Movie | `{MOVIES_ROOT}/{Title} ({Year})` | `{Title} ({Year}).{ext}` |
| Episode | `{SERIES_ROOT}/{Title} ({Year})/Season {SS}` | `{Title} - S{SS}E{EE}.{ext}` |

- Defaults `MOVIES_ROOT=/media/movies`, `SERIES_ROOT=/media/series` (the shared container path in Gopeed and Silo).
- Optional setting **Tag folders with TMDB id** (default off): `{Title} ({Year}) {tmdb-ID}`. Silo's scanner treats the tag as an exact match, which avoids wrong matches on remakes and same-name titles. Filenames never carry the tag.
- Sanitizing removes `/ \ : * ? " < > |` and control characters, collapses whitespace, trims trailing dots and spaces.
- Extension: HLS (`.m3u8`) → `.mp4`; otherwise `.mkv`/`.mp4` from the URL or the provider's `formats`; default `.mkv`.
- "Queue Full Season" runs providers per episode, two episodes at a time, picks the best stream per episode under the active filter (direct HTTP first, then highest resolution), and shows the list for review before sending.

---

## 7. User experience

The core flow takes three actions: **search → pick → send**.

| Route | Content |
| --- | --- |
| `/` | Search bar (`/` focuses it) and four rails: Trending Movies, Trending Series, Popular Movies, Popular Series; "In Silo" badges on posters |
| `/search?q=` | Multi-search grid, movie and tv only |
| `/movie/:id`, `/tv/:id` | Backdrop hero, poster, year, rating, overview; TV adds season tabs, per-episode badges, "Queue Full Season" |
| Stream inspector (detail page panel) | Live SSE list, provider status chips, filter pills `All · 4K · 1080p · Direct HTTP · Torrents`, sort by quality or size, **Send best** plus per-row send with path preview |
| Transfers drawer (global) | Progress, speed, ETA, pause/resume/remove; Active and Completed tabs; bottom sheet on mobile |
| `/settings` | Connection fields with Test buttons, media roots, manifest URLs, provider toggles, Sync Providers |

**Design tokens**

| Token | Value |
| --- | --- |
| Canvas | `#090A0F` |
| Surface | `#11131A` |
| Hairline | `1px solid rgba(255,255,255,0.08)` |
| Text | `#E6E8EE` primary, `#8A8F9C` muted |
| Accent | Indigo `#7C83FF`, silver `#C9CED8` |
| Type | Geist for UI, Geist Mono for badges, paths and sizes |

- Logo: a circle cut by an inclined orbit ellipse with a small star point; inline SVG and favicon.
- Responsive from 360 px to wide desktop. Skeleton loaders, not spinners. Empty states name the missing setting.

**Design canvas:** [Aether UI](https://claude.ai/artifact/AVVcZ4WvyvqQXTnDG7eCGe) — Discover, Title + Stream inspector (interactive), Transfers drawer, Mobile streams sheet.

**Interaction rules**

| Rule | Detail |
| --- | --- |
| One accent, fixed meanings | Indigo = action, selection, progress. Mint = already in Silo. Silver = neutral data. Amber only for `CAM` and errors. |
| Best match is one click | Streams are ranked: direct HTTP > HLS > torrent, then resolution, then a sane size, then headers present. The top row is marked **Best match**; **Send best** sits in the inspector footer (sticky on mobile). |
| See the path before sending | The inspector footer always shows the exact Silo path and filename for the selected episode. |
| Live without jumpiness | A thin bar shows providers answered (`23 of 27 · 3 timed out`). New rows slot into sorted order with a 150 ms fade; row heights are fixed, so nothing shifts under the pointer. |
| Status follows the file | Drawer chips run **Downloading → Scanning Silo → In Silo**. When a scan lands, the poster badge, the episode row and the hero chip all update from the same query cache. |
| Instant navigation | TanStack Router preloads a title's details on poster hover or focus; page changes use the browser's View Transitions with a CSS fade. No animation library. |
| Image loading | TMDB `w92` blurred placeholder first, then `w342` posters and `w1280` backdrops fade in; `loading="lazy"` below the fold. |
| Health at a glance | Header pills show Gopeed and Silo status; clicking one opens its Settings card with the failing check named. |
| Keyboard | `/` search, `j`/`k` move through episodes or streams, `Enter` sends the focused stream, `Shift+Enter` sends best, `t` toggles Transfers, `Esc` closes. |
| Accessibility | WCAG AA contrast on all text, 2 px indigo focus rings, ≥ 44 px touch targets, `prefers-reduced-motion` turns fades off. |
| Mobile | Streams open as a bottom sheet over the title. Filter pills scroll sideways, and Send best is a full-width button in thumb reach. |

---

## 8. Performance and memory budget

| Area | Budget | How |
| --- | --- | --- |
| Runtime image | Base image + < 10 MB app (P8 measured: 177 MB image, app ≈ 6 MB) | Bundled, minified server; static UI; no `node_modules` |
| Idle server memory | < 80 MB RSS (P1: 22 MB anonymous RSS; P8: 54 MiB cgroup memory after syncing 29 providers) | Lazy provider compile, bounded caches, source maps off by default (they cost ~64 MB) |
| Provider run | Script compiled once; context freed after each run (P8: 29 live providers peak at 103 MiB, back to 41 MiB after) | Cached `vm.Script`, fresh context per request |
| TMDB cache | ≤ 500 entries, 10 min TTL | Small in-house LRU (no dependency) |
| Silo index | One `Set` of TMDB ids + episode map, 5 min TTL | Refreshed on demand and after each scan |
| UI bundle | < 150 KB gzipped initial JS (P7: 128 KB) | Route-level code splitting; settings and drawer lazy |
| Images | TMDB `w342` posters, `w1280` backdrops, `loading="lazy"` | Sized `srcset`, no full-size originals |
| Polling | Drawer: 2 s while open; watcher: 10 s | Nothing polls when idle except the watcher |

---

## 9. API surface

All routes live under `/api`, return JSON (except SSE), and report failures as `{ error: { code, message } }`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | `{ status, version, uptime, providers: { total, enabled } }` |
| GET / PUT | `/api/settings` | Read (secrets masked) / partial update |
| POST | `/api/settings/test/:service` | Reachability check for `tmdb`, `gopeed`, `silo` |
| GET | `/api/tmdb/lists/:list` | `trending-movies`, `trending-tv`, `popular-movies`, `popular-tv` |
| GET | `/api/tmdb/search?q=` | Multi-search, movie and tv only |
| GET | `/api/tmdb/:type/:id` | Details and seasons |
| GET | `/api/tmdb/tv/:id/season/:n` | Episodes |
| POST | `/api/silo/lookup` | `{ items: [{ tmdbId, type }] }` → library flags |
| GET | `/api/silo/series/:tmdbId` | Episodes present in Silo, by season |
| POST | `/api/silo/scan` | `{ path? }` inside a media root; falls back to scanning every library |
| GET | `/api/plugins` | Repos, providers, state, last sync |
| POST / DELETE | `/api/plugins/repos` | Add / remove a manifest URL |
| POST | `/api/plugins/refresh` | Sync manifests and scripts |
| PATCH | `/api/plugins/:key` | `{ enabled }` |
| PUT | `/api/plugins/:key/settings` | Provider settings (`SCRAPER_SETTINGS`) |
| GET | `/api/streams` | SSE provider run |
| POST | `/api/downloads/preview` | Path and filename only |
| POST | `/api/downloads` | Create the Gopeed task |
| GET | `/api/transfers` | Normalized Gopeed tasks |
| POST | `/api/transfers/:id/:action` | `pause`, `resume`, `remove` |

---

## 10. Docker and deployment

**Dockerfile** (three stages on `node:22-alpine`):

1. `deps` — `npm ci` from the workspace lockfile, with an npm cache mount.
2. `build` — typecheck, bundle the server with esbuild, build the UI with Vite.
3. `runtime` — only `server/index.mjs` and `web/` are copied in; non-root `node` user, `VOLUME /app/data`, `EXPOSE 3000`, a `wget` health check.

**docker-compose.yml**

| Service | Image | Port | Mounts |
| --- | --- | --- | --- |
| aether | `ghcr.io/jemish54/aether:latest` | 3000 | `aether-data:/app/data` |
| gopeed | `liwei2633/gopeed:latest` | 127.0.0.1:9999 | `${MEDIA_ROOT}:${MEDIA_CONTAINER_ROOT}`, `./gopeed:/app/storage` |

- Silo is not in the stack: Aether is an add-on for the user's own Silo. `MEDIA_ROOT` and `MEDIA_CONTAINER_ROOT` (default `/mnt/media`, Silo's default) mean the same as in Silo's `.env`, so Gopeed writes where Silo scans; they also seed `MOVIES_ROOT`/`SERIES_ROOT`.
- Gopeed env (all optional; blank turns auth off): `GOPEED_USERNAME`, `GOPEED_PASSWORD`, `GOPEED_APITOKEN`, plus `PUID`/`PGID` for file ownership.
- First run: no `.env`. Aether redirects to the `/welcome` wizard until `setupComplete` is saved.
- Aether reaches Gopeed at `http://gopeed:9999`, and Silo at its published address (e.g. `http://<host>:8090`, Jellyfin API on `:8096`), or at `http://silo:8080` on a shared Docker network. The Jellyfin URL defaults to the Silo host on port 8096, so most setups set only `SILO_URL`.

**CI** — `.github/workflows/docker-publish.yml`: on push to `main`, Buildx + QEMU build `linux/amd64,linux/arm64`, push `latest` and the short SHA to GHCR with the GHA cache.

---

## 11. Phases and commits

Each phase runs on `phase/<n>-<name>`. I run the gate and share its output; on your OK I commit and fast-forward `main`. Nothing is pushed to GitHub before P9.

| Phase | Scope | Gate | Commit |
| --- | --- | --- | --- |
| P0 Toolchain | Repair Node / install Node 22; start OrbStack | `node -v` ≥ 22, `docker info` OK | — |
| P1 Scaffold | Workspaces, TS configs, TypeBox shared types, Fastify skeleton with `/api/health`, Vite + Tailwind v4 shell, logo, `.gitignore`, **Dockerfile + `.dockerignore`**, this plan | `npm run build` passes; `docker build` succeeds; container answers `/api/health` | `chore: scaffold workspaces, Dockerfile and build plan` |
| P2 Settings | Config store, env defaults, masking, settings routes, connection tests | Settings survive restart; no secret in responses or logs | `feat(server): settings store and settings API` |
| P3 Plugin engine | Manifest sync, script cache, toggles, sandbox, `require()` shim, SSE runner | 29 providers load; fixture streams over SSE; hanging fixture times out at 12 s | `feat(server): Nuvio plugin sync, vm sandbox and SSE stream runner` |
| P4 Catalog | TMDB client + LRU, Silo lookup and scan, naming builder | Naming tests pass; TMDB routes work with a key; Silo degrades cleanly | `feat(server): TMDB and Silo clients with Silo naming rules` |
| P5 Gopeed | Task create with headers, preview, transfers proxy, controls, done watcher | Mock-Gopeed tests confirm body, token, one scan per finish | `feat(server): Gopeed handoff, transfer controls and auto-rescan` |
| P6 Web: discovery | Shell, rails, search, detail, season picker, In Silo badges | `vite build` clean; renders at 375 px and 1440 px | `feat(web): discovery, search and detail views` |
| P7 Web: streams | Stream inspector, Send best, Queue Full Season, transfers drawer, settings | Fixture streams appear live; a send reaches mock Gopeed | `feat(web): stream inspector, transfers drawer and settings` |
| P8 Ship kit | docker-compose, `.env.example`, README, CI workflow, `scripts/smoke.sh` | Smoke test passes against the container | `build: compose stack, CI publish workflow and docs` |
| P9 Publish | `gh repo create aether --public --source=. --remote=origin --push` | `main` on GitHub; workflow run pushes `ghcr.io/jemish54/aether:latest` | — |

---

## 12. Risks and open questions

| Risk | Mitigation |
| --- | --- |
| Homebrew Node 26 is broken (`libllhttp.9.4.dylib` missing) | P0: `brew reinstall node`, or Node 22 via `fnm` |
| OrbStack daemon not running | P0: start OrbStack |
| Node 22 leaves LTS maintenance in April 2027 | `ARG NODE_VERSION` makes moving to Node 24 a one-line change |
| esbuild may fail to bundle a provider dependency cleanly | Mark that package external and copy only its production files into the runtime stage |
| Provider sites change or block requests | Smoke test uses a fixture provider; live results are reported, not required |
| `node:vm` is not a security boundary | Owner-added manifests only; non-root container; documented |
| Gopeed's HLS support is VOD only (no live, SAMPLE-AES or DRM) | Such failures show as Gopeed `error` in the drawer, with its message |
| Silo's Jellyfin layer is a subset (Jellyfin 12.1) | Only `/Items` reads are used; any failure hides badges instead of erroring |
| Silo scans need an admin `sa_` key and the `integrated` or `api` mode | The Settings "Test" button checks both and names the missing one |

**Open questions**

- Stay on Node 22 as specified, or start on Node 24 (Active LTS)?
- Publish under `jemish54` (the active `gh` account) rather than `solenyxstudio`?
- Turn on `{tmdb-ID}` folder tags by default? They make Silo matches exact, but differ from the plain `{Title} ({Year})` format in the brief.
