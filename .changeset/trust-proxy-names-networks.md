---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@objectstack/runtime': minor
'@objectstack/cli': minor
'@objectstack/hono': minor
---

feat(spec)!: `server.trustProxy` names the trusted proxy networks; the bare `true` form is refused at boot, and a trusted range wider than `/8` (IPv4) or `/7` (IPv6) is refused

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — no skill under `skills/**` teaches `server.trustProxy`; `content/docs/deployment/production-readiness.mdx`, `content/docs/permissions/authentication.mdx`, `content/docs/ui/forms.mdx`, `content/docs/protocol/kernel/http-protocol.mdx` and `docs/HARDENING.md` drop the `true` form in this change and say it is refused at boot; all but `content/docs/ui/forms.mdx` also state the trusted-range floor.
Ruling-ref: maintainer decision of 2026-12-13 (04:36Z, the security seat's project thread), 「全按推荐,19.x 拒收」: `true` is refused within the 19 line, not at the next major; and maintainer decision of 2026-12-14 (06:27Z): a trusted range is no wider than `/8` for IPv4, under an IPv6 floor that keeps `fc00::/7`, `fe80::/10` and `::1` accepted (`/7` chosen).

<!-- adr-0087: registered trust-proxy-true-refused, trust-proxy-range-floor -->

**BREAKING** accept-set narrowing: `server.trustProxy` takes `false` (the default) or the trusted-network form `{ networks, header }`. The bare `true` is refused. No switch restores it.

**This reverses a published timing.** 19.0.0's notes said `true` would be refused at boot "from the next major". By the maintainer's decision it is refused in this 19 minor instead, so a `^19` range meets the refusal on a routine update.

- **Where it is refused.** `os validate` and `defineStack` refuse `server.trustProxy: true` at the key, with a sentence naming the trusted-network form. At boot, `readTrustProxy` (`@objectstack/plugin-auth/client-address`) refuses it, so a host handing `true` to `AuthPlugin`'s `trustProxy` option, to `createDispatcherPlugin`'s `rateLimit.trustProxy` or to `createHonoApp`'s `rateLimit.trustProxy`, does not start. `objectstack serve` no longer registers the dispatcher inside a catch, so the refusal fails the boot there too, where the server previously started with no dispatcher.
- **FROM → TO.** FROM: `server: { trustProxy: true }`. TO: `server: { trustProxy: { networks: ['10.20.0.0/28'] } }`, listing the addresses or CIDR ranges of the reverse proxies the deployment runs (add `header: 'x-real-ip'` when they set that header instead of `X-Forwarded-For`). A deployment with no reverse proxy deletes the key.
- **Types and exports.** `ClientAddressTrust` is `false | TrustedProxyNetworks`. `LEGACY_TRUST_PROXY_WARNING` is removed from `@objectstack/plugin-auth/client-address`, with the `warn` option of `resolveClientAddress` and of the runtime's `resolveRateLimitKey`: nothing is left for them to say.
  - A `true` handed directly to `resolveClientAddress` or `resolveRateLimitKey`, without `readTrustProxy`, is not refused: it is read as believing no forwarded header, the connection's own peer address.
- **A trusted range is no wider than the floor.** This narrows 19.0.0's trusted-network form, which accepted any prefix length (1–32 for IPv4, 1–128 for IPv6). In that form, a range wider than `/8` (IPv4) or `/7` (IPv6) is refused, by `os validate` and `defineStack` at the entry and by `readTrustProxy` at boot; an IPv4-mapped IPv6 range (`::ffff:10.0.0.0/8`) takes the IPv4 rule, and a mapped range with a prefix length past 32 is refused as naming no range. A bare address, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fc00::/7`, `fe80::/10` and `::1` are accepted. FROM: a wider range. TO: the proxies' own addresses or the ranges they sit in, each within the floor. `os migrate meta --from 19.0` lists the entry `trust-proxy-range-floor`; there is no mechanical rewrite.
- **Unchanged.** `false`, an absent key and every trusted-network form within the floor read as before.
- **`@objectstack/hono` runtime support, stated.** Its README and package description say what is tested: Node is supported; Bun and Deno are untested; Cloudflare Workers and Vercel Edge are not supported by this package. The per-runtime `transportPeerAddress` table stays, as guidance for a host, not as a support statement. The statement changes no code.
- **Upgrading with an IP allow-list set.** Clear `allowed_ip_ranges` before upgrading a deployment that declares `true`, write the trusted-network form naming every proxy, check the address the server establishes (the client-address read of the auth settings), then set the allow-list again: a form that leaves out a proxy makes the allow-list judge that proxy's address.

Fix: replace `trustProxy: true` with `trustProxy: { networks: [...] }` naming your proxies, or delete it. `os migrate meta --from N.m`, given the release the app is on (for example `--from 19.0`, or `--from 18` from the 18 line), lists the entry `trust-proxy-true-refused`; there is no mechanical rewrite, because only the operator knows the proxies' addresses.
