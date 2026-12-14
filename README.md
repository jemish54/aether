<p align="center">
  <img src="web/public/logo.png" width="72" height="72" alt="Aether">
</p>

<h1 align="center">Aether</h1>

<p align="center">
  Find a movie or episode, pick a stream, and it lands in your <a href="https://github.com/silo-server">Silo</a> library.<br>
  Self-hosted, single container, ~50 MB of memory at idle.
</p>

<p align="center">
  <a href="https://github.com/jemish54/aether/actions/workflows/docker-publish.yml"><img alt="CI" src="https://github.com/jemish54/aether/actions/workflows/docker-publish.yml/badge.svg"></a>
  <a href="https://github.com/jemish54/aether/pkgs/container/aether"><img alt="Image" src="https://img.shields.io/badge/ghcr.io-jemish54%2Faether-7c83ff"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-c9ced8"></a>
</p>

> **Status: early (0.1).** Aether works end to end, but expect rough edges and breaking changes before 1.0.
> Feedback and bug reports are welcome.

---

Aether puts three tools in one flow: **TMDB** for discovery, **Nuvio provider plugins and Stremio addons** for streams, and **Gopeed** for downloads. It names every file the way **Silo** expects, then asks Silo to rescan once the download finishes.

```
search → pick an episode → Send best → Gopeed downloads → Silo rescans → "In Silo"
```

## Features

