---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@objectstack/runtime': minor
---

feat(spec)!: `server.trustProxy` names the trusted proxy networks; the bare `true` form is refused at boot

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill under `skills/**` teaches `server.trustProxy`; `content/docs/deployment/production-readiness.mdx`, `content/docs/permissions/authentication.mdx`, `content/docs/ui/forms.mdx`, `content/docs/protocol/kernel/http-protocol.mdx` and `docs/HARDENING.md` drop the `true` form in this change and say it is refused at boot.

<!-- adr-0087: registered trust-proxy-true-refused -->

**BREAKING** accept-set narrowing: `server.trustProxy` takes `false` (the default) or the trusted-network form `{ networks, header }`. The bare `true` is refused. No switch restores it.

- **Where it is refused.** `os validate` and `defineStack` refuse `server.trustProxy: true` at the key, with a sentence naming the trusted-network form. At boot, `readTrustProxy` (`@objectstack/plugin-auth/client-address`) refuses it, so a host handing `true` to `AuthPlugin`'s `trustProxy` option, or to `createDispatcherPlugin`'s `rateLimit.trustProxy`, does not start.
- **FROM → TO.** FROM: `server: { trustProxy: true }`. TO: `server: { trustProxy: { networks: ['10.20.0.0/28'] } }`, listing the addresses or CIDR ranges of the reverse proxies the deployment runs (add `header: 'x-real-ip'` when they set that header instead of `X-Forwarded-For`). A deployment with no reverse proxy deletes the key.
- **Types and exports.** `ClientAddressTrust` is `false | TrustedProxyNetworks`. `LEGACY_TRUST_PROXY_WARNING` is removed from `@objectstack/plugin-auth/client-address`, with the `warn` option of `resolveClientAddress` and of the runtime's `resolveRateLimitKey`: nothing is left for them to say.
  - A `true` handed directly to `resolveClientAddress` or `resolveRateLimitKey`, without `readTrustProxy`, is not refused: it is read as believing no forwarded header, the connection's own peer address.
- **Unchanged.** `false`, an absent key and every trusted-network form read as before.

Fix: replace `trustProxy: true` with `trustProxy: { networks: [...] }` naming your proxies, or delete it. `os migrate meta --from 18` lists the entry `trust-proxy-true-refused`; there is no mechanical rewrite, because only the operator knows the proxies' addresses.
