# Authentication

You sign in to Proton once. After that, secrets are kept in an encrypted vault and tokens are refreshed automatically.

Every page, including `/auth`, needs the server API key. In a browser, unlock the UI with the API key at `/ui-login` first. API calls use `Authorization: Bearer <key>`.

## Security

**Passwords are never logged or stored.** They are used only during the authentication handshake and discarded.

**Tokens are encrypted at rest.** Access and refresh tokens are stored in an AES-256-GCM encrypted vault (`sessions/vault.enc`). The encryption key is kept separately in your OS keychain, or in the key file `auth.vault.keyFilePath` where no keychain exists (the first sign-in writes a 32-byte file there, mode 0600). Docker Compose mounts `secrets/lumo-vault-key` from the host for that path.

**Mailbox password and PGP keys are stored only when `conversations.enableSync` is on.** With sync off, sign-in does not fetch or keep them, and the vault drops them on every write.

## Quick start

Open `http://127.0.0.1:3003/auth` in a browser (or run `lumo_box auth`, which opens it). Unlock with the API key, then choose "Start Proton sign-in".

---

## Proton sign-in (recommended)

`/auth` creates a one-time session fork at Proton and shows a link to `account.proton.me/desktop/login`. Open it on any device and approve. Meanwhile the server polls the fork, decrypts the payload and writes the vault. The pending fork expires after 10 minutes; start over if it lapses. No password is given to luminosity.

The tokens are Drive-scoped when obtained this way. API chat works. Your chats do not appear on lumo.proton.me.

## Password login (`/auth` form or `lumo_box auth login`)

Uses Proton's SRP protocol through a Go binary built from [go-proton-api](https://github.com/henrybear327/go-proton-api). Build it first with `npm run build:login`. Tries Lumo scope first and falls back to Drive scope on CAPTCHA.

- Login is limited to 5 attempts per IP per 10 minutes.
- Authenticator (TOTP) codes only, not security keys.
- CAPTCHA: logging in to Proton in a normal browser from the same IP first often clears it.
- Code 2028 (abuse lock) blocks the password API. Use Proton sign-in instead.

Config:

```yaml
auth:
  method: login
  login:
    binaryPath: "./dist/proton-auth"
```

## Browser (`lumo_box auth browser`)

Extracts cookies from a real lumo.proton.me session. Only this method and a Lumo-scoped login give a session that can sync chats to Proton (`conversations.enableSync: true`). It needs a display, or a Chromium you started with remote debugging (`auth.browser.cdpEndpoint`). Do not leave a remote-debugging port open.

```yaml
auth:
  method: browser
  browser:
    launch: true   # opens a Chromium window; false to attach to cdpEndpoint
```

Cookies stay in `sessions/browser-profile`. Close the Lumo tabs after extraction and do not reuse the same tokens on another machine.

## Rclone (fallback)

Copy tokens from an rclone `protondrive` remote: run `lumo_box auth rclone` and paste the config section. No conversation sync. rclone stores its tokens insecurely, so use a separate remote for this and treat it as a last resort.

## Comparison

| | Proton sign-in | Login | Browser | Rclone |
|---|---|---|---|---|
| Chat through the API | yes | yes | yes | yes |
| Conversation sync | no | only if the Lumo-scoped attempt works | yes | no |
| Password given to luminosity | no | yes | no | no |
| Extra needs | none | Go binary | display or CDP | rclone |

---

## Token Refresh

All auth methods support automatic token refresh:

```yaml
auth:
  autoRefresh:
    enabled: true        # Enable automatic refresh (default: true)
    intervalHours: 20    # Scheduled refresh interval (default: 20)
    onError: true        # Refresh on 401 errors (default: true)
```

### How It Works

All methods store a `refreshToken` and use Proton's `/auth/refresh` endpoint:
- On a schedule (every `intervalHours`)
- On 401 errors (if `onError: true`)

If Proton rejects the refresh (401/403/422) or there is no refresh token, lumo_box **drops the session**: the vault is deleted, chat returns 503, `/health` shows `auth.available: false`, and `/auth` shows the login form with “Proton session expired… Log in again.” That is the re-login. Transient errors (network, 5xx) retry; three failures in a row also drop the session. When the refresh token is already dead, the remote revoke is deliberately skipped (nothing left to revoke) — the vault disappears without a call to Proton.

**Shared vault setups:** the atomic vault write follows symlinks, so a symlinked `sessions/vault.enc` (several instances sharing one login, slot-style setups) always lands on the link target and survives restarts.

Do not expect `/auth` to stay “signed in” with a dead refresh token. Sign in again on that page.

### Manual Refresh

- **API**: `POST /v1/auth/refresh` (needs the server API key, like every route)

### Troubleshooting

When token refresh fails, make sure that:
- Your browser/lumo tabs used for the `browser` auth method are closed after extraction.
- You don't reuse the same tokens (from `browser` or `rclone`) across different machines.
- After a drop, `/auth` is the re-login. Chat clients should treat 401 `auth_required` / 503 the same way.

---

## Auth Status

Check current authentication status:

```bash
lumo_box auth status
```

Shows:
- Current auth method
- Token validity
- Conversation sync support status
- Any warnings

---

## Logout

**`/auth` page (or `POST /auth/logout`):** Revokes Proton, deletes the vault, and **keeps the server running** so you can log in as someone else.

**`POST /v1/auth/logout`:** same revoke + delete, then **exits the process**. Docker `restart: unless-stopped` brings it back; a hand-started process you start again.

```bash
# Switch account — server stays up
curl -X POST http://127.0.0.1:3003/auth/logout \
  -H "Authorization: Bearer your-api-key"

# API / chat — process exits
curl -X POST http://127.0.0.1:3003/v1/auth/logout \
  -H "Authorization: Bearer your-api-key"
```
