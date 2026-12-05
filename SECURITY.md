# Security Policy

## Supported versions

Aether is pre-1.0. Security fixes land on `main` and ship in the next `ghcr.io/jemish54/aether:latest`
image. Please run the latest image.

## Reporting a vulnerability

**Please do not open a public issue for security problems.**

Report privately through
[GitHub private vulnerability reporting](https://github.com/jemish54/aether/security/advisories/new),
or email **support@aether.solenyx.studio**.

Please include:

- What an attacker can do, and the conditions they need (network access, a malicious provider
  repository, a crafted TMDB response, …)
- Steps to reproduce, or a proof of concept
- The image tag or commit you tested

You can expect an acknowledgement within 3 working days and a status update within 10. Once a fix
is released, we will credit you in the advisory unless you prefer otherwise.

## Security model

Knowing what Aether does and does not defend against helps you judge a finding:

- **No built-in authentication.** Aether is meant for a trusted home network, or to sit behind a
  reverse proxy that handles login. Unauthenticated access to the API from the network is expected
  behavior, not a vulnerability.
- **Provider plugins are third-party code.** They run in a `node:vm` context with string code
  generation disabled, a 500 ms synchronous budget, a per-run timeout and abort signal. `node:vm`
  is **not** a security boundary: only add provider repositories you trust. A way for a plugin to
  escape these limits in a default setup is in scope.
- **Secrets stay on the server.** API keys are stored in `/app/data/config.json` (mode 600), returned
  masked by the settings API, and redacted from logs. Any path that leaks a secret to the browser,
  a log or an upstream service other than its own is in scope.
- **File system writes are limited.** Aether never writes media itself. Gopeed writes the files, and
  Silo scans are accepted only for paths inside the configured media roots. A way to make Aether
  delete a finished file or scan an arbitrary path is in scope.
