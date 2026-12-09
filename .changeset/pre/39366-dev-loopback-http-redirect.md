---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth): a development boot accepts a web OAuth client's plain-http loopback redirect again

Clause-②: no
Metadata-protocol: none

Since the `@better-auth/oauth-provider` 1.7.29 upgrade the OAuth provider refused every `http:` redirect for a `web` client, loopback included, so platform SSO into a local `*.localhost` environment could no longer complete. On a development boot (`NODE_ENV=development`, which `os serve --dev` and `objectstack dev` set) the provider now accepts an `http:` redirect whose host is `localhost`, `*.localhost`, `127.0.0.0/8` or `[::1]`. Every other boot, production included, and every other host keep the provider's refusal unchanged.
