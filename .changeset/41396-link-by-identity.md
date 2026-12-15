---
'@objectstack/spec': minor
'@objectstack/plugin-auth': minor
'@objectstack/plugin-audit': minor
---

feat(auth)!: an OIDC provider may declare `linkByIdentity`; an explicit link checks the address, and plugin-auth owns `allowDifferentEmails`

Clause-②: yes (narrowing)
Metadata-protocol: added
Skills-docs: none — no skill under `skills/` teaches account linking, `accountLinking` or `/link-social`; content/docs/permissions/sso.mdx and content/docs/kernel/runtime-services/audit-service.mdx are updated in this change

An `oidcProviders` entry (`OidcProviderConfig`) may now carry `linkByIdentity: true` (ADR-0166 D1). Such a provider identifies a person by the provider's own account id rather than by an email address — an enterprise IM directory whose address is missing, unverified or a placeholder. It reaches a person only through a binding the person made while signed in:

```ts
oidcProviders: [
  {
    providerId: 'corp_im',
    name: 'Corp IM',
    clientId: '…',
    clientSecret: '…',
    discoveryUrl: 'https://im.example.com/.well-known/openid-configuration',
    linkByIdentity: true,
    disableSignUp: true, // required with linkByIdentity
  },
],
```

- **Only an explicit link binds.** A signed-in person's `link-social` (redirect form) binds the provider's account id to them whatever address the provider reports, and the person's own address is left as it was. A sign-in through the provider with no binding is refused: with `account_not_linked` when its address matches an account (even a verified one the provider vouches for), and with `signup_disabled` when it matches no one.
- **Auto-trusted.** A declaring provider joins `accountLinking.trustedProviders`.
- **Refused at start.** `linkByIdentity` without `disableSignUp: true`, a non-boolean `linkByIdentity`, `linkByIdentity` on the platform IdP (`objectstack-cloud`), a declaring provider id that more than one `oidcProviders` entry carries, and a declaring provider id that is also a `socialProviders` key are refused when the auth manager is built and when a config patch is applied.

**BREAKING** accept-set narrowing of plugin-auth's account linking, for hosts and API callers:

1. **`account.accountLinking.allowDifferentEmails` is refused at any value.** plugin-auth now pins it to `true` and enforces the address rule itself, so a host that sets it (even to `false`) fails at start with an error naming ADR-0166 D1 rule 3.
2. **An explicit link through a provider that does not declare `linkByIdentity` must report the account's own address.** The check runs on every `link-account`, case-insensitively, and fails closed: a different address is refused with `email_does_not_match`, a missing or empty address with `email_does_not_match`, and an unreadable OAuth state or stored address with `validation_failed`. Before, a host that set `allowDifferentEmails: true` let any provider bind an account under a different address. The address is compared before the vendor's trust check, so a link that is both of another address and not vouched for now answers `email_does_not_match` where it answered `unable_to_link_account`.
3. **The id-token form of `POST /link-social` (a body with `idToken`) is refused** with 400 `ACCOUNT_LINK_ID_TOKEN_REFUSED`, for every provider, over HTTP and through `auth.api.linkSocialAccount`. The vendor's id-token link never runs the address check, so it cannot be kept. The redirect form (no `idToken`) is unchanged.

**Audit.** A binding writes `identity_linked` when an account row of a social or OIDC provider is created, and `identity_unlinked` when a person removes one through `/unlink-account`; both are `sys_audit_log` rows on the person (`sys_user`), in the `auth_events` filter.

Migration (host code, not metadata):

- `account: { accountLinking: { allowDifferentEmails: … } }` → remove the key. If it was there so that a provider with unreliable addresses could bind, declare `linkByIdentity: true` and `disableSignUp: true` on that provider's `oidcProviders` entry instead. A built-in `socialProviders` provider or an SSO connection has no replacement: through those, a link must carry the account's own address.
- `POST /link-social` with `{ provider, idToken: { token, … } }` → send `{ provider, callbackURL }` and follow the redirect it returns.

<!-- adr-0087: not-required (no-migration-prescription) no metadata an author writes is refused or rewritten: `linkByIdentity` is a new optional key, and what narrows is host code (`account.accountLinking`, a better-auth option that no Zod schema or stored row carries) and an HTTP request body, neither of which `objectstack migrate meta` can reach -->
