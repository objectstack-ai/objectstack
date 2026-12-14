---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): the direct sign-in door forwards prompt=login, so the identity provider asks for the sign-in again

Clause-②: yes (widening)
Metadata-protocol: none

The direct sign-in door, `GET /api/v1/auth/sign-in/direct`, accepts one more query parameter: `prompt`, with the single value `login`. The door hands it to the vendor's start as `additionalParams.prompt`, so the identity provider asks for the sign-in again even while it already holds a session, instead of signing the same account straight back in. It works for an `oidcProviders` entry (the platform identity provider is one) and for an OpenID Connect `sys_sso_provider` row. Nothing else in the start changes, and a door opened without `prompt` starts exactly as before.

Three requests the door now refuses with `400 VALIDATION_ERROR`, starting nothing:

- `prompt` with any other value (`none`, `select_account`, `consent`, an empty value). Send `prompt=login`, or no `prompt`.
- `prompt` sent twice.
- `prompt=login` when the provider is a SAML provider. A SAML sign-in request carries no parameters from the caller, so the door says so instead of starting a sign-in that would sign the same account back in. Start without `prompt`.

Unknown query parameters are still refused as before; the refusal now lists `prompt` among the supported names.
