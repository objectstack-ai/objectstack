# @objectstack/service-settings

Settings service for ObjectStack. Implements ADR-0007: a generic
namespace **manifest** mechanism + a single K/V table (`sys_setting`) +
a resolver that layers `OS_* env > Tenant > User > Default`.

## What it gives you

- `SettingsServicePlugin` — registers the `sys_setting` schema, exposes
  a `settings` service in the kernel, and mounts REST routes on the
  HTTP server (when one is available).
- `SettingsService` (`kernel.getService('settings')`)
  - `get(ns, key, ctx)` / `getNamespace(ns, ctx)` — resolved values with
    `{ value, source, locked }`.
  - `set(ns, key, value, scope, ctx)` / `setMany(...)` — writes that
    persist into `sys_setting`. Throws when the effective value is
    locked by env.
  - `registerManifest(manifest)` / `listManifests()` / `getManifest(ns)`.
  - `runAction(ns, actionId, input, ctx)` — for "test connection",
    "rotate", etc. declared in `action_button` specifiers.
- REST routes (default base path `/api/settings`):
  - `GET    /api/settings`                       → manifests visible to caller
  - `GET    /api/settings/:namespace`            → `{ manifest, values }`
  - `PUT    /api/settings/:namespace`            → batch upsert
  - `POST   /api/settings/:namespace/:actionId`  → invoke declared action

## Env override

`process.env[OS_NAMESPACE_KEY]` (uppercased, with dots / hyphens converted
to underscores) takes precedence over any stored value. For example,
`mail.smtp_host` resolves from `OS_MAIL_SMTP_HOST`, and
`ai.title_max_length` resolves from `OS_AI_TITLE_MAX_LENGTH`.
Such fields are returned with `source: 'env', locked: true`. Every write
(service or REST) but a clear (`null`) fails with HTTP 409. A clear removes
the value stored beneath the override and changes nothing in force: the key
still answers the env value, and falls back to its default once the variable
is removed. The namespace read (`getNamespace`, `GET /api/settings/:namespace`)
lists the stored entries beneath such a field's `env` entry in `cascadeChain`,
so a client can tell whether a clear has a value to remove (a secret's entry
shows the mask, never the value); `get()` and `getMany()` answer it from the
env alone.

## Encryption

`Specifier.encrypted: true` (implicit for `password`) routes the value
through a pluggable `ICryptoProvider` into `sys_secret`; only an opaque
handle id lands in `sys_setting.value_enc`. The same provider backs every
secret-at-rest in the platform: encrypted settings, ObjectQL `secret`
fields, and runtime datasource credentials.

### Default provider: `LocalCryptoProvider`

The default is `LocalCryptoProvider` — AES-256-GCM keyed off a single
32-byte data key. It resolves its key in order:

1. **`OS_SECRET_KEY`** — the canonical production master key (32-byte hex
   or base64). Set this in any container / multi-node deployment.
   Generate one with `openssl rand -hex 32`. It **must be identical**
   across every restart and every node, or previously-encrypted secrets
   become undecryptable.
2. `OS_DEV_CRYPTO_KEY` — dev convenience key (same format).
3. A persisted file, `dev-crypto-key` (mode 0600) under `OS_HOME` (legacy
   `OBJECTSTACK_HOME`, a leading `~` expanded), else `~/.objectstack`. In
   development this is auto-created so single-host dev loops survive
   restarts; in production it is only *read*, never minted. Under the CLI
   (`os dev`, `os start`, the one-shot commands) a project whose own
   `.objectstack/dev-crypto-key` (left by an earlier `os start`) is the only
   file holding a key reads that one instead. When both files hold
   *different* keys, the boot trial-opens the newest stored `sys_secret`
   rows (up to ten) under each key once the database is open, and reads the
   file whose key opens more of them; a split between the two keys is a boot
   error naming both files, and a production boot where neither key opens any
   of them refuses to start (`DataKeyOpensNothingError`).

**Fail-loud in production.** When `NODE_ENV=production` and no stable key
source (env var or pre-existing file) is available, the provider refuses
to start with an actionable error instead of silently generating an
ephemeral key. This turns the old silent-data-loss footgun — every
`sys_secret` value becoming undecryptable after a container restart or on
a second node — into a config error at boot.

Secrets surviving a restart is **correctness, not a premium feature**, so
`LocalCryptoProvider` and the env-key path are open-source. KMS / Vault
providers (managed custody, per-tenant keys, automatic rotation) plug in
behind the same `ICryptoProvider` seam via `cryptoProvider` plugin option.

> `InMemoryCryptoProvider` is a deprecated alias for `LocalCryptoProvider`
> (the old name wrongly implied an ephemeral key).

The legacy `CryptoAdapter` seam remains as a pre-Phase-3 backward-compat path
when no `cryptoProvider` is wired — but only for an adapter that actually
encrypts. `NoopCryptoAdapter` (a base64 wrapper) no longer takes part in a
**write**: since #8026 the write path **fails closed** and refuses to persist a
declared-encrypted value (`encrypted: true` / `type: 'password'`) when the only
thing available is an adapter that provides no confidentiality, matching the
engine's `Field.secret()` posture. Base64 is encoding, not encryption, and a
populated `value_enc` reads as protected to the next author and the next audit.

The class stays exported and its `decrypt()` is unchanged, so existing `b64:`
rows remain readable and migratable. An adapter declares itself fit to hold a
secret with `confidential: true` (absent means "yes" — only the base64 default
declares `false`), and `providesConfidentiality(adapter)` is the exported
predicate the write path uses.

## Audit

Every write emits a `sys_audit_log` row (when the audit service is
present). Encrypted values are masked with `'<encrypted>'` + checksum.

## Always-on default

`SettingsServicePlugin` is part of the **default capability slate** —
it is auto-mounted by `objectstack serve` (any preset except
`--preset minimal`) and by `mountDefaultProjectPlugins()` on every
per-project kernel on hosted objectos. Apps no longer need to declare
`requires: ['settings']`. Apps with zero registered manifests pay
no runtime cost (the registry is empty, no routes fire).

The Settings hub in `apps/console` therefore appears in every app, and
the following built-in manifests are pre-registered out of the box:

| Namespace      | Owner plugin                | Highlights                                  |
|----------------|-----------------------------|---------------------------------------------|
| `mail`         | `EmailServicePlugin`        | SMTP / Resend / Postmark + `mail/test`      |
| `storage`      | `StorageServicePlugin`      | Local FS / S3 + encrypted secret + `storage/test` |
| `branding`     | (built-in fallback)         | Name, logo and colour served to the console by `RuntimeConfigPlugin` (name also read by `plugin-auth`); offered under the `single` tenancy posture only |

## License

Apache-2.0. See [LICENSING.md](../../../LICENSING.md).
