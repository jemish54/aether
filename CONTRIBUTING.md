# Contributing to Aether

Thanks for helping. Aether aims to stay small, fast and easy to self-host, so please read the
principles below before starting on a large change.

## Principles

- **One container, one port, low memory.** Aether idles around 50 MB. New dependencies need a
  clear reason, and server code is bundled into one file.
- **Only the server talks to upstreams.** Secrets never reach the browser or the logs.
- **Silo's naming rules are a contract.** Any change to paths or file names needs tests in
  `server/test/naming.test.ts`.
- **Three actions:** search, pick, send. A UI change should keep that flow short.

For anything bigger than a bug fix, open an issue first so we can agree on the approach.

## Development setup

Requirements: Node.js 22.12 or newer (`nvm use` reads `.nvmrc`), and Docker for image checks.

```sh
npm ci
npm run dev:server    # API on http://localhost:3000 (tsx watch)
npm run dev:web       # UI on http://localhost:5173, proxies /api
```

With no `TMDB_API_KEY` the UI shows a "Setup needed" notice. Add a free key from
[themoviedb.org](https://www.themoviedb.org/settings/api) in **Settings**. Gopeed and Silo are optional
for most UI work.

## Repository layout

| Path | What lives there |
| --- | --- |
| `shared/` | TypeBox schemas and types used by both the server and the UI |
| `server/src/routes/` | HTTP routes (Fastify) |
| `server/src/services/` | TMDB, Silo, Gopeed clients, naming rules, transfer watcher |
| `server/src/plugins/` | Nuvio provider sync, `node:vm` sandbox, SSE runner |
| `web/src/routes/` | Pages (TanStack Router, file-based) |
| `web/src/components/` | UI components (Tailwind CSS v4) |
| `docs/PLAN.md` | Design notes, API surface, performance budget |

## Before you open a pull request

```sh
npm run typecheck
npm test
npm run build
```

- Add or update tests for server behavior. Tests use `node:test` and run against fake upstream
  servers (see `server/test/helpers.ts`), never real services.
- Keep secrets, real tokens and personal paths out of code, tests and screenshots.
- UI changes: include a screenshot at desktop width and at 390 px.
- Keep pull requests focused. One fix or feature per PR is easiest to review.

## Commit messages

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
feat(web): show provider latency in the inspector
fix(server): keep masked secrets on partial settings updates
docs: explain the Silo API key setup
```

Common types: `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `build`, `ci`, `chore`.
Scopes: `server`, `web`, `shared`.

## Provider plugins

Aether runs Nuvio-compatible provider repositories but does not ship or maintain providers. Issues
about a specific provider returning no streams belong with that provider's repository.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
