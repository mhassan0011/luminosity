# luminosity

> **Obsolete since 23 December 2026. No longer maintained.**
> Proton has released [Lumo Code](https://proton.me/lumo/code), its own terminal coding agent for Lumo ([source](https://github.com/ProtonLumo/lumo-code), [install guide](https://proton.me/support/how-to-install-lumo-code)). Use that instead. This repository stays up for reference only: no fixes, including security fixes.

A local OpenAI-compatible server for Proton Lumo (chat, tools, image generation and editing). It is a hardened and trimmed fork of [lumo-box](https://github.com/banter240/lumo-box).

> **Read this first**
>
> - **Unofficial.** Not affiliated with, endorsed by, or sponsored by Proton AG. Proton and Lumo are trademarks of their owners and are used here only to say what this works with.
> - **Vibe coded.** Written mostly with AI assistance (Claude Code). Reviewed, but not audited. Do not rely on it for anything sensitive without reading the code yourself.
> - **Account risk.** Using it may break Proton's terms and could get your account rate-limited or suspended. See [Account safety](#account-safety). You use it at your own risk.
> - **GPL-3.0, no warranty.** See [LICENSE](LICENSE).

## What it is

luminosity lets terminal tools, editors and scripts that speak the OpenAI API (pi, Zed, opencode, curl, your own code) use your own Lumo account. You sign in to Proton once. The server then turns OpenAI-style requests into calls to Lumo.

The server itself runs no code on your machine and reads none of your files. If your client passes its tools to Lumo (custom tools, on by default), Lumo can ask your client to use them; your client decides.

Endpoints (all need the API key):

- `POST /v1/chat/completions` (streaming, tools)
- `POST /v1/responses`
- `GET /v1/models`
- `POST /v1/images/generations` and `POST /v1/images/edits` (results as `b64_json`)

Also present: the `/auth` sign-in page, a `/config` page, `/v1/logs`, `/health`, and `/metrics` (off by default).

### Models and context window

`GET /v1/models` lists the ids in `server.allowedModels`: `lumo` (Proton picks the tier), `lumo-lite`, `lumo-max` and `apertus-15`. With `server.reasoning.autoVariants` on (the default) it also lists a `-thinking` variant of each, such as `lumo-max-thinking`. A provider prefix in a request (`proton/lumo-max`) is stripped. Unknown ids get HTTP 400.

Each entry reports a context window of 262144 and max output of 26214. These are constants in the code. The server does not read the real limits from Lumo.

### Claude Code

Claude Code speaks Anthropic's Messages API. This server has no `/v1/messages`, so it cannot be Claude Code's model unless a translating proxy sits in between (untested).

Claude Code can still use the image endpoints through curl:

```
curl -s -H "Authorization: Bearer $LUMINOSITY_KEY" -H "Content-Type: application/json" \
  -d '{"prompt":"a red kite over a hill","n":1}' http://127.0.0.1:3003/v1/images/generations \
  | python3 -c 'import sys,json,base64;[open(f"img{i}.png","wb").write(base64.b64decode(d["b64_json"])) for i,d in enumerate(json.load(sys.stdin)["data"])]'
```

The file type is not fixed. A PNG starts with `iVBORw0KGgo` in base64, a JPEG with `/9j/`. Name the file to match. An `n` above `rateCap.maxImagesPerRequest` (default 4) is rejected with 400. `enableImageTools: true` is needed in `config.yaml`.

## Account safety

Lumo's terms (last modified 2026-08-19, <https://proton.me/lumo/terms>) say that usage is excessive where it is "not consistent with normal human use of an LLM chatbot, or where it appears to result from automated, scripted, or programmatic activity". Proton's general terms (last modified 2026-11-05, <https://proton.me/legal/terms>) allow automated access only "provided that the resulting traffic remains indistinguishable from the standard client behavior of human users".

A coding agent's tool loop is programmatic activity by that wording. The rate cap keeps volume at a human scale. It does not make such use compliant. Proton can throttle, restrict or suspend an account. This project cannot tell you where the line is.

What luminosity does to limit the risk:

- **Hard rate cap, on by default** (`server.rateCap`). Defaults: at least 3 s between calls; 8 per minute (the call waits); 120 per hour and 600 per day (refused with 429 and a `Retry-After` header); images 30 per day and at most 4 per request; at most 10 requests waiting. It counts every real call to Lumo, including tool-loop continuations, retries after errors and title generation. A single client request can use several calls. Counts survive restarts (`rate-cap.json` in the data folder).
- The cap can only be changed in `config.yaml`. It cannot be changed through the API, config import or the web UI. Turning it off logs a warning at every start.
- **Human-like pacing, on by default** (`server.pacing`). Random delays, reading and typing pauses, slower at night, backoff on 429/5xx.
- **No background Lumo calls.** Scheduled runs were removed. Nothing calls Lumo unless a client request arrives.

## Changes from lumo-box

Full list with dates: [CHANGES.md](CHANGES.md).

- Removed: self-update, chat commands (`/save`, `/logout` and others), the Lumo web-app proxy with its desktop bridge and skills cache, connectors (filesystem, bash, browser), schedules, CLI local actions, `packages/lumo-webview`.
- The API key is required on every route, including from localhost. The config export never contains secrets. Host-only settings (such as the rate cap) cannot be changed or reset over HTTP.
- The server refuses to start with the example key or a key under 24 characters.
- Mailbox password and PGP keys are stored in the vault only when `conversations.enableSync` is on.
- Hard rate cap (above).
- Docker publishes on `127.0.0.1` only and builds locally. No image is pulled from upstream and there is no browser sidecar.
- `LumoBackend` interface as the single seam to Lumo (see [Upstream seam](#upstream-seam)).

Kept on purpose: client custom tools. The `tools[]` your client sends are passed to Lumo. When Lumo asks for a tool, the call goes back to your client, which runs it under its own permissions. The server runs nothing.

## Quick start

Needs Node 22.

```
git clone <this repository>
cd luminosity
npm ci
npm run build
```

`npm ci` runs install scripts of `keytar` and `canvas`, which download prebuilt binaries. `npm ci --ignore-scripts` is enough for the tests, but `keytar` needs its native module to use the OS keyring (untested here).

Generate an API key:

```
openssl rand -base64 36
```

Create a data folder and a `config.yaml` in it. `BOX_HOME` selects the folder. If you do not set it, the repo folder is used. A separate folder keeps the repo clean.

```yaml
# $BOX_HOME/config.yaml
server:
  host: "127.0.0.1"
  port: 3003
  apiKey: "<the key you generated>"
  enableImageTools: true
  enableWebSearch: false
  customTools:
    enabled: true          # pass your client's tools[] to Lumo
  metrics:
    enabled: false
  pacing:
    enabled: true
  rateCap:                 # these are the defaults; host-only
    enabled: true
    minGapMs: 3000
    perMinute: 8
    perHour: 120
    perDay: 600
    imagesPerDay: 30
    maxImagesPerRequest: 4
    maxQueued: 10

conversations:
  enableSync: false
  useFallbackStore: true   # in-memory only

log:
  level: "info"
  target: "stdout"
  messageContent: false
  dumpApiPath: ""
```

Set `customTools.enabled: false` if you do not want client tools forwarded. Every option is in [config.defaults.yaml](config.defaults.yaml). Do not edit that file; put overrides in `config.yaml`.

Start it:

```
BOX_HOME=/path/to/your/folder node dist/src/box.js server
```

Check that it listens on localhost only:

```
ss -ltnp | grep 3003
```

The address must be `127.0.0.1:3003`, not `*:3003` or `[::]:3003`.

Sign in: open `http://127.0.0.1:3003/auth` in a browser, unlock the page with the API key, and choose "Start Proton sign-in". This opens a one-time session fork at `account.proton.me`. luminosity never sees your Proton password on this path. See [docs/authentication.md](docs/authentication.md) for the other methods.

Test:

```
curl -s -H "Authorization: Bearer $LUMINOSITY_KEY" http://127.0.0.1:3003/v1/models
```

To undo: revoke the session in your Proton account settings, delete `sessions/vault.enc` in the data folder, and delete the keyring entry (service `lumo-box`, account `vault-key`; names from `auth.vault.keychain` in `config.defaults.yaml`).

## Client setup

Base URL: `http://127.0.0.1:3003/v1`. Use a real model id from `/v1/models`. The key is the `server.apiKey` value. Check each client's own docs; these snippets were taken from them and not run against this server.

**pi**, in `models.json` in pi's agent folder:

```json
{
  "providers": {
    "luminosity": {
      "baseUrl": "http://127.0.0.1:3003/v1",
      "api": "openai-completions",
      "apiKey": "$LUMINOSITY_KEY",
      "models": [ { "id": "lumo-max" } ]
    }
  }
}
```

pi accepts a literal key, `$NAME`, `${NAME}` or `!command` for `apiKey`. Use the environment variable form so the key stays out of the file. Use `/model` to reload.

**Zed**, in `settings.json`:

```json
{
  "language_models": {
    "openai_compatible": {
      "luminosity": {
        "api_url": "http://127.0.0.1:3003/v1",
        "available_models": [
          { "name": "lumo-max", "display_name": "Lumo Max", "max_tokens": 262144 }
        ]
      }
    }
  }
}
```

Zed takes the key from the Agent Settings UI (system keychain) or from an environment variable named after the provider id in upper snake case plus `_API_KEY`, here `LUMINOSITY_API_KEY`. Do not put the key in `settings.json`.

**opencode**: see [docs/opencode.md](docs/opencode.md).

Other guide: [OpenClaw](docs/openclaw.md).

## Docker

Untested in this fork.

`docker-compose.yml` builds the image locally (`docker compose up -d --build`) and publishes the port on `127.0.0.1:3003` only. Before the first run, `config.yaml` and `secrets/lumo-vault-key` must exist in the repo folder. If `config.yaml` is missing, Docker creates a directory with that name. Then open `http://127.0.0.1:3003/auth` and sign in as above.

## Upstream seam

Proton has announced an official Lumo API. It had not shipped as of 2026-11. Everything outside `src/lumo-client` talks to Lumo through the `LumoBackend` interface in `src/lumo-client/types.ts`, so an official client can replace the reverse-engineered one. A replacement backend must still call the rate cap (`acquireCapSlot` in `src/lumo-client/rate-cap.ts`) for each real call to Lumo.

## Security

See [SECURITY.md](SECURITY.md) for how to report a problem and what the threat model is. Short version: single-user tool, localhost only, the API key is the only lock, and prompt injection is not prevented.

## Documentation

- [docs/authentication.md](docs/authentication.md)
- [docs/config.md](docs/config.md)
- [docs/custom-tools.md](docs/custom-tools.md)
- [docs/conversations.md](docs/conversations.md)
- [docs/development.md](docs/development.md)
- [docs/upstream.md](docs/upstream.md)
- [CONTRIBUTING.md](CONTRIBUTING.md)

## Credits and licence

luminosity is a fork of [banter240/lumo-box](https://github.com/banter240/lumo-box), which is itself a fork of [ZeroTricks/lumo-tamer](https://github.com/ZeroTricks/lumo-tamer). It includes code from [Proton WebClients](https://github.com/ProtonMail/WebClients) (under `packages/` and `src/proton/`); see [docs/upstream.md](docs/upstream.md). That code is © Proton / ProtonLumo contributors, licensed under GPL-3.0 (the full text ships in each package's `LICENSE`).

GPL-3.0, see [LICENSE](LICENSE). Upstream copyright notices are kept. Changes made in this fork are listed with dates in [CHANGES.md](CHANGES.md). The upstream history is in [CHANGELOG.md](CHANGELOG.md).

Provided without warranty, as set out in the licence.
