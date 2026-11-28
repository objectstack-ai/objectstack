---
'@object-ui/auth': patch
'@object-ui/app-shell': patch
---

feat(auth): `createAuthenticatedFetch` accepts one `trustedOrigin` beside `sameOriginOnly`, and the console passes its configured server's origin

Clause-②: yes (widening)
Metadata-protocol: none

- `@object-ui/auth`: `createAuthenticatedFetch({ sameOriginOnly: true, trustedOrigin })` treats one further origin like the page's own. A cross-origin http(s) URL gets `Authorization`, `X-Tenant-ID` and `Accept-Language` only when its parsed origin (scheme, host and port) equals `trustedOrigin` exactly; every other origin, and a URL that does not parse, still goes to the bare global `fetch`. Spell the value the way `URL.origin` spells it (`https://api.example.com`, no path, no trailing slash). Without `trustedOrigin`, and without `sameOriginOnly`, nothing changes.
- `@object-ui/app-shell`: when the console is built with `VITE_SERVER_URL` set to an absolute http(s) URL on another origin than the page, its `sameOriginOnly` requests to that server carry the stored session token: the renderers' `apiFetch` (the share dialog's list, create and revoke, the AI agent and model lists, pending approvals and the in-chat approval), metadata `type: 'api'` actions, context-selector option reads and personal views. Requests to any other origin, including a separately configured `VITE_AI_BASE_URL` host, still carry none. An empty or relative `VITE_SERVER_URL` changes nothing.
