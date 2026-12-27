---
"@objectstack/spec": minor
"@objectstack/plugin-auth": minor
---

feat(spec)!: the auth configuration no longer declares the `providers` array

Clause-②: no (narrowing)

Metadata-protocol: narrowed

<!-- adr-0087: registered auth-config-providers-array-retired -->

**BREAKING** for TypeScript, not for a running server. `AuthConfig.providers` listed social sign-in providers, and nothing read it: a configuration that wrote it type-checked, and the sign-in page offered none of them (ADR-0049 enforce-or-remove).

- **FROM → TO.** `providers: [{ id: 'google', clientId, clientSecret, scope }]` → `socialProviders: { google: { clientId, clientSecret, scope } }`.
- **The one-line fix.** Delete `providers`. That changes nothing about how people sign in. If you want one of the providers it listed, write it in `socialProviders`: that switches its sign-in on, so check its client id and secret first.
- **If you do not change anything.** The server starts, and every other sign-in setting works as before. `AuthPlugin` and `AuthManager` write one warning to the log at start that names `providers` and `socialProviders`. An `AuthManager` built without a logger writes it to the console. The warning never contains the array's content.
- **Type checking.** `tsc` and the editor refuse the key. The message names `socialProviders`. `os validate` and `os build` do not read a plugin's options and pass as before.
- **If you parse the configuration yourself.** `AuthConfigSchema.parse(…)` now refuses the key, with the same instruction. The platform never parses its own auth configuration through that schema.
- **Removed exports.** `AuthProviderConfigSchema` and `AuthProviderConfig` from `@objectstack/spec/system`, and the type `AuthProviderConfig` from `@objectstack/plugin-auth`. They described one entry of the array and had no other use. Use `SocialProviderConfigSchema` and `SocialProviderConfig`, which describe the whole `socialProviders` record, not one entry. Code that imports `AuthProviderConfigSchema` as a value does not load until the import is removed. A type-only import fails type checking alone.
- **Added export.** `AUTH_PROVIDERS_RETIRED` from `@objectstack/spec/system`: the text of the refusal and of the warning.

The README of `@objectstack/plugin-auth` showed the array in its first example. It now shows `socialProviders`.

The retirement kit: the `retiredKey()` tombstone on `AuthConfigSchema`, the `RETIRED_KEYS_BY_MAJOR[19]` row `system/AuthConfig:providers`, the `RETIRED_DEFS_BY_MAJOR[19]` row `system/AuthProviderConfig`, and the D3 entry `auth-config-providers-array-retired`. There is no D2 conversion: this is an option a host hands a plugin, never a stack collection or a stored row.
