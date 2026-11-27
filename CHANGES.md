# Changes from lumo-box

This is a modified version of lumo-box (commit e7749a0). Changes made by the luminosity contributors:

All changes below were made on 2026-11-27. Git history carries the full detail, including the reasons in each commit message.

## Removed

- Self-update (git, Docker and GitHub release checks).
- Chat commands (`/save`, `/load`, `/logout`, `/title`, `/private`, wake word).
- The Lumo web-app proxy, desktop bridge and skills cache.
- Connectors (filesystem, bash, browser, approval gate).
- Schedules (scheduled Lumo runs).
- CLI local actions (code-block exec, read, edit, create).
- `packages/lumo-webview` (unused).
- Docker: the upstream image pull, the browser sidecar (`Dockerfile.browser`) and `.env.example`.

## Added

- Hard rate cap on calls to Lumo (`server.rateCap`), on by default, host-only (`src/lumo-client/rate-cap.ts`). Waits are bounded against clock jumps.
- `LumoBackend` interface as the single seam to Lumo. Routes, CLI and app wiring depend on it instead of the `LumoClient` class.

## Security

- The API key is required on every route, including requests from localhost.
- The server refuses to start with the example API key or a key under 24 characters.
- Host-only config keys cannot be changed or reset over HTTP (`PUT /v1/config`, reset all, import).
- The config export never contains secrets.
- Mailbox password and PGP keys are stored in the vault only when `conversations.enableSync` is on.

## Security review fixes (2026-11-27)

- The web-UI cookie is derived with a per-start secret, lasts 12 hours, and is accepted only on web-UI paths. Chat, responses, images, models and metrics need the Bearer key.
- Placeholder or test API keys (like the one in `config.local.example.yaml`) are refused unless mock mode is on.
- `server.bodyLimit`, `enableImageTools` and `conversations.enableSync` can only be changed in `config.yaml` on the host, not from the web UI or `/v1/config`.
- `/v1/images/generations` stops calling Lumo once the client disconnects.
- Runtime dependencies updated for advisories: handlebars 4.7.10, zod 4.6.7, fast-copy 4.3.4. The remaining `npm audit` items are install-time only (sqlite3 -> node-gyp -> tar).

## Docker

- `docker-compose.yml` publishes on `127.0.0.1` only and builds the image locally.

## Tests and text

- Tests for the rate cap (also over HTTP), the key on every route, sign-in without mail keys, and the weak-key check.
- Texts left stale by the removals were updated.

## Documentation

- README rewritten. Added CHANGES.md, CONTRIBUTING.md and SECURITY.md. Docs for removed features deleted; the rest edited. `CHANGELOG.md` is upstream's history and is unchanged.
