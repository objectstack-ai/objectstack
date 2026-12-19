---
'@objectstack/core': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-email': patch
---

feat(core)!: sign-in, invitation and approval links and the e-mail `{{baseUrl}}` are built under one public origin, and a deployment that names two addresses refuses to start

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the boot's answer to a deployment configured with two public addresses (an approvals publicBaseUrl or AuthPlugin baseUrl disagreeing with OS_AUTH_URL / BETTER_AUTH_URL / OS_BASE_URL), a configuration with no rewritten form: the operator makes the two settings agree -->

**BREAKING** accept-set narrowing of the deployment configuration: a public origin registered by a plugin option that disagrees with `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL` now fails the boot. No switch restores the old behaviour.

The deployment's public origin (`publicOriginService`, `@objectstack/core`) is now the one address every link that leaves the Console is built under:

- `@objectstack/plugin-auth` registers its configured `baseUrl` as that origin, and builds every Console page link (invitation, password reset, sign-in, the SMS invite) and better-auth's `baseURL` under the resolver's answer. When the resolver answers none, it keeps what it did before: the loopback address in local development, `https://` in front of a bare host.
- `@objectstack/plugin-email` reads the template context's `{{baseUrl}}` from the resolver at each send, then `config.email.defaultTemplateContext.baseUrl`. With nothing configured it is empty; it is no longer `http://localhost:<port>`.
- The resolver refuses a registration naming another origin than the one `OS_AUTH_URL`, `BETTER_AUTH_URL` or `OS_BASE_URL` names (new `PublicOriginRegistrationError` reason `environment`), as it already refused two registrations that disagree.

**Upgrade note.** A deployment that sets the approvals plugin's `publicBaseUrl` to a different address than `OS_AUTH_URL` (or `BETTER_AUTH_URL` / `OS_BASE_URL`), or passes `AuthPlugin` a `baseUrl` that differs from them, fails to start after this release, with a message naming both settings and both addresses. Until now its approval e-mails and Slack DMs pointed at one site and its invitation, reset and sign-in links at another. Set both to the same public address, or remove one, and start again. better-auth's `baseURL` (the OAuth issuer) is now the normalised origin, so an `OS_AUTH_URL` with an upper-case host or an explicit default port (`https://App.Example.com:443`) gives a different `iss` after the upgrade: MCP access tokens minted before it are refused until they are re-issued. A lower-case value without a default port is unchanged. A template that needs `{{baseUrl}}` in local development sets `OS_BASE_URL` (or `config.email.defaultTemplateContext.baseUrl`).
