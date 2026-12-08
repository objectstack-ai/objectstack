---
'@objectstack/plugin-auth': patch
---

fix(plugin-auth)!: a host's refusal of a session is honoured under every setting, and the revocation the operator's reset, an administrator's forced reset and the development seed retirement run ends every session that acts for the account

Clause-②: no (narrowing: a host refusal now refuses; more sessions end on reset)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) plugin-auth's composition of a host's databaseHooks session.create.before honours a host result of false under both settings of autoActiveOrganization, and the revocation an operator's or an administrator's password reset runs reaches every live session that acts for the account. No spec key, authorable spelling, package export, type or stored shape is added, removed or renamed, and no stored row or column is converted, so objectstack migrate meta has nothing to rewrite. What narrows is runtime behaviour: a session a host hook refuses is not created, and a reset ends every session that acts for the account. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers these hooks (not already-registered or registered); and the change is runtime behaviour behind unchanged exports and types (not runtime-interface-only, type-surface-only, runtime-export-retired or runtime-member-retyped). -->

**BREAKING** for a host whose `databaseHooks.session.create.before` returns `false`: that session is refused under every setting of `autoActiveOrganization`. It ships as `patch`: this is not a metadata-protocol change (`Metadata-protocol: none`).

- **A host refusal is honoured.** A host hook that answers `false` for a session creation refuses that session under either setting of `autoActiveOrganization`.
- **A reset ends every session that acts for the account.** The operator's reset (`os user set-password`), an administrator's forced reset with revocation, and the retirement of development seed credentials end the account's own sessions and every session it opened acting as another account, and they reach every live session however many session rows the account holds and whatever rows other writers remove while it is read. The counts they report include those sessions.
- **Unchanged:** a host hook that returns data, candidates or nothing; the sessions of any other account; API keys, linked sign-in accounts, authorized apps, registered applications and SCIM credentials, which a reset ends as before.
