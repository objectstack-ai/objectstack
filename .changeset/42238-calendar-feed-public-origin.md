---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a calendar subscription link is built under the deployment's public origin, never under the request's Host headers

Clause-②: no
Metadata-protocol: none

The link the calendar subscription doors answer (`POST /api/v1/calendar-feeds` and its reset) now takes its origin from the kernel's public-origin resolver, the same origin the auth, approval and Slack links use: a configured, non-loopback `baseUrl`, another registrant such as plugin-approvals' `publicBaseUrl`, else `OS_AUTH_URL`, legacy `BETTER_AUTH_URL` or `OS_BASE_URL`. Before, with no `baseUrl` configured, the origin was read from the request's `X-Forwarded-Host` or `Host` header, which the sender chooses, and `OS_AUTH_URL` / `OS_BASE_URL` were not read at all.

With no origin configured the answer's `url` is now the path alone, the same as its `path`; the Console completes it with its own server's address, as it already did for a path. A client that calls these doors directly and needs an absolute link sets `OS_AUTH_URL` (or the plugin's `baseUrl`). A loopback `baseUrl` such as `http://localhost:3000` is no declaration of the deployment's address and no longer names the link's origin.
