# SMTP mail external plugin (app)

A Valtimo [app](https://docs.valtimo.nl): a small Node + Fastify service that GZAC registers by URL
and treats as one external plugin. It sends mail through an SMTP server with
[nodemailer](https://nodemailer.com). It is an app rather than a Wasm plugin because the Wasm
sandbox cannot open sockets.

- Plugin id: `ritense.smtp-mail`, version `0.1.0`, minimum GZAC `13.56.0`
- Register in GZAC as an integration of kind `APP` (base URL + the `APP_SECRET`)
- Provides contract `nl.gzac.mail@1`, operation `send-rendered`
- Direct action `send-mail`

## Run

```bash
npm ci
npm test
npm run build
APP_SECRET=$(openssl rand -hex 32) npm start
```

Or with Docker:

```bash
docker build -t valtimo/smtp-mail-app .
docker run -p 8095:8095 -e APP_SECRET=... valtimo/smtp-mail-app
```

| Env var | Default | Meaning |
|---|---|---|
| `APP_SECRET` | required | HMAC secret GZAC signs its requests with; the secret entered when registering the app. At least 16 characters. |
| `PORT` | `8095` | HTTP port. |
| `PUBLIC_BASE_URL` | none | URL GZAC reaches the app on; only logged at startup as a hint. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. |

GZAC refuses plain HTTP for a remote app (the configuration push carries the SMTP password), so
serve it over HTTPS or loopback. Configurations are kept in memory; GZAC re-pushes every
configuration about every 60 seconds, so a restart converges.

## Configuration

Mirrors the classic `smtp-mail` plugin.

| Property | Type | Default | Meaning |
|---|---|---|---|
| `host` | string | required | SMTP host name |
| `port` | integer | `587` in the form, `25` when absent | SMTP port |
| `protocol` | `smtp` \| `smtps` | `smtp` | `smtps` uses TLS from the start |
| `auth` | boolean | `true` | Log in with `username`/`password`; both required when on |
| `username` | string | | SMTP account |
| `password` | string, secret | | SMTP password (`x-secret`) |
| `startTlsEnable` | boolean | `true` | Port 465: implicit TLS. Any other port: STARTTLS required, never falls back to plaintext. Off: no STARTTLS at all |
| `defaultFrom` | string | | Sender address used when the action or contract call names none |
| `defaultFromName` | string | | Display name for `defaultFrom`; the address is shown when empty |

Timeouts match the classic plugin: 10 s to connect, 10 min of socket inactivity.

## Action `send-mail`

Flat string properties, so GZAC generates the form. Recipient fields take one or more addresses
separated by a comma or semicolon, optionally with a display name:
`a@example.com; Jane Doe <jane@example.com>`.

| Property | Required | Meaning |
|---|---|---|
| `to` | yes | Recipients |
| `cc`, `bcc`, `replyTo` | no | Recipients / reply addresses |
| `from` | no | Sender address; falls back to `defaultFrom` |
| `fromName` | no | Sender display name; falls back to `defaultFromName` when `from` is empty, else the address is shown |
| `subject` | yes | Subject |
| `content` | yes | HTML body, typically `pv:mailHtml` |

Output: `messageId` (the `Message-ID` nodemailer generated).

## Contract `nl.gzac.mail@1` / `send-rendered`

Every field of the contract is supported: `to`, `cc`, `bcc`, `replyTo`, `from`, `subject`, `html`
and/or `text` (both: multipart/alternative), base64 `attachments` and `reference` (SMTP has no field
for it, so it is only logged). Without `from` the configuration's `defaultFrom` is used. Result:
`{ messageId }`.

Error codes, for the action and the contract alike:

| Code | When |
|---|---|
| `UNSUPPORTED_FIELD` | The payload has a field this provider does not know |
| `INVALID_PAYLOAD` | Invalid address, CR/LF in a header field, no sender (and no `defaultFrom`), no body, bad base64 |
| `INVALID_CONFIGURATION` | The configuration is unusable: no host, invalid port or protocol, authentication on without username or password, invalid `defaultFrom` |
| `PROVIDER_AUTH_FAILED` | The server refused the login (also 530/534/535 replies) |
| `PROVIDER_REJECTED` | The server refused the sender or recipients, or permanently refused the message (5xx reply other than 503) |
| `PROVIDER_UNAVAILABLE` | Connection, DNS, TLS or timeout failure, or a transient refusal (4xx or 503 reply) |

`npm test` runs the `nl.gzac.mail@1` conformance kit of `@valtimo/plugin-contracts` against
`send-rendered`. `npm run sync-provides` rewrites `provides` in `manifest.json` from that package.
The contract is owned by the mail proxy plugin repository (`mail-plugin`). Until the package is
published, `npm install` expects that repository next to this one, with the tarball built there by
`npm run pack:contract`.

## Differences from the classic plugin

- No `contentId` or `attachmentIds`: GZAC has no endpoint for an external plugin to read a
  temporary resource. The action takes the HTML directly; the contract takes base64 attachments.
- The payload cap is 256 KiB, so attachments are for small files only.
- No `debug` property: tracing the SMTP dialogue would log addresses and the message body.
- Display names are accepted in recipient fields (`Name <address>`).
- `replyTo` is new.
- When the server accepts some recipients and refuses others, the mail is sent to the accepted ones
  and a warning is logged; the classic plugin refused the whole mail.
- No Logs dialog in GZAC: the app does not declare the `log` capability. It logs to stdout without
  addresses, subjects or bodies.
