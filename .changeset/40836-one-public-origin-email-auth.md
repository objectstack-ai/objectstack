---
'@objectstack/core': patch
'@objectstack/plugin-auth': patch
'@objectstack/plugin-email': patch
---

feat(core)!: sign-in, invitation and approval links and the e-mail `{{baseUrl}}` are built under one public origin, and a deployment that names two addresses refuses to start

Clause-②: yes (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted value or stored row changes; what narrows is the boot's answer to a kernel configured with two public addresses (an approvals publicBaseUrl disagreeing with the AuthPlugin baseUrl, which os serve fills from OS_AUTH_URL / BETTER_AUTH_URL / OS_BASE_URL), a configuration with no rewritten form: the operator makes the two settings agree -->

**BREAKING** accept-set narrowing of the deployment configuration: an approvals `publicBaseUrl` that disagrees with the auth address (`AuthPlugin`'s `baseUrl`, which `os serve` fills from `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL`) now fails the boot. No switch restores the old behaviour.

The kernel's public origin (`publicOriginService`, `@objectstack/core`) is now the one address every link that leaves the Console is built under:

- `@objectstack/plugin-auth` registers its configured `baseUrl` as that origin, unless it is a loopback address (`localhost`, `127.0.0.0/8`, `::1`, as the dev tooling fills it in): a loopback `baseUrl` is no declaration of the deployment's address and registers nothing, so the variables or another registrant win and it stays the plugin's own fallback, and builds every Console page link (invitation, password reset, sign-in, the SMS invite) and better-auth's `baseURL` under the resolver's answer, read when a link or the instance is built. When the resolver answers none, it keeps what it did before: the loopback address the host defaulted to in local development, `https://` in front of a bare host.
- `@objectstack/plugin-email` reads the template context's `{{baseUrl}}` from the resolver at each send, then `config.email.defaultTemplateContext.baseUrl`. With nothing configured it is empty; it is no longer `http://localhost:<port>`.
- A registration is the kernel's own declaration and outranks the process-wide `OS_AUTH_URL` / `BETTER_AUTH_URL` / `OS_BASE_URL`, which are its fallback. One process may host many kernels, each on its own origin; two registrations in one kernel that disagree are refused, as before.

**Upgrade note.** A deployment served by `os serve` that sets the approvals plugin's `publicBaseUrl` to a different address than `OS_AUTH_URL` (or `BETTER_AUTH_URL` / `OS_BASE_URL`), or a host that passes `AuthPlugin` a non-loopback `baseUrl` that differs from its `publicBaseUrl`, fails to start after this release, with a message naming both settings and both addresses. Until now its approval e-mails and Slack DMs pointed at one site and its invitation, reset and sign-in links at another. Set both to the same public address, or remove one, and start again. A loopback `baseUrl` or loopback variable never conflicts: beside a `publicBaseUrl` the auth links now follow the `publicBaseUrl`. A host that passes `AuthPlugin` a `baseUrl` and also sets one of the variables to another address now builds its e-mail `{{baseUrl}}` under the `baseUrl`, as its sign-in links already were. better-auth's `baseURL` (the OAuth issuer) is now the normalised origin, so an address with an upper-case host or an explicit default port (`https://App.Example.com:443`) gives a different `iss` after the upgrade: MCP access tokens minted before it are refused until they are re-issued. A lower-case value without a default port is unchanged. A template that needs `{{baseUrl}}` in local development sets `OS_BASE_URL` (or `config.email.defaultTemplateContext.baseUrl`).
