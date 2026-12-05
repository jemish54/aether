# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- First-run setup wizard at `/welcome`: connects TMDB, Gopeed and Silo step by step, tests each
  connection, syncs providers, and can be skipped or run again from Settings.

### Changed

- The compose stack starts with no `.env`. A one-shot `init` job creates Silo's secret key
  (loaded through `FILE__SECRET_KEY`) and the `movies/` and `series/` folders. Gopeed runs
  without credentials on the compose network, with its UI bound to `127.0.0.1`; all variables in
  `.env.example` are now optional overrides.
- Silo gets a 2-minute stop grace period for its bundled PostgreSQL, and its Jellyfin port can be
  changed with `SILO_JF_PORT` when a real Jellyfin already uses 8096.
- Existing installs keep working: a config saved before the wizard existed counts as set up.
- The TMDB cache is also capped at 16 MB of response text, not only at 500 responses. The
  "In Silo" index logs a warning when a library outgrows its 50,000-title limit.
- CI runs `scripts/compose-check.sh`: the compose stack must start with no `.env`, and Silo's
  generated key must pass the checks Silo's image runs before loading it.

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
