# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Transfers shows each title's journey, in one list.** The Active, Batches and Completed tabs are gone. Every title has one card, from asked-for to *In Silo*: a series shows a bar split by stage (Finding, Downloading, Landing, In Silo) with a count for each, and a film or file shows four steps with its progress and time left. **Needs you** comes first (a link that will not work, a size limit in the way, a failed download or scan), its cards open with the reason and the buttons to fix it. **In progress** follows, then **Just finished** as quiet one-line rows (five, with *Show all*) that you can **Remove from list** (the files stay). Open a card to see each season's episodes as coloured cells, who is working on them (Aether finding, Gopeed downloading, Silo scanning), the batch controls and any downloads sent by hand. A link at the bottom goes to Cleaner.
- **A Cleaner page for what you have watched.** **Cleaner** in the header lists everything on the movies and series folders straight from the disk, so files Aether never downloaded (copied in, or added by another tool) show up beside the ones it did, marked *outside Aether*. Tabs split movies, series and anime (found through TMDB, with posters), and you can filter by name, sort by size or age, and show only what Aether did not download. Tick whole titles, or open one and tick a season or single episodes, then **Delete…** removes the files from the disk, tells you how much space it freed and asks Silo to rescan. It can also clear Gopeed's finished-download records for what you deleted.
  - **Deleting keeps the rest of Aether in step.**
    - **Download batches:** deleting a whole series removes its batch. Deleting a season or single episodes marks them *Deleted from the library* in the batch (**Retry** brings one back), and stops any of those episodes still waiting for a link, so nothing is fetched again behind your back. The confirm step says how many episodes that stops before you press Delete. Batches are matched by TMDB id (from the folder's `{tmdb-…}` tag or TMDB), or by name and year when a folder has neither; a film never touches a series batch.
    - **Silo:** after the rescan the dialog stays open and asks Silo every few seconds whether it still lists what you deleted, and says when it no longer does. If it still lists it after 45 seconds, **Rescan all of Silo** scans every library. Aether's own "In Silo" badges are refreshed straight away instead of up to five minutes later. A title with no TMDB id cannot be checked, and the dialog says so.
  - **Built to be hard to misuse.** Only paths inside the two media folders can be deleted, never the folder itself. Links are never followed and a path that resolves outside is refused. A file Gopeed is still downloading is refused. A title folder is tidied away only when nothing but artwork, subtitles and metadata is left in it.
  - **Needs the disk mounted in Aether.** The compose file now mounts the media folder into Aether at the same path as Gopeed and runs Aether as the same account (`PUID`/`PGID`, root by default), because deleting needs write access. If you run Aether another way, mount the media at the paths in Settings and make sure its user can write there; the page says when it cannot see or change a folder.
- **"Only these languages" is now strict.** With it on, a batch skips streams that do not name the audio you chose, as well as streams in other languages, so an unlabeled Chinese release no longer slips through a Hindi batch. Multi-audio releases are still allowed; "Dual audio" is skipped because it does not say which languages.
- **A full detail screen.** Movie and series pages now show the certification, an *Anime* chip, vote count, original title and who made it and who stars. Below the episodes: a trailer (loads only when you click it), cast, a facts grid (status, languages, countries, studios, networks, budget, revenue, collection, seasons, next episode), crew, themes and *More like this*.
- **Film downloads with the same rules.** **Download movie** on a film's page starts a download that follows your saved rules and keeps trying until a link works, and **Customize** changes them first: quality range, file size (steps up to 30 GB, since a film is one big file), audio languages in order, sources and seeders, words to prefer or avoid (tap HDR, HEVC, Remux, Atmos, BluRay or WEB-DL; avoid hardsub, dubbed, 3D) and how often to retry. Presets: Balanced, Small file, 1080p and 4K. Films keep their own saved rules, apart from series (a film starts at up to 8 GB, an episode at 3 GB). Films appear in Transfers like series do.
  - **When only the size limit is in the way**, the card says what the smallest limit that would let a stream through is, with an **Allow up to 6.2 GB** button. It works for episodes too.
  - **My rules** is a new filter in the stream list of any film or episode: it shows just what a one-click download would accept.
- **Series batch downloads that keep trying.** **Download series** on any series or anime page starts one batch with your saved rules. **Customize** sets them per batch: seasons, specials or an episode range; skip episodes already in Silo, not yet aired or already downloading; lowest and highest quality; best picture or smallest file; a maximum and minimum size per episode; languages in the order you prefer (or only those); sources and minimum seeders; one source per season for consistent releases; words to prefer or avoid; and how often to retry and when to give up. Presets (Balanced, Small files, Best quality, Anime subbed, Anime dub first) and *Remember these rules* set the default. The batch runs on the server, so it carries on with the browser closed and after a restart (`/app/data/batches.json`, `batch-defaults.json`).
  - **Broken links are retried.** An episode with no working link waits and tries again with a growing delay (up to six times your interval) until one works, or until your give-up limit. A link that fails to download is remembered as bad and the next best one is tried. Transfers shows every episode's state, why one is waiting, and offers Pause, Resume, Retry now, Cancel and Remove.
  - This replaces the old browser-side *Queue season* button.
- **A home page you arrange yourself.** **Customize** opens a panel beside the page (a sheet on phones) while the page updates live behind it. Everything saves as you go, and removing a row or resetting offers **Undo**.
  - **Your rows:** drag rows into order (touch and keyboard work too), hide or show them, rename them, edit them or remove them. Hovering a row in the panel lights it up on the page.
  - **Add rows:** 91 ready-made rows in eight categories (popular, charts, now showing, moods, movie genres, series genres, around the world, decades), with search, category filters and cover cards that show a fan of the row's posters. Rows already on your page show a tick; the tick removes them.
  - **Build your own:** a *filter* row (movies or series, up to three genres, order, a year range, original language, rating floor, any of several studios or keywords, and people for movies, with name suggestions from TMDB and a live preview), a *search* row, a public *TMDB list* by link or number, or a *hand-picked* row you fill from a search box in the panel.
  - **Region and more filters:** a filter row can be limited to titles *made in* a country, *streaming in* a country (optionally only on chosen services such as Netflix or Hotstar, and only as subscription, free, with ads, rent or buy), or *in cinemas* there (movies). It can also set a length (a film's or an episode's), leave genres out (tap a genre twice) and, for series, pick still running, finished or cancelled. There are new ready-made rows, such as *Popular in India*, *Made in India* and *New in Indian Cinemas*. TMDB has no popularity chart per country, so *Popular* stays its worldwide score, narrowed to the region (the editor says so). Rows saved before this keep working.
  - **Add to list** on every movie and series page puts a title in any hand-picked row or starts a new one.
  - Rows live in `/app/data/home.json`. New TMDB charts: top rated, in theatres, coming soon, airing today and on the air.
- **Progressive Web App (PWA)** support: web app manifest (`manifest.webmanifest`), resized `192 px`, `512 px`, maskable and Apple touch icons, iOS standalone metadata, safe-area inset padding, a header/Settings install option, and a service worker (`sw.js`) that caches the app shell and hashed assets while keeping `/api/*` requests strictly network-only.
- Text cut to fit is never lost: release names, titles, file names, save paths, source
  addresses and source errors get a **more** control when they don't fit. It unfolds the full
  text in place, wrapped, with Copy (where the browser blocks the clipboard, Copy selects the
  text and says which keys copy it). File names and paths are cut in the middle so the
  extension or last folder stays visible. In the stream list, `o` unfolds the focused row.
- **Stremio addons as provider sources**, next to Nuvio repositories. Paste any addon manifest
  URL, or a `stremio://` install link, where repositories are added. Aether reads the manifest to
  tell the kinds apart. Addons are asked by IMDb id (from TMDB) or TMDB id, and their torrents
  keep their file index: Gopeed downloads only that file (`selectFiles`), so a season pack
  yields just the episode. Seeders, sizes, file names and proxy headers come from the addon's
  stream objects. Links on an addon's own host are never link-checked, since they may be debrid
  resolve endpoints. Configured addon URLs are shown with their path redacted (they can hold API
  keys).
- Streams are deduplicated across all sources: the same torrent (info hash) or link from a
  second provider is credited on the first (**+1** on its provider badge) instead of listed
  twice. When the second copy names the file inside a torrent and the first did not, the file
  index is kept.
- **Many-repo setups** (tested with all 15 repos of the NuvioHub plugin library, 253 providers):
  - Copies of one scraper across repos (same id) run once: the copy that last found streams, else
    the newest version, else the first repo. Settings marks the others **duplicate**. They are
    backups: when the running copy finds nothing (no streams, an error or a timeout), the next
    one is tried in the same search, and a backup that delivers runs first from then on.
    NuvioHub's repos hold 31 such copies; of its four HDHub4U copies only an older one works.
  - A search runs up to 64 providers at once (`PROVIDER_CONCURRENCY`) and queues the rest, each
    timed from its own start. Searches with ~30 providers are unchanged.
  - A Nuvio repo added in Settings starts switched off, and each source has one switch to turn
    all its providers on or off.
  - A provider can read at most 16 MB per response. One NuvioHub plugin fetched whole video files
    to "probe" its links.
- Each provider keeps its best 25 streams per resolution, in its own ranking (torrent addons
  answer with hundreds).
- Stream rows show audio languages, read from each release name (e.g. `[Hindi … + English …]`).
- Direct links are checked while a search runs, with one 1-byte range request each: streams get
  their exact size, and links that turn out to be web pages or dead are marked and skipped by
  Best match and Queue season. Hosts are checked one link at a time and left alone after a 429
  or 403.
- Web pages behind stream links are looked behind for the file. Many providers (4KHDHub's
  HubCloud links, for one) hand out a landing page, not a file. While a search runs, and again
  when a stream is sent, Aether follows redirects, a target carried in the URL (`?link=…`, plain
  or base64), meta refresh and script redirects, and video or download links in the page. A
  candidate is accepted only once a 1-byte range request proves it is a video file. Resolved
  rows show **From page** and use the file's exact size, and a send finds the file again if its
  link has expired. Pages that need a captcha, a timer or a browser stay marked **Web page**, and
  sending one is refused with a clear message instead of Gopeed saving the HTML. Links inside a
  page are never followed to private or local addresses.
- Transfers: **Clear failed** deletes every failed download at once.
- First-run setup wizard at `/welcome`: connects TMDB, Gopeed and Silo step by step, tests each
  connection, syncs providers, and can be skipped or run again from Settings.

### Fixed

- Deleting a download clears everything for it: the Gopeed task, its partial file and Aether's
  record, also when the task is already gone from Gopeed. The delete confirmation no longer
  disappears on focus changes (it could vanish before the tap landed on phones). It stays until
  answered or for six seconds, and has a cancel button.
- Phones: no page scrolls sideways any more. Settings fields and example paths stay inside their
  cards, and poster labels no longer stretch the home page. Stream rows wrap their badges so
  provider, size and languages stay visible, filters wrap, paths wrap instead of being cut, and
  tapping an episode scrolls to its streams. The Transfers button shows a download icon when idle
  and keeps its name for screen readers.

### Changed

- The compose memory limit is **1 GB** (was 384 MB). It is a ceiling, not a reservation: a
  default setup still uses ~70 MB at idle. Large setups need the room: with all NuvioHub repos,
  some providers download multi-megabyte playlists on every search, and a 384 MB container ran
  out of heap on the second search (searches peaked at ~630 MB).
- **Silo is no longer part of the compose stack.** Aether is an add-on for a Silo server you
  already run: `docker-compose.yml` starts Aether and Gopeed only, with no `.env` needed.
  `MEDIA_ROOT` and `MEDIA_CONTAINER_ROOT` mean the same as in Silo's `.env` and keep Gopeed's
  mount and Aether's library folders on the paths Silo scans.
- The default library folders are `/mnt/media/movies` and `/mnt/media/series`, matching Silo's
  default `MEDIA_CONTAINER_ROOT`. Existing installs keep their saved folders.
- Gopeed runs without credentials on the compose network, with its UI bound to `127.0.0.1`, and
  takes `PUID`/`PGID` for file ownership. All variables in `.env.example` are optional.
- Existing installs keep working: a config saved before the wizard existed counts as set up.
- The TMDB cache is also capped at 16 MB of response text, not only at 500 responses. The
  "In Silo" index logs a warning when a library outgrows its 50,000-title limit.
- The image builds once on the CI runner's own platform, without CPU emulation, so CI is about
  twice as fast.
- CI runs `scripts/compose-check.sh`: the stack must start with no `.env`, and Gopeed's media mount
  must match Aether's library folders.

## [0.1.0] - 2026-12-05

First public release.

### Added

- Discover rails, live search, and movie and series pages from TMDB, with "In Silo" badges from
  Silo's Jellyfin-compatible API.
- Nuvio provider repositories: sync, per-provider toggles, and a `node:vm` sandbox that streams
  results over server-sent events with a per-provider timeout.
- Stream inspector with filters, sorting, a ranked Best match, and the exact Silo path before sending.
- Gopeed handoff with request headers, Queue season, and a transfers drawer with pause, resume and
  remove (finished files are never deleted).
- Automatic Silo scan of the title folder when a download completes, debounced per folder.
- Settings UI with connection tests and masked secrets; environment variables seed the first start.
- Single multi-arch container image (`linux/amd64`, `linux/arm64`), docker-compose stack with Gopeed
  and Silo, and a smoke test.

[Unreleased]: https://github.com/jemish54/aether/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/jemish54/aether/releases/tag/v0.1.0
