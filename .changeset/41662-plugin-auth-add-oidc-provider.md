---
'@objectstack/plugin-auth': patch
---

feat(plugin-auth): a plugin adds a sign-in provider after AuthPlugin with `AuthManager.addOidcProvider(entry)`

Clause-②: yes (widening)
Metadata-protocol: none

A plugin could add an `oidcProviders` entry only from an `auth:configure` handler, and that hook fires inside `AuthPlugin`'s `init`. A plugin registered after `AuthPlugin` registered its handler too late, and its provider was missing without a word: the kernel keeps registration order between plugins with no edge between them, and there is no way to declare "before". The only other way in, `applyConfigPatch({ oidcProviders })`, replaces the whole list, so it dropped the deployment's own providers.

Now a plugin that declares `dependencies: ['com.objectstack.auth']` adds its entry from its own `init`, on the `auth` service: `ctx.getService<AuthManager>('auth').addOidcProvider(entry)`.

- The entry is judged by the checks the boot runs on the list and refused with the same error: a function field that is not a function, a reserved authorization parameter, `storeTokens` without `getToken`, `linkByIdentity` without `disableSignUp: true`. An entry with no `providerId`, or an id another plugin already added, is refused too. A refused add changes nothing.
- The entry is served after the deployment's own entries: on `/auth/config`, on the sign-in page and by the sign-in routes. A built auth instance is dropped, so the next request is served with it.
- A later `applyConfigPatch({ oidcProviders })` replaces the deployment's own list only and keeps the added entries.
- When the deployment's own list holds an entry with the same `providerId`, the deployment's entry is served and the plugin's is not. The add answers `{ providerId, served: false }` (type `OidcProviderContribution`), and the server logs it once at `warn`. The plugin's entry is kept, and is served again if a later patch drops the deployment's entry.
- The sign-in method floor counts a served added entry that has a client ID and secret as a way in. That floor is what refuses turning email and password off when no other sign-in method is left. `AuthManager.getContributedOidcProviders()` lists the added entries that are served.

Nothing changes for a deployment whose plugins add no entry.
