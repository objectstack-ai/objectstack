---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
---

feat(auth): an `oidcProviders` entry can carry its own token exchange, profile lookup and identity id, and can be told never to create people

Clause-②: yes (widening)
Metadata-protocol: added

ADR-0166 D2, D3 and D6, its implementation row O1. An `oidcProviders` entry used to pass only its static fields (URLs, client id and secret, scopes, PKCE) to the generic-OAuth sign-in, so a provider whose token or userinfo answer is not standard OAuth 2.0 / OIDC could not be connected, and nothing on the entry could stop it from creating a person on the first sign-in of an identity it did not know: an `oidcProviders` entry never meets the audience gate.

- **Two new data keys on `OidcProviderConfig`** (`@objectstack/spec`): `authorizationUrlParams`, a map of extra query parameters on the authorization URL (a default: a request that sends the same name wins), and `disableSignUp`. With `disableSignUp: true` the provider never creates a person: an identity bound to no account whose address matches no person is sent back with `error=signup_disabled`, under every audience posture and whatever invitation is pending. An identity whose address matches an existing person follows the implicit account-linking rules, which this key does not change, and a bound identity signs its person in.
- **Three functions on plugin-auth's entry type**, exported as `OidcProviderEntry` (`@objectstack/plugin-auth`): `getToken`, `getUserInfo` and `accountSubject`, forwarded to the provider as written. They are code, so they arrive only on an entry written in code: the plugin's `oidcProviders` option, or an entry an `auth:configure` handler adds.
- **The tokens a `getToken` function answers are not stored unless the entry asks.** For an entry with a `getToken` function, no token column of a sign-in binding (`sys_account` access, refresh and id token and both expiries) holds anything after a link or a sign-in; a sign-in also clears tokens an earlier one stored. The whole answer still reaches `getUserInfo` and `accountSubject`. An entry that needs the person's own tokens later sets `storeTokens: true`. An entry without a `getToken` function stores what its token request returns, as before.
- **Refused at start**, naming the entry and the field, by the manager's entry validation (at boot and on every configuration patch that carries `oidcProviders`): a `getToken`, `getUserInfo` or `accountSubject` that is not a function; an `authorizationUrlParams` name the sign-in flow sets itself (`state`, `client_id`, `redirect_uri`, `response_type`, `code_challenge`, `code_challenge_method`, `nonce`, `scope`), which the provider would otherwise drop without a word; a parameter value that is not a string; a `disableSignUp` or `storeTokens` that is not a boolean; and `storeTokens` on an entry with no `getToken` function.
- **Never forwarded**, whatever an entry carries: `overrideUserInfo`, `mapProfileToUser` and `disableImplicitSignUp`.

Upgrading: nothing to do. An existing entry is forwarded exactly as before; the new keys and functions are optional.
