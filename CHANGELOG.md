# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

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
