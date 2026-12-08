---
'@objectstack/spec': minor
'@objectstack/plugin-auth': patch
'@object-ui/auth': patch
'@object-ui/console': patch
---

feat(auth): a host can say what a new account gets, served as `features.signUpOffer` on `/auth/config` and drawn on the register page

Clause-②: yes
Metadata-protocol: added

Who sees it: a host that sets the new option, such as the cloud control plane, and the visitors of its register page. Every other deployment serves the same `/auth/config` and draws the same register page as before.

- **Spec.** `AuthFeaturesConfigSchema` declares an optional `signUpOffer`: `{ title, lines }` (`SignUpOfferTextSchema`, exported with the `SignUpOfferText` and `SignUpOfferTextParsed` types), a non-blank title and one to three non-blank lines, each at most 40 characters, already resolved by the host in the request language: sized for one line of small text, so the offer never pushes the form down. It is a value, not a flag: it joins `PUBLIC_AUTH_CONFIG_NON_FLAG_KEYS`, so `requiresFeature` does not accept it.
- **plugin-auth.** The new host option `AuthManagerOptions.signUpOffer(request: { acceptLanguage })` is called per request with that request's `accept-language` header, and its answer is served as `features.signUpOffer` exactly as given. Unset, or answering `undefined`, serves no key. The answer is checked against the schema first: an answer that fails it, an option that throws, or one that answers a promise serves no key and is reported once at `error` naming `AuthManagerOptions.signUpOffer` and the first issue; the rest of `/auth/config` is never failed by it. Same rules as `AuthManagerOptions.organizationEditions`.
- **@object-ui/auth.** `AuthPublicConfig['features']` carries `signUpOffer?: SignUpOfferText`.
- **@object-ui/auth.** `RegisterForm` takes an optional `intro` block, drawn right under the header's description and above the fields. Unset, nothing is drawn there.
- **Console.** The register page passes the served `features.signUpOffer` as that block, for an ordinary sign-up only: one line of small text under the description, the title first in medium weight and the items after it separated by a middle dot, as the host worded them. An invitation sign-up and the deployment's first owner see no offer. No offer served, the page is unchanged.
