# Security

## Reporting a problem

Use GitHub's private vulnerability reporting on this repository (Security tab, "Report a vulnerability"). Do not open a public issue for a vulnerability. Do not paste tokens, vault files or API keys into any report.

## Threat model

- This is a local, single-user tool. It is not built to be shared or exposed.
- The API key (`server.apiKey`) is the only lock on every route. There is no exemption for localhost. Keep the key secret and long (the server refuses keys under 24 characters).
- Never expose the port beyond localhost. The default host is `127.0.0.1`, and Docker publishes on `127.0.0.1` only. Changing that puts your Lumo account behind one shared key.
- Prompt injection is not prevented. With custom tools on, Lumo's output can ask your client to run tools. The server runs none itself, but your client might. Keep your client's own approval prompts on.
- The vault (`sessions/vault.enc`) holds Proton tokens, and mail keys only if `conversations.enableSync` is on. It is encrypted with AES-256-GCM. The key is in the OS keyring, or in a key file where no keyring exists.
- The rate cap and pacing reduce account risk. They are not a security control, and they do not make automated use compliant with Proton's terms.
- Upstream code from Proton WebClients is vendored under `packages/` and is not audited here.
