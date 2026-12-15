---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@object-ui/auth': minor
---

feat(auth): an OIDC sign-in provider may declare `iconUrl`, drawn on its sign-in button

Clause-②: yes
Metadata-protocol: added

An `oidcProviders` entry (`OidcProviderConfig`) may now carry `iconUrl`, an absolute image URL (for example an `https:` URL or a `data:` URL of an SVG). `GET /auth/config` serves it unchanged on that provider's entry in `socialProviders` (`AuthProviderInfo.iconUrl`), and the sign-in button draws it at 16 px in place of the default mark. A provider without it, and every built-in social provider, is served and drawn exactly as before; an image that fails to load falls back to the default mark.

```ts
oidcProviders: [
  {
    providerId: 'corp_sso',
    name: 'Corp SSO',
    clientId: '…',
    clientSecret: '…',
    discoveryUrl: 'https://idp.example.com/.well-known/openid-configuration',
    iconUrl: 'https://idp.example.com/mark.svg',
  },
],
```

A value that is not an absolute URL (an icon name, a relative path) is refused. Nothing to migrate.
