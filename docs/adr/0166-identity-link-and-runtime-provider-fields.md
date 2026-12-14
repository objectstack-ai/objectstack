# ADR-0166: Identity-based explicit linking and runtime sign-in provider fields — a signed-in person may bind an external identity that carries another address, only through a provider that declares it, only by an explicit link, and such a provider creates no one

**Status**: Proposed (2026-12-14) — draft. `docs/adr/**` is a Tier H governed surface: the maintainer's merge adopts this record, and until then every decision below is a proposal. **This record declares; it implements nothing**: no schema, no code, no changeset. Each mechanism is a card of phase 1 of objectstack-ai/cloud#5729 ([Implementation split](#implementation-split)). In the same change it amends two older records, ADR-0013 and ADR-0012, for the domestic IM vendors' channels ([D7](#d7)).

- **Date**: 2026-12-14
- **Card**: [#41233](https://github.com/objectstack-ai/objectstack/issues/41233) (p2, `area:data`), card A2 of phase 0 of the topic objectstack-ai/cloud#5729.
- **Decided by**: the maintainer, by the nine items of decision card objectstack-ai/cloud#5730, all ruled as recommended ([ruling record](https://github.com/objectstack-ai/cloud/issues/5730#issuecomment-7691536361)). Items 1A, 2A, 3A, 5A and 9A bear on this record. What the card and the rulings leave open, this record decides, and each such point is listed under [Decided here](#decided-here) so that the merge can strike it.
- **Builds on**: [ADR-0135](./0135-identity-and-access-architecture.md) (identity and access, with its 2026-11-14 note that an implicit link is judged and an explicit one is not); [ADR-0143](./0143-outbound-connector-auth-is-open-tier.md) D2 item 2 (the app-credential exchange) and D6 (an integration grant is never a sign-in method); [ADR-0068](./0068-unified-user-context-and-built-in-identity-roles.md) D4 (platform-operator actions gate on the platform-admin standing); [ADR-0049](./0049-no-unenforced-security-properties.md) (no declared security property goes unenforced); [ADR-0112](./0112-error-code-vocabulary-and-ledger.md) (error codes come from the ledger); [ADR-0116](./0116-plugin-ordering-declared-contract.md) (plugin order is declared); the 2026-11-19 addendum of [ADR-0013](./0013-bidirectional-messaging.md) (who may remove a person's Slack binding).
- **Amends**: ADR-0013 M2 and M3 (the domestic IM channel bullets) and ADR-0012's Goals bullet "Plugin extension". See [D7](#d7).
- **Leaves unchanged**: implicit linking and its four rules for every provider that does not declare `linkByIdentity`; the audience gate; how direct sign-in chooses its provider; the vendor's own unlink route; ADR-0143 D2 item 2, so the app-credential token exchange stays open tier; the Slack binding of the ADR-0013 addendum, which keeps its confirmed address match.
- **Consumers**: `@objectstack/plugin-auth` (the provider entry, the link gate, the pinned option, the administrator's unlink route, the audit events); `@objectstack/spec` (three data keys on `OidcProviderConfigSchema`); `@objectstack/plugin-audit` (two auth-event actions); `@objectstack/platform-objects` and the console (the linked-accounts page, the `signup_disabled` sentence, the `?link=` resume); the Enterprise edition's vendor packages in objectstack-ai/cloud.
- **Inputs**: the tree was read on `main` at `b9bcc375`. The vendor library is better-auth 1.7.29, the version `packages/plugins/plugin-auth/package.json` pins; its line numbers below are prose ("lines 68–71") on the files under `node_modules/better-auth/dist/` and hold for that version only. The measured behaviour is the S2 readings (objectstack#41232, [comment 7693297711](https://github.com/objectstack-ai/objectstack/issues/41232#issuecomment-7693297711)), taken by the probe test of draft PR objectstack#41248 at `e55c8f5f` on a real store: ObjectQL with driver-sql on better-sqlite3 and the vendor's real routes, persistence not mocked, seven tests passing.

---

## Provenance

- **The requirement** is the topic objectstack-ai/cloud#5729: a customer who runs a private deployment signs its people in with the workplace IM app it built for itself, and sends them notifications there. The topic's first question was how a person there is matched to an account. The maintainer answered:

  > 2026-12-09 05:43Z 「账号怎么对上？只绑定已有账号」

  ("How do the accounts match up? Bind existing accounts only.")

- **The topic's cards** were opened on the maintainer's word:

  > 2026-12-14 06:53Z 「现在开始用 fable 立专题卡」

  ("Start filing the topic's cards now.")

- **Vendor-neutral seams.** The topic thread proposed that every open seam name no vendor, and that the two records of phase 0 (A1 in cloud, this one here) cover all three domestic IM vendors, so that a second and a third vendor need no second revision. The maintainer agreed:

  > 2026-12-14 07:11Z 「同意」

- **The ruling.** The decision card's nine items were ruled together:

  > 2026-12-14 07:52Z 「决策卡 9 项 同意」

  ("The decision card's nine items: agreed.") The [ruling record](https://github.com/objectstack-ai/cloud/issues/5730#issuecomment-7691536361) reads, for the items this record rests on (each "…" drops words that name the first consumer, which this record names once, in [Context](#context)):

  > - 1A: … the app-credential token exchange stays open tier (ADR-0143 D2.2 unchanged).
  > - 2A: identity-based account linking (`linkByIdentity`) lands in the open framework (phase-1 card O2).
  > - 3A: phase-1 card links point at the plain console page; no direct-sign-in generalisation.
  > - 5A: the "linked accounts" personal-settings page is open and provider-neutral (O4).
  > - 9A: the binding lives in `sys_account`; no `sys_channel_user_link` row … in phase 1.

- **Which half lives here** (Prime Directive #13). This record is the mechanism half, in the repository whose code it governs: the provider entry and its fields, the link rule, the stop on creating people, unlinking, the threat model. The commercial half is card A1, objectstack-ai/cloud#5732, written in parallel: which vendor packages the Enterprise edition sells, their licence keys, their relay routes and their notification channels. [D7](#d7) is where the two meet.

## TL;DR

1. **A provider entry may declare `linkByIdentity: true`.** A person who is signed in may then bind that provider's identity to their own account even when the identity carries another address, or a placeholder. The binding is keyed by the provider and the identity's id, as every binding is, and it is made only by an explicit link: an implicit link through such a provider is always refused. See [D1](#d1).
2. **The vendor option behind it is global, so plugin-auth holds it.** `accountLinking.allowDifferentEmails` is one boolean for the whole instance. plugin-auth pins it on, refuses a host that sets it, and puts the address check back in its own `validateUserInfo` gate for every provider that does not declare `linkByIdentity`, with the vendor's own error code. The id-token form of `/link-social`, which skips the gate, is refused for every provider. See [D1](#d1).
3. **A provider entry gains three functions and three data keys.** The functions are `getToken`, `getUserInfo` and `accountSubject`. They are code: they enter through the plugin's options or an `auth:configure` handler, and never through a settings store or an environment variable. The data keys are `linkByIdentity`, `disableSignUp` and `authorizationUrlParams`, and they join `OidcProviderConfigSchema`. See [D2](#d2).
4. **`getToken` answers only the person's own tokens, or only an id.** It never answers a token that speaks for the organisation. Whatever it answers is stored, can be read back by the person through `/get-access-token`, and is kept when a later answer leaves it out. See [D2](#d2) and [D6](#d6).
5. **A provider entry never meets the audience gate, so `disableSignUp` is what stops it creating a person.** An entry that declares `linkByIdentity` without `disableSignUp: true` is refused when the server starts. A regression test pins the stop under every audience posture and with an invitation pending. See [D3](#d3).
6. **Direct sign-in is unchanged.** A bind-only provider stays a candidate, and the links a vendor's app opens point at the plain console page. See [D4](#d4).
7. **A person unlinks their own identity through the vendor's route, as today**, from an open, provider-neutral "Linked accounts" page. A platform administrator gains an unlink route of ObjectStack's own. Every link and unlink is audited, and an administrator's unlink tells the person. See [D5](#d5).
8. **The threat model is [D6](#d6)**: a takeover through an address, a link injected into someone's session, the global option leaking to other providers, a stored token read back, a profile overwritten, a person created through the audience gap, an administrator's unlink, and code arriving as data.
9. **The domestic IM vendors' channels belong to the Enterprise edition**, decided once for all three: ADR-0013 M2 and M3 and ADR-0012's "Plugin extension" now say so, and the open tier keeps only the vendor-neutral seams. See [D7](#d7).

## Context

### Who needs it

The first consumer is the Enterprise edition's WeCom package (ruling item 7A), built by the cloud cards of objectstack-ai/cloud#5729. Its vendor gives a person's id and no address, its authorization request uses its own parameter names, and the token that its user lookup needs belongs to the organisation's app and not to the person. Every one of those is true of some other vendor too, so nothing here is written for one vendor: DingTalk and Feishu are to use the mechanism as it stands. It assumes no callback parameter name and no token request body beyond OAuth 2.0's. A vendor whose authorization request or callback differs is fronted by a relay route of its own package, which keeps `state` and `redirect_uri` as it received them, and its own functions do the rest ([D2](#d2)).

### What exists, as measured {#what-exists}

Read on `main` at `b9bcc375`, with better-auth 1.7.29.

- **A provider entry forwards its static fields and nothing else.** `packages/plugins/plugin-auth/src/auth-manager-plugin-list.ts#buildPluginList` builds the vendor's generic-OAuth plugin from `oidcProviders` (lines 559–578 at this tree; the card's 564–577 and the S2 readings' 559–574 are earlier counts). Its `config` forwards `providerId`, `discoveryUrl`, `issuer`, `authorizationUrl`, `tokenUrl`, `userInfoUrl`, `clientId`, `clientSecret`, `scopes` and `pkce`. The schema of an entry, `packages/spec/src/system/auth-config.zod.ts#OidcProviderConfigSchema`, holds those keys and `name`, as a plain object that drops any other key when it parses.
- **The vendor takes more per provider.** In `plugins/generic-oauth/index.mjs`: `getToken` replaces the code exchange when it is given (line 262); `getUserInfo` replaces the userinfo request (line 174), and the subject check against an id token runs only when its answer carries `sub` (lines 176–177); `accountSubject` chooses the account id (lines 194–208); `authorizationUrlParams` is merged into the authorization URL (lines 254–257); `disableSignUp`, `disableImplicitSignUp` and `overrideUserInfo` are passed on (lines 313–319). The URL builder, `dist/oauth2/create-authorization-url.mjs` of `@better-auth/core`, skips without a word any extra parameter whose name is in its `RESERVED_AUTHORIZATION_PARAMS`: `state`, `client_id`, `redirect_uri`, `response_type`, `code_challenge`, `code_challenge_method`, `nonce` and `scope`.
- **An entry reaches plugin-auth two ways.** In code, as a plugin option: `packages/plugins/plugin-auth/src/auth-manager.ts#AuthManagerOptions` extends the spec's `AuthConfig`. Or from another package, through the `auth:configure` hook that `packages/plugins/plugin-auth/src/auth-plugin.ts#init` triggers before it builds the auth instance; the code there calls it the open extension point for packages that contribute providers, and its handlers change the draft configuration in place. The describe of `packages/spec/src/system/auth-config.zod.ts#OidcProvidersConfigSchema` names the hook too.
- **An explicit link requires the same address.** The vendor's explicit link is `linkOAuthAccount` in `oauth2/link-account.mjs`. It checks that the session that started the link is still the same person's and still live (lines 30–40, called at line 47); calls the `validateUserInfo` gate with the action `link-account` (lines 49–63); refuses a provider that is neither trusted nor vouches for the address (lines 68–71); refuses an identity whose address differs from the account's unless `accountLinking.allowDifferentEmails` is on (line 72); refuses an identity already linked to someone else (lines 73–75); and then updates or creates the binding (lines 76–95). The start of a link, `/link-social` in `api/routes/account.mjs` (lines 78–273), asks for a session read from the store rather than from a cached cookie (line 135), and writes the link into the OAuth state: the person's id, their address and their session token, encrypted (lines 247–258).
- **The option is one boolean for the whole instance, read in two places.** One is line 72 above. The other is the id-token form of `/link-social` (lines 165–245), where the address check is line 219. That form never calls the `validateUserInfo` gate, and neither does the account store's create. Nothing in this repository or in objectstack-ai/cloud (at `8a9489c`) sets the option.
- **plugin-auth's gate.** `packages/plugins/plugin-auth/src/auth-manager-auth-instance.ts#createAuthInstance` turns linking on, spreads the host's `accountLinking` over it, and sets `trustedProviders` to the platform identity provider plus the host's list. Its `validateUserInfo` chain runs five rules, one of which is `packages/plugins/plugin-auth/src/implicit-account-linking.ts#refuseImplicitAccountLink`. That rule returns at once for an explicit link, which `packages/plugins/plugin-auth/src/implicit-account-linking.ts#isExplicitLinkFlow` recognises by the OAuth state's link naming the same person, and otherwise applies `packages/plugins/plugin-auth/src/implicit-account-linking.ts#decideImplicitLink`: a verified local account, the platform identity provider's exception, and the unlink record. That record is written by `packages/plugins/plugin-auth/src/implicit-account-linking.ts#recordUnlinkTombstone` on the vendor's `/unlink-account` only, and removed by `packages/plugins/plugin-auth/src/implicit-account-linking.ts#clearUnlinkTombstone` when a binding is created. A refused implicit link answers `account_not_linked`.
- **A provider entry never meets the audience gate.** `packages/plugins/plugin-auth/src/audience-posture.ts#classifyCreationMethod` puts an OAuth sign-in through an `oidcProviders` entry in the `provider` class, and `packages/plugins/plugin-auth/src/audience-posture.ts#decideAudienceAdmission` gates that class only for an SSO provider row; the module's header says so. An entry without `disableSignUp` therefore creates a person on the first sign-in of an identity it does not know, under any posture. The vendor's own stop is `disableSignUp`: `handleOAuthUserInfo` refuses to create a person (`oauth2/link-account.mjs` lines 297–301), and the callback sends the browser back with `error=signup_disabled` (`api/routes/callback.mjs` lines 153 and 167–169). `disableImplicitSignUp` is not a stop: the same line 153 lifts it for a sign-in that asks to sign up. The console's `ui/apps/console/src/pages/auth/ssoCallbackRefusal.ts#SSO_CALLBACK_REFUSALS` has no sentence for `signup_disabled`.
- **Tokens land, and an omitted one is kept.** S2 item 1: the access, refresh and id tokens and both expiries land in their columns of `sys_account`; `tokenType`, `raw` and any unknown key land in no row of any table; an omitted token is a NULL column. On a later sign-in an omitted token keeps the stored value and never clears it (`oauth2/link-account.mjs` lines 244–252). The token columns of `packages/platform-objects/src/identity/sys-account.object.ts#SysAccount` are internal fields, not secret fields. `/get-access-token` (`api/routes/account.mjs` lines 422–453, listed in `packages/plugins/plugin-auth/src/auth-route-ledger.ts#BETTER_AUTH_MOUNTED_SURFACE`) answers the signed-in person's stored access token for a provider, and `/account-info` refuses an account with no access token (lines 617–620).
- **A sign-in with no token still works, and a placeholder address stays off the account.** S2 item 2: a `getToken` that answers nothing, or only `raw`, still signs the person in, with one binding and every token column NULL. S2 item 3: with `allowDifferentEmails` on, the provider trusted and `overrideUserInfo` unset, linking an identity whose address is `placeholder.invalid` leaves the person's address unchanged, across two later sign-ins too; the control, without the option, is refused with `email_does_not_match` and writes no row. The callback needs an address on the sign-in path (`api/routes/callback.mjs` lines 137–139, after the link branch at lines 125–136); `overrideUserInfo` is what would write it over the person's (`oauth2/link-account.mjs` lines 279–288); a link writes only the name and the image, and only when the host sets `updateUserInfoOnLink` (lines 424–438).
- **Direct sign-in.** `packages/plugins/plugin-auth/src/direct-sign-in.ts#DirectSignInOptions` names a provider or none; `packages/plugins/plugin-auth/src/direct-sign-in.ts#chooseDirectSignInProvider` then takes the only candidate across `oidcProviders` and the SSO provider rows, and redirects nobody when there are none or several. The console's loop guard draws the sign-in page instead when the redirect came back with an error.
- **Unlinking.** The vendor's `/unlink-account` (`api/routes/account.mjs` lines 274–296) asks for a fresh session, finds the account among the caller's own (line 290) and refuses the last one (line 291). The single action of `packages/platform-objects/src/identity/sys-account.object.ts#SysAccount`, `unlink_account`, calls that route, so it works on the caller's own rows only. There is no administrator's unlink. `packages/plugins/plugin-auth/src/auth-route-ledger.ts#AUTH_ROUTE_LEDGER` lists link, list and unlink as SDK routes. `packages/plugins/plugin-auth/src/admin-ban-endpoints.ts#runAdminBanUser` is the pattern for an administrator's route of ObjectStack's own behind the ADR-0068 gate.
- **No link or unlink is audited.** `sys_account` is in `packages/plugins/plugin-audit/src/audit-writers.ts#AUDIT_EXCLUDED_OBJECTS`, and the auth events of `packages/plugins/plugin-audit/src/auth-event-audit.ts#AuthEventAuditAction` are sign-in, sign-out, a refused sign-in and a lockout.
- **The client links by redirect only.** `packages/client/src/index.ts#linkSocial` sends the provider and the callback URL; nothing in this repository sends an id token to `/link-social`.
- **The organisation's app token is already open tier.** `packages/services/service-automation/src/oauth2-grant/app-credential.ts#requestAppCredentialToken` exchanges an app id and secret for the organisation's token, for the three vendors of `packages/spec/src/shared/connector-auth.zod.ts#ConnectorAppCredentialVendorSchema` (ADR-0143 D2 item 2, kept by ruling 1A).

### What is missing

A person whose external identity carries no address, or another one, cannot be bound: the explicit link refuses the address, and the global option that would allow it would allow it for every provider. A provider entry cannot carry the functions a vendor without a standard token or userinfo response needs. Nothing but a setting the entry cannot express stops such a provider from creating people. No administrator can remove a wrong binding, and nobody can see that one was made.

## Decision

### D1 — `linkByIdentity`: an explicit link through a declaring provider may carry another address {#d1}

A provider entry may declare `linkByIdentity: true`. Through such a provider, and only through such a provider, a person who is signed in may bind an identity whose address differs from the account's, or which carries a placeholder. Six rules make that safe, and plugin-auth enforces every one of them; none is left to the host (ADR-0049).

1. **The binding is keyed by the identity, as every binding is.** A binding is the `sys_account` row of the provider and the identity's id at the vendor, under the store's unique index on the two. One identity is bound to at most one person. A sign-in through the provider finds the person by that key and by nothing else; the identity's address is never used to find a person.
2. **Only an explicit link binds.** An explicit link is one the person starts from their own live session (`/link-social`), which the OAuth state carries to the callback ([What exists](#what-exists)). An implicit link through a `linkByIdentity` provider is always refused with `account_not_linked`, whatever the address and whether or not the provider vouches for it. The four rules of implicit linking stay as they are for every other provider.
3. **plugin-auth holds the vendor's option.** It sets `accountLinking.allowDifferentEmails: true` after the host's `accountLinking` is spread, so no host value reaches the vendor. A host that sets the option itself is refused when the server starts, with a message that names this record: the option is global, and a host that turned it on would lift the address check for every provider at once. A host that sets it to `false` is refused too, because the pin would silently overrule it.
4. **The address check comes back, in plugin-auth's own gate, for every other provider.** On an explicit link through a provider that does not declare `linkByIdentity`, the `validateUserInfo` gate compares the identity's address with the one the link recorded in the OAuth state (the account's address when the link started), ignoring case as the vendor does, and refuses a difference with `email_does_not_match`. That is the vendor's own code, so the console's existing sentence for it, and every test that expects it, stand unchanged. The gate runs before the vendor's own checks (lines 49–63 against line 72), so the vendor never sees a link the gate refused. A link through a declaring provider is not compared.
5. **The id-token form of `/link-social` is refused, for every provider.** It is the second reader of the option and never calls the gate, so with the option pinned on it would bind an identity of any address through any provider whose id tokens the vendor verifies. plugin-auth refuses a `/link-social` request that carries an `idToken`, before the vendor's handler runs, with a located 400 whose code O2 takes from the ADR-0112 ledger. Nothing in this repository uses that form ([What exists](#what-exists)).
6. **A declaring provider is trusted, and must stop sign-up.** plugin-auth adds every `linkByIdentity` provider to `trustedProviders`, so that the vendor's refusal of an untrusted provider whose address is not vouched for (lines 68–71) does not refuse a placeholder. Trust also opens the vendor's implicit link (lines 166–178), and rule 2 closes it again, which is why the two come together. An entry that declares `linkByIdentity` without `disableSignUp: true` is refused when the server starts ([D3](#d3)): a provider that may bind any address must not create anyone.

A link through a declaring provider never writes the account's address. `overrideUserInfo` is not forwarded for any provider ([D2](#d2)), so a later sign-in leaves the address alone (S2 item 3), and a link writes only the name and the image, and only when the host asks for it.

The rest is unchanged: a link still starts from a session the store confirms, the session must still be live and the same person's when the vendor answers, and an identity already bound to someone else is still refused with `account_already_linked_to_different_user`.

### D2 — The provider entry: three functions in code, three keys in data {#d2}

An `oidcProviders` entry gains six fields, which plugin-auth forwards to the vendor's generic-OAuth plugin as they are:

| Field | Kind | What it does |
|:--|:--|:--|
| `getToken` | function | Turns the authorization code into tokens, in place of the token request. |
| `getUserInfo` | function | Turns the tokens into the person's profile, in place of the userinfo request. |
| `accountSubject` | function | Chooses the identity's id at the vendor, which keys the binding. |
| `authorizationUrlParams` | data, a map of strings | Extra parameters on the authorization URL. |
| `disableSignUp` | data, a boolean | The provider never creates a person ([D3](#d3)). |
| `linkByIdentity` | data, a boolean | An explicit link may carry another address ([D1](#d1)). |

**Where they enter.** The three functions are code, so they cannot pass through a settings store, an environment variable or any metadata. They live on plugin-auth's own type for an entry, which extends the spec's entry with them, and they reach plugin-auth only as a plugin option written in code or from an `auth:configure` handler. A package that adds its entry from a handler must register the handler before plugin-auth's `init` triggers the hook, or its provider is silently missing. ADR-0116's primitives place a plugin after the plugins it names, never before, so that order is the composing host's: the vendor package's own test boots it in the host's composition and asserts that the provider is served. Every parse the entry passes through keeps the functions; O1's test passes an entry through the same boot path a host uses and calls each one. The three data keys join `OidcProviderConfigSchema`, so a provider configured from a setting or an environment variable can use them too; left off the schema, its parse would drop them without a word.

**What a function may answer.** The functions are the vendor package's, and their contracts are the platform's:

- **`getToken` answers only the person's own tokens.** A vendor whose sign-in yields an access, refresh or id token that speaks for the person may answer it. A vendor whose sign-in yields only the person's id answers that id in `raw` and no token: `raw` is handed to `getUserInfo` and stored nowhere (S2 item 1). `getToken` never answers a token that speaks for the organisation or its app, such as the app-credential token the vendor package uses inside `getToken` to look the person up. The reason is in [D6](#d6), T4.
- **`getUserInfo` answers an address it can stand behind, or a placeholder.** The vendor's callback needs an address. A vendor that gives none, or gives one this deployment should not trust, answers a placeholder under the `.invalid` top-level domain, which can never receive mail; it is fresh and random for each answer, so that no lookup by address can ever match it, and it never says the address is verified. Because of [D1](#d1) rule 2, a real address through a declaring provider binds nothing either.
- **`accountSubject` answers a stable id, never an address.** The id must not change for the person's lifetime at the vendor, because the binding is keyed by it and, under ruling 9A, a channel may deliver to it ([D7](#d7)). Which of a vendor's ids it is, and whether a channel maps it to another to deliver, is the vendor package's choice.
- **`authorizationUrlParams` may not name a reserved parameter.** An entry whose map names one of the vendor's reserved parameters ([What exists](#what-exists)) is refused when the server starts, rather than dropped without a word. A vendor that needs a reserved parameter under another name, or a parameter it renames, is fronted by its package's relay route.

**What is not forwarded.** `overrideUserInfo`, `mapProfileToUser` and `disableImplicitSignUp` are not forwarded, for any provider: the first is what would write an identity's address over the person's, the second is not needed when `getUserInfo` answers the profile, and the third is not a stop ([D3](#d3)).

### D3 — `disableSignUp` is the only stop on creating a person {#d3}

A provider entry never reaches the audience gate ([What exists](#what-exists)), so the gate cannot be what keeps a bind-only provider from creating people. `disableSignUp: true` is. A sign-in through such a provider by an identity that is bound to no one creates nobody: the callback sends the browser back with `error=signup_disabled`. `disableImplicitSignUp` is not used for this, because a sign-in that asks to sign up lifts it.

O1 owes the regression test, on a real store: a bind-only provider, an identity bound to no one, and no person created, under each audience posture and also with an invitation pending for the address the identity carries. A second test pins the other side: an identity that is bound signs its person in.

The console owes the person a way on. `ui/apps/console/src/pages/auth/ssoCallbackRefusal.ts#SSO_CALLBACK_REFUSALS` gains a sentence for `signup_disabled`: this way of signing in only works once the person has linked it; sign in another way, then link it under "Linked accounts". The page carries the provider through sign-in as `?link=` to that page ([D5](#d5)), and the link starts only when the person presses it ([D6](#d6), T2).

### D4 — Direct sign-in is unchanged; a bind-only provider stays a candidate {#d4}

Ruling 3A keeps direct sign-in as it is, and the links a vendor's app opens point at the plain console page. A provider that declares `disableSignUp` is a candidate like any other entry, named or as the only one: in a deployment whose people have all linked the provider, signing in through it without the sign-in page is what the operator turned direct sign-in on for. A person who has not linked yet comes back with `signup_disabled`, and the console's loop guard draws the sign-in page, with the sentence of [D3](#d3), instead of redirecting again. The sign-in page lists a bind-only provider like any other: `packages/plugins/plugin-auth/src/auth-manager.ts#getPublicConfig` serves no field that would tell the two apart, and this record adds none.

### D5 — Unlinking: the person's own, an administrator's, and what each leaves behind {#d5}

**A person unlinks their own identity through the vendor's route**, `/unlink-account`, as today: their own rows only, a fresh session, never the last way they can sign in. The unlink record keeps the identity from coming back by an implicit link, and a later explicit link removes it. Ruling 5A puts the page in the open tier and keeps it provider-neutral: "Linked accounts" in the person's settings (`nav_account_linked` in `packages/platform-objects/src/apps/account.app.ts`) lists each binding by its provider's display name, starts a link for each provider the deployment offers, and unlinks. O4 builds it, with the `?link=` resume of [D3](#d3).

**A platform administrator gains an unlink route of ObjectStack's own**, because the vendor's route works on the caller's own rows only. It is mounted beside the administrator's ban routes, behind the ADR-0068 D4 gate on the platform-admin standing, answers in the ADR-0112 envelope, and has its row in `packages/plugins/plugin-auth/src/auth-route-ledger.ts#AUTH_ROUTE_LEDGER`. It names a person and a binding of theirs, and:

- refuses a binding that is the person's last way to sign in, as the vendor's route does;
- refuses the password row, which is not a binding;
- writes the unlink record, as the person's own unlink does, so that the identity does not come back by an implicit link; an explicit link by the person removes the record, so an administrator's unlink never stops the person linking again;
- ends no session. A session does not record the way it was signed in, so the route could only end all of the person's sessions; an administrator who wants that uses the administrator's session routes, and a ban when the person must not come back.

**Every link and every unlink is audited**, through the auth-event sink plugin-audit already serves (`packages/plugins/plugin-audit/src/auth-event-audit.ts#AuthEventAuditAction`), because `sys_account` stays outside the row audit. Two actions join the sink's closed list, and the action list and the "Auth" view of `packages/plugins/plugin-audit/src/objects/sys-audit-log.object.ts#SysAuditLog`, with their writer: a binding made, and a binding removed. Each row names the person, the provider, who acted (the person, or the administrator) and the door. It carries no token, no address and no `raw` value.

**An administrator's unlink tells the person**, in the inbox and by email, through the platform's notifications. The notice names the provider by its display name and says that an administrator removed it and that the person may link it again. The person's own unlink tells nobody.

**A binding lives as long as the person's account.** It is removed with the person. It is not removed when the person is banned, because a ban already stops every sign-in and an unban should not leave the person to link again, and it is not removed when the person leaves an organisation, because a way of signing in belongs to the person and not to one organisation. Both differ on purpose from the Slack binding of the ADR-0013 addendum, which is an organisation's delivery link. Whether an Enterprise channel stops delivering to a banned person, or to one who left, is that channel's ([Not decided here](#not-decided-here)).

### D6 — Threat model {#d6}

Each threat is followed by what stops it and what is left.

- **T1, a takeover through an address.** An attacker brings an identity that carries a victim's address, or a placeholder that equals one. Stopped by [D1](#d1) rules 1 and 2: a declaring provider finds a person only by the identity's key, and binds only by the person's own explicit link. A placeholder is random and under `.invalid` ([D2](#d2)), so it matches no account, and could bind none if it did. For every other provider, rule 4 keeps the explicit link's address check, and the implicit rules stand. Left: nothing through the address.
- **T2, a link injected into someone's session.** An attacker makes a signed-in victim finish a link to the attacker's identity, for instance after signing the victim's browser in to the vendor as the attacker. Stopped in part by the vendor: the link starts only from a session the store confirms; its OAuth state records the person and their session, encrypted, and the callback checks that the session is still live and the same person's; a relay route keeps `state` as it received it. Stopped further here: `?link=` never starts a link by itself, and the page names the account and the provider before the person presses. Left: a victim who presses through. The audit row and the binding's row on "Linked accounts" are what let it be found, and a notice of each new binding would add a third ([Not decided here](#not-decided-here)).
- **T3, the global option leaking.** With `allowDifferentEmails` on, any provider's explicit link would bind any address. Stopped by [D1](#d1) rule 4 on the redirect form, which every caller of the vendor's link function goes through, the OAuth proxy included; by rule 5 on the id-token form; and by rule 3, which leaves no host a way to set the option. Left: a vendor upgrade that adds a third reader of the option. O2's test pins both forms for a provider that does not declare `linkByIdentity`, so such an upgrade fails the test rather than opening the door.
- **T4, a stored token read back.** Whatever `getToken` answers is stored in the person's binding, unencrypted unless the host turns on the vendor's token encryption, and the person can read the access token back through `/get-access-token`. A `getToken` that answered the organisation's app token would hand that token, and everything it can do at the vendor, to every person who signs in. Worse, it cannot be fixed by a release alone: a later answer that leaves the token out keeps the stored one (S2 item 1), so the rows already written keep it until a data repair clears them. Stopped by the contract of [D2](#d2): `getToken` answers only the person's own tokens, or only an id. This is the converse of ADR-0143 D6: an integration grant is never a sign-in method, and a sign-in method never carries an integration grant. Left: a vendor package that breaks the contract. A2 cannot test another repository's function; each vendor package's own test asserts that no token column of a fresh binding holds anything but the person's tokens, and A1 owes that rule to its cards.
- **T5, a profile overwritten.** An identity's address or name written over the person's. Stopped by [D2](#d2): `overrideUserInfo` is not forwarded, so a sign-in never writes the account (S2 item 3), and a link writes the name and the image only when the host asks. Left: a name or picture the host chose to take from the provider.
- **T6, a person created through the audience gap.** Stopped by `disableSignUp` and its regression test ([D3](#d3)), and by refusing at start a declaring provider without it. Left: a provider entry that is not bind-only creates people, as today; that is the posture of every entry, and this record does not change it.
- **T7, an administrator's unlink.** An administrator could remove a person's way in. Stopped by the platform-admin gate, by the refusal of the last way in, by the audit row and by the notice to the person ([D5](#d5)). Left: an unlink is not reversible by the administrator; the person links again.
- **T8, code arriving as data.** A function cannot come from a settings store or an environment variable, and the platform never evaluates a string as code. A data key that names one of the three functions arriving through the configuration's parse is refused when the server starts rather than dropped, so a mistaken setting is seen. Stopped by [D2](#d2). Left: nothing.

### D7 — The domestic IM vendors' channels are Enterprise packages; the open tier keeps the seams {#d7}

ADR-0013 planned the Feishu/Lark channel as its second reference implementation (M2) and the other two domestic IM vendors' channels for its long tail (M3); ADR-0012's Goals bullet "Plugin extension" said they ship as `MessagingChannel` plugins. By ruling 1A for the first vendor, and by the maintainer's agreement of 07:11Z that the same holds for all three, these channels, with their sign-in, binding and administration, are Enterprise packages in objectstack-ai/cloud, each under its licence key (ruling 4A), and none ships in this repository. Card A1, objectstack-ai/cloud#5732, is the record of that commercial line.

The open tier keeps every seam those packages use, and names no vendor in any of them:

- the `MessagingChannel` interface of ADR-0012, which an Enterprise channel implements with no change to core;
- the provider entry, the link rule and the unlink routes of [D2](#d2), [D1](#d1) and [D5](#d5);
- the app-credential token exchange of ADR-0143 D2 item 2, kept open by ruling 1A;
- under ruling 9A, the binding in `sys_account`: an Enterprise channel finds the person's id at the vendor on the person's binding for its provider, and phase 1 adds no `sys_channel_user_link` row. The ADR-0013 addendum's Slack binding is unchanged.

The amendments are in the two records, each in the form those records already use: the bullet is rewritten, and a note in italics quotes the words it replaces. ADR-0013's M2 bullet and M3 bullet, and ADR-0012's "Plugin extension" bullet, are rewritten; each record's status line says so. Their other mentions of the three vendors (ADR-0013's consumers line, the table row and the Non-goals bullet; ADR-0012's TL;DR item 5, its table row and its moved-channels note) name examples of the channel seam and are read with the amendment, not rewritten. ADR-0012 stays superseded by ADR-0030, and ADR-0013 stays Draft except its accepted addendum.

## Decided here where the card and the rulings were silent {#decided-here}

The card asked for six things: the link rule and its threat model, the runtime fields and their seam, `disableSignUp` against the audience gap, direct sign-in, unlinking, and the two older records. Ruling 2A put the link in the open tier, 3A kept direct sign-in, 5A opened the page and 9A put the binding in `sys_account`. Each point below is settled by this text and by neither; the maintainer's merge accepts them with the rest, and any can be struck in review.

1. **Two of the card's "runtime functions" are data.** `authorizationUrlParams` and `disableSignUp` are a map of strings and a boolean, and `linkByIdentity` is a boolean too. They join `OidcProviderConfigSchema`; only the three functions stay off it ([D2](#d2)). The card said none would join it.
2. **The id-token form of `/link-social` is refused for every provider** ([D1](#d1) rule 5). Pinning the option would otherwise open it, and it never reaches the gate.
3. **A host's `allowDifferentEmails` is refused at start, `false` included** ([D1](#d1) rule 3).
4. **An implicit link through a declaring provider is always refused**, even for a vouched address that matches ([D1](#d1) rule 2). The maintainer's "bind existing accounts only" is read as "only by the person's own act".
5. **A declaring provider is trusted automatically, and refused at start without `disableSignUp: true`** ([D1](#d1) rule 6).
6. **The function contracts**: `getToken` never answers an organisation's token, `getUserInfo`'s placeholder is fresh, random and under `.invalid`, `accountSubject` is a stable id ([D2](#d2)).
7. **A reserved authorization parameter is refused at start**, where the vendor drops it without a word ([D2](#d2)).
8. **`overrideUserInfo`, `mapProfileToUser` and `disableImplicitSignUp` are not forwarded** ([D2](#d2)).
9. **A bind-only provider stays a direct sign-in candidate** ([D4](#d4)).
10. **The administrator's unlink gates on the platform-admin standing**, not on `setup.write` in the current organisation as the Slack binding's administrator routes do, because a way of signing in belongs to the person across organisations ([D5](#d5)).
11. **The administrator's unlink writes the unlink record, refuses the last way in and the password row, and ends no session** ([D5](#d5)).
12. **A binding is not removed on a ban or when the person leaves an organisation**, unlike the Slack binding ([D5](#d5)).
13. **`?link=` never starts a link by itself** ([D6](#d6), T2).
14. **The card's line numbers are corrected**: the generic-OAuth block of `buildPluginList` is lines 559–578 on this tree, and the card's line anchors are written as symbols, as this repository's records require.

## Not decided here

- **Every name this record does not give**: plugin-auth's type for an entry, the spelling of the two audit actions, the path of the administrator's unlink route, and the error code of the id-token refusal. Each is its card's, the code from the ADR-0112 ledger.
- **A notice to the person when a binding is made.** It would let a person see a link they did not make (T2). It is common practice; it is not on the card, and the ruling did not ask for it.
- **Whether `clientSecret` becomes optional for an entry with `getToken`.** The schema requires it, and an entry whose `getToken` does the exchange may have no use for it.
- **A way for a plugin to declare that it runs before another**, which would let a handler package carry its own order instead of the host ([D2](#d2)). ADR-0116 has none today, and nothing in either repository registers an `auth:configure` handler yet.
- **Group delivery.** Ruling 6A keeps phase 1 to one person at a time.
- **Which channels an approval notice reaches.** Card O6 lets a channel declare itself a chat channel, so that no vendor list is written into the approval notifier; it is its own card.
- **The provider's icon on the sign-in page** (card O3).
- **What an Enterprise channel does for a banned person, or one who left an organisation**, and every other part of the vendor packages: their relay routes, their licence keys, their token caches. That is A1's.
- **More than one app of one vendor in one deployment.** The topic's scope is one deployment, one organisation, one app.
- **Encrypting the stored tokens.** The vendor's `encryptOAuthTokens` stays unset, as `packages/platform-objects/src/identity/sys-account.object.ts#SysAccount` records. T4's rule does not depend on it.

## Implementation split

Nothing here is built by this record. Phase 1's rows are on the topic objectstack-ai/cloud#5729 and are filed once phase 0 closes.

| Card | Builds | Decision |
|:--|:--|:--|
| O1 | The six fields forwarded; the entry type in code; the three data keys on the schema; the start-time refusals of a reserved parameter and of a function name arriving as data; the regression tests of `disableSignUp` under every posture and with an invitation, and of a bound identity signing in; the direct sign-in pin. The probe test of objectstack#41248 is kept as its pin of the token columns. | [D2](#d2), [D3](#d3), [D4](#d4), [D6](#d6) |
| O2 | `linkByIdentity`: the pinned option and the refusal of a host's, the address check in the gate, the id-token refusal, the implicit refusal, the automatic trust, the start-time refusal without `disableSignUp`; the audit of a link and of a person's unlink; the explicit-link paragraph of `content/docs/permissions/sso.mdx` and the comment on `email_does_not_match` in `ui/apps/console/src/pages/auth/ssoCallbackRefusal.ts`, which describe today's rule. | [D1](#d1), [D5](#d5), [D6](#d6) |
| O4 | The "Linked accounts" page, open and provider-neutral; the `?link=` resume; the `signup_disabled` sentence. | [D3](#d3), [D5](#d5) |
| O5 | The administrator's unlink route, its ledger row, its audit row and its notice. | [D5](#d5) |
| O7 | The app-credential exchange exported from its package for the vendor packages, which stays open tier. | [D7](#d7) |
| A1 and the cloud cards of phase 2 | The vendor packages, under their licence keys; their relay routes; each package's test that its `getToken` stores no organisation token. | [D2](#d2), [D6](#d6), [D7](#d7) |

## Consequences

- **A host that sets `accountLinking.allowDifferentEmails` stops starting.** None is known in either repository; O2's changeset says what to do.
- **The id-token form of `/link-social` disappears for every provider.** No caller in this repository uses it. A third-party client that links with an id token must use the redirect.
- **A person cannot use a bind-only provider until they have linked it.** The first time, they sign in another way and link; the console says so and carries them to the page. A person with no other way in needs an administrator to give them one first.
- **`/account-info` refuses a binding that holds no access token**, which is every binding of a provider whose `getToken` answers only an id. Nothing in the console reads it for such a provider; a page that does must not.
- **A wrong `getToken` costs a data repair, not just a release** (T4). That is why its contract is a rule of this record and a test of each vendor package.
- **An administrator can remove a person's way in, and the person is told.** The administrator cannot remove the last one, and cannot stop the person linking again.
- **The sign-in page shows a bind-only provider's button to everyone.** A person who has not linked it learns so after the vendor's page, not before.
- **ADR-0013 and ADR-0012 now plan no domestic IM channel in this repository.** A contributor who wants one here is pointed at the seams and at the Enterprise edition.

## Alternatives considered

- **A binding API in the Enterprise edition only.** Ruling 2B, not taken: ruling 2A puts the link in the open tier, so the next vendor reuses it.
- **Turning the option on per request**, only while a declaring provider's link runs. The option lives on the instance's options and is read by concurrent requests; a per-request switch would race, and would still leave the id-token form open.
- **A placeholder that says it is verified**, so that the vendor's untrusted refusal passes without trust. It would also pass the vendor's implicit link, and it is a false statement stored nowhere but believed everywhere. Automatic trust plus the implicit refusal says the same thing truthfully.
- **A `getUserInfo` that answers the linking person's own address.** It would make the identity claim an address it does not have, and needs the session inside a vendor function.
- **Allowing an implicit link when the vendor vouches for a matching address.** Some vendors do give a verified address. Not taken: the maintainer asked for existing accounts to be bound, and one rule for every declaring provider is simpler to hold than one per vendor.
- **All six fields off the schema**, as the card had it. A provider configured from a setting could not use the data keys, and the parse would drop them without a word.
- **`disableImplicitSignUp` as the stop.** A sign-in that asks to sign up lifts it.
- **Taking a bind-only provider out of direct sign-in.** Ruling 3A keeps direct sign-in as it is, and a deployment whose people have all linked wants it.
- **Equality on the id-token form, checked in a hook, instead of refusing it.** The check would have to read the token before the vendor verifies it, for a form nothing here uses.
- **`setup.write` in the current organisation as the administrator's gate**, as the Slack binding's administrator routes have. A way of signing in spans organisations, so an organisation's administrator would be removing it from the others.
- **Removing a binding on a ban or when a person leaves an organisation**, as the Slack binding is. A ban already stops sign-in, and a way of signing in is the person's, not an organisation's.
- **A `sys_channel_user_link` row for the binding**, as ADR-0013's addendum designs for Slack. Ruling 9A: the sign-in binding is the delivery binding.

## References

- Cards: objectstack#41233 (this record); objectstack#41232 (the S2 readings, comment 7693297711) and its draft PR objectstack#41248; objectstack-ai/cloud#5729 (the topic); objectstack-ai/cloud#5730 (the decision card, ruling record 7691536361); objectstack-ai/cloud#5732 (A1, the commercial record).
- Records: [ADR-0135](./0135-identity-and-access-architecture.md); [ADR-0143](./0143-outbound-connector-auth-is-open-tier.md); [ADR-0068](./0068-unified-user-context-and-built-in-identity-roles.md); [ADR-0049](./0049-no-unenforced-security-properties.md); [ADR-0112](./0112-error-code-vocabulary-and-ledger.md); [ADR-0116](./0116-plugin-ordering-declared-contract.md); [ADR-0013](./0013-bidirectional-messaging.md) and [ADR-0012](./0012-notification-platform.md) (amended by this one); [ADR-0030](./0030-notification-platform-convergence.md); [ADR-0022](./0022-connectors-vs-messaging-channels.md).
- Vendor: better-auth 1.7.29, `oauth2/link-account.mjs`, `api/routes/account.mjs`, `api/routes/callback.mjs` and `plugins/generic-oauth/index.mjs` under `node_modules/better-auth/dist/`, and `dist/oauth2/create-authorization-url.mjs` of `@better-auth/core`.
