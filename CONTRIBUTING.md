# Contributing

## AI use

Most of this code was written with AI assistance (Claude Code). Contributions written with AI are welcome if you have read and tested them yourself and say so in the pull request.

## Rules that keep the fork's promises

A change that breaks one of these will not be merged.

- Nothing calls Lumo unless a person asked for it. No scheduled or background Lumo calls.
- Do not raise the rate cap defaults.
- Nothing runs code on the host. The server runs no commands and reads or writes no user files on Lumo's behalf.
- Nothing listens beyond `127.0.0.1` by default, in the server or in Docker.
- No telemetry and no network calls other than to Proton.
- No secrets in logs: no API key, tokens, passwords or message content by default.
- Any new way to reach Lumo must go through the rate cap (`acquireCapSlot`).

## Before a pull request

```
npx tsc --noEmit -p .
npx vitest run
```

Tests never contact Proton. They use mock mode (`test.mock.enabled`). Keep it that way. See [docs/development.md](docs/development.md).

## Reporting security problems

Not in public issues. See [SECURITY.md](SECURITY.md).