- **Discover and search.** Trending and popular rails, live search (press `/`), and title pages with season tabs. Every poster, episode and hero shows an **In Silo** badge.
- **A home page that is yours.** **Customize** lets you drag rows into order and add rows from a catalogue of 91 ready-made ones (genres, moods, decades, world cinema, charts), or build your own from filters (genre, year, language, region such as streaming in India, length, studio, keyword, person), a saved search, a public TMDB list, or a hand-picked list you fill yourself. The layout is kept in `/app/data/home.json`.
- **Provider sources.** Add any Nuvio repository or Stremio addon by its manifest URL (a `stremio://` install link works too). Aether reads the manifest to tell which kind it is. Nuvio scrapers run in Aether's sandbox. Stremio addons are asked over their HTTP API by IMDb id (looked up from TMDB), or by TMDB id for addons that only take those. Torrents from addons keep their file index, so a season pack downloads only the episode you picked. Results from every source are deduplicated: the same torrent (by info hash) or the same link from a second provider shows once, credited **+1**. Each provider keeps its 25 best streams per resolution, because torrent addons answer with hundreds. CloudStream extensions are not supported: they are compiled Android (Kotlin) plugins that cannot run in a Node container.
- **Stream inspector.** All providers run in parallel and results stream in as they arrive, with a 12 s per-provider timeout. You can filter by 4K, 1080p, Direct HTTP, HLS or Torrents and sort by best match, quality or size. The top row is the **Best match**: direct HTTP beats HLS, which beats torrents, then resolution, then size, and CAM always ranks last.
- **Checked links.** Each row shows the audio languages from the release name. Direct links are checked during the search for their exact size, and links that turn out to be web pages or dead are marked and never picked as Best match.
- **Web pages resolved to files.** When a provider gives a landing page instead of a file, Aether looks behind it without running scripts. It follows redirects, a file URL carried in the link (`?link=…`, plain or base64), meta refresh and script redirects, and download links in the page. A result is accepted only once a range request proves it is a video file. These rows show **From page**. Pages that need a captcha, a countdown or a real browser stay marked **Web page**, and Aether refuses to send them rather than let Gopeed save the HTML.
- **One-click send.** Shows the exact Silo path before you send. Request headers such as Referer and User-Agent go to Gopeed with the task. HLS saves as `.mp4`.
- **Download a series in one click.** A server-side batch finds the best stream for every episode that isn't already in Silo or sent, following your rules for quality, size, language and sources, and keeps retrying broken links until each episode has a working one. Customize the rules per batch or save them as your default.
- **Download a film the same way.** One click follows your rules (quality, size, language, sources) and keeps retrying broken links; Customize changes them. If only the size limit is in the way, Aether says how far to raise it.
- **A rich detail screen** for movies, series and anime: trailer, cast, crew, facts, themes and recommendations.
- **Transfers drawer** (press `t`). One card per title, from asked-for to *In Silo*: a series has a bar split by stage, a film or file has four steps with progress and ETA. Titles that need you (a link that will not work, a size limit in the way, a failed download) come first, then those in progress, then a short list of what just finished. Open a card for per-episode cells, batch controls and the downloads themselves, with pause, resume and delete. The stages are **Finding → Downloading → Landing → In Silo**. Deleting an unfinished or failed download removes the Gopeed task, its partial file and Aether's record. **Clear failed** does that for every failed download at once. Removing a finished task never deletes the file.
- **Guided setup.** A first-run wizard connects TMDB, Gopeed and Silo, testing each one as you go. No `.env` editing.
- **Settings in the UI.** Connection tests, masked secrets, the library layout with a live path preview, provider sources (Nuvio repositories and Stremio addons), and per-provider toggles. A configured addon URL can hold API keys (a debrid key in Torrentio's, for one), so its path is shown redacted.
- **Installable Web App (PWA).** Web app manifest, sized and maskable icons, safe-area layout, and a service worker that caches the app shell while keeping `/api/*` requests live. Serve behind HTTPS (or `localhost`) for browser install prompts and offline shell caching.

## Quickstart

Aether is an add-on for a [Silo](https://github.com/silo-server) server you already run; it doesn't install Silo. The compose file starts **Aether** and **Gopeed**.

Requirements: Docker with Compose, and a running Silo with libraries for a movies folder and a series folder.

```sh
mkdir aether && cd aether
curl -fsSLO https://raw.githubusercontent.com/jemish54/aether/main/docker-compose.yml

# Only if your Silo uses other media paths: copy these two lines from Silo's .env.
cat > .env <<'EOF'
MEDIA_ROOT=/mnt/hdd/media          # host folder with movies/ and series/
MEDIA_CONTAINER_ROOT=/mnt/media    # where Silo's container sees it (Silo's default)
EOF

docker compose up -d
```

Then open Aether at `http://<host>:3000`. A setup wizard walks you through each connection and tests it as you go:

1. **Discovery.** Paste your own free [TMDB API key](https://www.themoviedb.org/settings/api).
2. **Downloads.** Gopeed is already filled in (`http://gopeed:9999`). Press **Test and continue**.
3. **Library.** Enter Silo's address as Aether reaches it, e.g. `http://192.168.1.10:8090`. In Silo, go to **Admin → API keys**, create a key (`sa_…`), and paste it in. The movie and series folders are filled in from `MEDIA_CONTAINER_ROOT`.
4. **Providers.** The default Nuvio provider repository syncs on its own. You can add more Nuvio repositories or Stremio addons later in Settings.

Every step can be skipped and finished later in **Settings**, which also has **Run guided setup again**. Then search for something, pick an episode, and press **Send best to Gopeed**.

### Media paths: the one thing to get right

Gopeed saves a file at a path, then Aether asks Silo to scan that same path. So **Gopeed must mount your media at the same container path as Silo**:

```
host  /mnt/hdd/media/movies/Dune (2021)/Dune (2021).mkv
        ├─ Gopeed writes  /mnt/media/movies/Dune (2021)/…   (MEDIA_ROOT → MEDIA_CONTAINER_ROOT)
        └─ Silo scans     /mnt/media/movies/Dune (2021)/…   (Silo's own mount of the same folder)
```

Using the same `MEDIA_ROOT` and `MEDIA_CONTAINER_ROOT` as Silo's `.env` gets this right. Gopeed writes as root by default. To keep files owned by your media user, set `PUID` and `PGID`, as long as that account can write to the folder.

### Sharing a Docker network with Silo (optional)

By default Aether reaches Silo through the host, at Silo's published port. If both run on one Docker host, you can join Silo's network instead and use `http://silo:8080` (and `http://silo:8096`). Add this to `docker-compose.yml`, with the network name from `docker network ls`:

```yaml
services:
  aether:
    networks: [default, silo]
networks:
  silo:
    external: true
    name: <silo's network>
```

## Updating

Every push to `main` publishes `ghcr.io/jemish54/aether:latest`. To update:

```sh
cd aether
docker compose pull        # new Aether and Gopeed images
docker compose up -d       # recreates only the containers whose image changed
docker image prune -f      # optional: remove the old images
```

Settings, providers and tracked downloads live in the `aether-data` volume, so they survive updates. When a release changes `docker-compose.yml`, download it again before `pull` (check [CHANGELOG.md](CHANGELOG.md)). Silo is updated on its own, the way you installed it.

To pin a version instead of following `latest`, use the image tag of a commit, such as `ghcr.io/jemish54/aether:sha-6544e97`.

## Library layout

Silo identifies titles from folder names, so Aether writes exactly this layout:

```
{moviesRoot}/{Title} ({Year})/{Title} ({Year}).{ext}
{seriesRoot}/{Title} ({Year})/Season {SS}/{Title} - S{SS}E{EE}.{ext}
```

- These characters are removed from names: `/ \ : * ? " < > |`, plus control characters and trailing dots.
- `.ext` is `.mp4` for HLS. Otherwise it comes from the URL or title, defaulting to `.mkv`. Torrents keep their own file names inside the title folder.
- With **Tag folders with the TMDB id** on, title folders get ` {tmdb-603}` so Silo matches the exact title.
- When a download finishes, Aether asks Silo to scan the title folder. If that Silo build can't scan by path, it scans every library instead. Episodes that finish together trigger one scan.

## Configuration

Nothing is required: everything can be set in the setup wizard or in **Settings**. Environment variables only pre-fill those settings on the first start. After that, the UI is the source of truth, stored in `/app/data/config.json` (mode 600).

| Variable | Default | Purpose |
| --- | --- | --- |
| `TMDB_API_KEY` | — | TMDB v3 API key or v4 read access token |
| `GOPEED_URL` | — | Gopeed base URL, e.g. `http://gopeed:9999` |
| `GOPEED_TOKEN` | — | Gopeed API token (`GOPEED_APITOKEN` on the Gopeed side) |
| `SILO_URL` | — | Silo native API (scans), e.g. `http://192.168.1.10:8090` |
| `SILO_JELLYFIN_URL` | Silo host on `:8096` | Silo's Jellyfin-compatible API ("In Silo" lookups) |
| `SILO_API_KEY` | — | Silo admin API key (`sa_…`) |
| `MOVIES_ROOT` | `/mnt/media/movies` | Movie folder, as Gopeed and Silo see it |
| `SERIES_ROOT` | `/mnt/media/series` | Series folder, as Gopeed and Silo see it |
| `TAG_TMDB_FOLDERS` | `false` | Append `{tmdb-ID}` to title folders |
| `PROVIDER_TIMEOUT_MS` | `12000` | Per-provider timeout (2000–120000) |
| `PROVIDER_CONCURRENCY` | `64` | Providers a search runs at once; the rest queue (1–512) |
| `NUVIO_MANIFEST_URLS` | yoruix/nuvio-providers | Comma-separated provider sources: Nuvio repository or Stremio addon manifests |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Listen address |
| `DATA_DIR` | `/app/data` | Settings, provider scripts, tracked tasks |
| `LOG_LEVEL` | `info` | `fatal` … `trace`, or `silent` |

The compose file adds `MEDIA_ROOT` and `MEDIA_CONTAINER_ROOT` (which also set `MOVIES_ROOT` and `SERIES_ROOT`), Gopeed's `PUID`/`PGID`, port overrides, and optional Gopeed credentials (`GOPEED_API_TOKEN`, `GOPEED_USERNAME`, `GOPEED_PASSWORD`). Gopeed runs without credentials by default because only Aether reaches its API, over the compose network, and its web UI is published on `127.0.0.1` only. Set the credentials before you publish Gopeed's port on your network. See [`.env.example`](.env.example).

## Architecture

```mermaid
flowchart LR
  UI[React UI<br/>TanStack Router + Query] -->|JSON / SSE| API[Fastify server]
  API --> TMDB[(TMDB)]
  API --> VM[Provider sandbox<br/>node:vm, 12 s timeout]
  VM --> Sites[(Stream sites)]
  API -->|create, poll, control| Gopeed
  API -->|lookups :8096 / scans :8080| Silo
  Gopeed -->|writes| Media[(/media)]
  Silo -->|reads| Media
```

- **One process, one port.** Fastify serves the API and the built UI. The server is bundled with esbuild into one file, and the image ships no `node_modules`.
- **Stremio addons** run nowhere inside Aether: the server only fetches their stream lists. Links on an addon's own host (often debrid resolve endpoints) are never opened by the link checker, only by an actual download.
- **Nuvio providers** are JavaScript plugins. Each run gets a fresh `vm` context with `fetch`, `axios`, `cheerio`, `crypto-js` and a `require` shim. String code generation is off, synchronous work is capped at 500 ms, a response a provider reads is cut off past 16 MB, and every run has its own abort signal and timer cleanup.
- **Many repos.** When repos carry copies of the same scraper (same id), only one copy runs: the one that last found streams, else the newest version, else the first repo. The others show as **duplicate** in Settings and are backups: when the running copy finds nothing (no streams, an error or a timeout), the next copy is tried in the same search, and a backup that delivers runs first from then on. Version numbers from different authors are not comparable: NuvioHub's newest HDHub4U copy finds nothing while an older one works. A search runs up to 64 providers at once (`PROVIDER_CONCURRENCY`) and queues the rest, each timed from its own start. A Nuvio repo you add starts switched off, with one switch to turn the whole repo on.
- **Only the server talks to upstreams.** Secrets never reach the browser: the settings API returns them masked, and logs redact auth headers.
- **Bounded memory.** Nothing grows with uptime:
  - TMDB responses are cached for 10 minutes, up to 500 responses or 16 MB of response text, whichever comes first.
  - The "In Silo" index maps TMDB ids to Silo items, about 100 bytes per title. It is rebuilt every 5 minutes and after each scan, and holds up to 50,000 titles (a warning is logged past that).
  - Provider scripts are compiled once and reused, one per enabled provider. Each run gets a fresh sandbox that is released when it ends, and no response it reads may pass 16 MB.
  - Gopeed is polled only while an Aether task is unfinished.

Measured on the published image: **54 MiB** at idle with 29 providers synced, and a **103 MiB** peak while all 29 run for one title.

Memory during a search depends on the providers you enable, because some are heavy by design. Some Turkish "M3U list" providers download a 7.5 MB catalogue playlist on every search and split it into hundreds of thousands of strings. With all 15 repos of the [NuvioHub plugin library](https://nuvio-plugin-library.vercel.app/) enabled (253 providers), six searches in a row peaked at **~630 MiB** and settled at ~470 MiB, about 21 s per search. A 384 MB limit is too small for that: Node's heap ran out on the second search. The compose file sets **1 GB** as a ceiling. It is not reserved, so a small setup still uses ~70 MB.

The design and phase plan is in [`docs/PLAN.md`](docs/PLAN.md).

## Keyboard

| Key | Action |
| --- | --- |
| `/` | Search |
| `j` / `k` | Next / previous episode, or stream when the inspector has focus |
| `Enter` | Send the selected stream |
| `Shift` + `Enter` | Send best |
| `t` | Toggle Transfers |
| `Esc` | Close the drawer or clear the search |

## Development

```sh
nvm use               # Node 22
npm ci
npm run dev:server    # API on :3000 (tsx watch)
npm run dev:web       # UI on :5173, proxies /api
npm run typecheck && npm test && npm run build
scripts/smoke.sh http://127.0.0.1:3000
scripts/compose-check.sh   # Docker: no .env needed, Gopeed and Aether agree on media paths
```

The workspaces are `shared` (TypeBox schemas and types shared by both sides), `server` (Fastify) and `web` (React 19, Vite, Tailwind 4).

## Security notes

- Aether has no login of its own. Keep it on a trusted network, or put it behind a reverse proxy with authentication.
- Provider plugins run third-party code in a `node:vm` sandbox. That limits what a plugin can reach, but it is not a security boundary. Only add repositories you trust.
- A remove from Aether deletes files only for unfinished downloads. Silo scans are accepted only for paths inside the configured media roots.

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and
please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security issues privately as described
in [SECURITY.md](SECURITY.md). Release notes are in [CHANGELOG.md](CHANGELOG.md).

## Disclaimer

Aether is a personal media organizer. It does not host, store, index or distribute any media, and it
ships with no streaming sources of its own. Stream links come from third-party provider repositories
and addons that you choose to add, and downloads are performed by your own Gopeed instance.

You are responsible for how you use it. Only download content you have the right to access under the
laws of your country, and respect the terms of the services you connect. The authors do not endorse
or encourage copyright infringement and accept no liability for misuse.

## Acknowledgements

<img src="https://www.themoviedb.org/assets/2/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg" height="14" alt="TMDB">
This product uses the TMDB API but is not endorsed or certified by TMDB.

- [TMDB](https://www.themoviedb.org) for metadata and artwork.
- [Gopeed](https://github.com/GopeedLab/gopeed) for downloads, and [Silo](https://github.com/silo-server) for the library.
- The [Nuvio](https://github.com/tapframe/NuvioMobile) provider format. Aether implements the same plugin
  contract independently and contains no Nuvio code.
- The [Stremio addon protocol](https://github.com/Stremio/stremio-addon-sdk/tree/master/docs). Aether is a
  client of addons' public HTTP API and contains no Stremio code.
- Aether is not affiliated with TMDB, Gopeed, Silo, Nuvio, Stremio or Jellyfin.

## License

[MIT](LICENSE) © jemish54
