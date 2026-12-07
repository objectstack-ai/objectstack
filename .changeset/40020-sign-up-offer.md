---
'@objectstack/spec': patch
'@objectstack/plugin-auth': patch
'@object-ui/auth': patch
---

feat(auth): a host can say what a new account gets, served as `features.signUpOffer` on `/auth/config`

Clause-②: yes
Metadata-protocol: none

Who sees it: a host that sets the new option, such as the cloud control plane. Every other deployment serves the same `/auth/config` as before.

- **Spec.** `AuthFeaturesConfigSchema` declares an optional `signUpOffer`: `{ title, lines }` (`SignUpOfferSchema`, exported with the `SignUpOffer` and `SignUpOfferParsed` types), a non-blank title and one to six non-blank lines, already resolved by the host in the request language. It is a value, not a flag: it joins `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS`, so `requiresFeature` does not accept it.
- **plugin-auth.** The new host option `AuthManagerOptions.signUpOffer(request: { acceptLanguage })` is called per request with that request's `accept-language` header, and its answer is served as `features.signUpOffer` exactly as given. Unset, or answering `undefined`, serves no key. The answer is checked against the schema first: an answer that fails it, an option that throws, or one that answers a promise serves no key and is reported once at `error` naming `AuthManagerOptions.signUpOffer` and the first issue; the rest of `/auth/config` is never failed by it. Same rules as `AuthManagerOptions.organizationEditions`.
- **@object-ui/auth.** `AuthPublicConfig['features']` carries `signUpOffer?: SignUpOffer`.
